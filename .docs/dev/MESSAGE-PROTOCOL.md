# Message Protocol: host ⇄ webview

The extension host and each webview communicate **only** by `postMessage`. Every message is typed
in [src/protocol/](../../src/protocol/), and both runtimes import those types (`import type`; the
files hold no runtime code):

| File | Contains |
|---|---|
| [common.ts](../../src/protocol/common.ts) | Messages both editors share (ready, links, history, default editor, feedback, `setTheme`, font: `setFontFamily` / `fontFamilyChanged` / `requestLocalFonts` / `localFonts`) |
| [spreadsheet.ts](../../src/protocol/spreadsheet.ts) | `SpreadsheetWebviewToHost`, `HostToSpreadsheetWebview`, settings and worksheet payloads |
| [markdown.ts](../../src/protocol/markdown.ts) | `MarkdownWebviewToHost`, `HostToMarkdownWebview`, settings and document payloads |

## What the compiler checks

| Mistake | Caught by |
|---|---|
| Sending an unknown command, or a misspelled one | Every send goes through a typed `post(...)` helper: the providers' `post` in `resolveCustomEditor`, and `post` at the top of each webview entry file |
| Wrong or missing payload field when sending | Object literal checks against the union member |
| Handling a command that doesn't exist, or reading a field it doesn't carry | Handlers receive the union and narrow on `command` |
| A message one side sends that the other side never handles | Exhaustiveness checks at the end of each handler (`const unhandled: never = message` on the host; `HandledByFeedbackModal` on the webviews) |

**To add or change a message:** edit the union in `src/protocol/` first, then run
`npm run check-types`. The errors list every sender and handler to update. Senders: grep the
command string; handlers: the providers' `handleMessage` in `resolveCustomEditor`, the spreadsheet
webview's `window.addEventListener('message', ...)` (an `if` chain near the end of the IIFE), and
the `switch (m.command)` under `// ===== Message Handler =====` in `mdWebview.ts`.

The handlers still validate payloads at runtime (`typeof`, `Array.isArray`): the types describe
what our webview sends, not a guarantee about what arrives.

Dispatch is on `message.command`. **Exception:** `setTheme` is `{ type: 'setTheme', kind }` and is
matched on `type` in `ThemeManager.init`.

## Notes

- **Markdown boot (embedded first messages).** `MDEditorProvider` embeds `initMarkdown`,
  `initSettings` and `fontFamilyChanged` in the page (`initialMessages` of `renderMarkdownHtml` in
  [webviewHtml.ts](../../src/shared/webviewHtml.ts), a `<script type="application/json">` block
  with `<` escaped by `serializeInitialMessages`). The webview delivers them through its normal
  `message` listeners at boot ([initialMessages.ts](../../src/webviews/md/initialMessages.ts)) and
  posts `webviewReady` with `appliedInitialMessages: true`. The embedded copy counts once: on that
  first `webviewReady` the host re-reads the file and resends `initMarkdown` only if it changed;
  any later `webviewReady` (Retry, a webview reload that reuses the now stale HTML) gets the full
  `initMarkdown` + `initSettings` + `fontFamilyChanged` reply. `setTheme` is always a reply.
- **Shared-module messages.** `getSystemDetails` / `submitFeedback` / `systemDetails` /
  `feedbackResult` (feedback flow), the feedback modal's `openExternal`, and `setTheme` (theming)
  are sent or handled inside `src/webviews/shared/**`
  ([feedbackModal.ts](../../src/webviews/shared/feedbackModal.ts),
  [themeManager.ts](../../src/webviews/shared/themeManager.ts)), not the per-editor webview entry
  files. Both editors reuse them, so a change there hits both.
- **Font.** The font is one shared VS Code setting, `xlsxViewer.fontFamily` (`FontChoice` in
  [common.ts](../../src/protocol/common.ts)): a built-in id (`inter`, `system`, `serif`) or the family
  name of any installed font. It is not part of either editor's settings payload. The host sends
  `fontFamilyChanged` on `webviewReady` and whenever the setting changes (`syncFontFamily` in
  [commonHostMessages.ts](../../src/shared/commonHostMessages.ts)); the picker in each Settings panel
  sends `setFontFamily`, which the host checks with [fontChoice.ts](../../src/shared/fontChoice.ts)
  before writing it. A webview cannot list installed fonts (the webview sandbox blocks the browser's
  font-listing API), so the picker sends `requestLocalFonts` and the host answers `localFonts` from
  [localFonts.ts](../../src/shared/localFonts.ts), which asks the operating system once per session.
  In a remote window (SSH, WSL, Dev Containers) that is the remote machine's font list. Each
  webview's message handler passes both messages to
  [fontManager.ts](../../src/webviews/shared/fontManager.ts): built-in fonts set `data-font` on
  `<html>` (stacks in [theme.css](../../resources/shared/theme.css)); an installed font sets
  `--font-family` inline, quoted, with the system font as fallback.
- **Settings** flow one way at init (`initSettings`) and on host-side change (`settingsUpdated`);
  webview edits flow back via `updateSettings`. Shapes are defined in
  [settingsManager.ts](../../src/webviews/shared/settingsManager.ts) and, for the spreadsheet,
  [spreadsheetSettingsComponent.ts](../../src/webviews/spreadsheet/components/spreadsheetSettingsComponent.ts).
- **Spreadsheet column widths.** `WorksheetMeta.columnWidths` (in `initVirtualTable`) is one entry per
  column in px, `0` = no manual width (the webview sizes it from content). `saveXlsxEdits.columnWidths?`
  is the sheet's whole width list, sent when widths changed: XLSX writes it into the file (px to Excel
  characters), CSV/TSV store it per file (only sent there together with unsaved column inserts or
  deletes). `setColumnWidths { sheetIndex, widths }` (webview to host, CSV/TSV only, no reply) stores a
  resized CSV/TSV's widths at once without marking the file unsaved. The host re-clamps and cuts every
  list it receives.
- **Spreadsheet saves and disk sync.** `saveXlsxEdits { sheetIndex, edits, richEdits, styleEdits,
  operations, columnWidths?, isAutosave, force? }` saves one sheet's pending edits; the host answers `saveResult`, or
  `saveConflict` (nothing written) when the file changed on disk and `force` is not set.
  `diskChangedExternally` (host to webview, no payload) means the file changed outside the editor; the
  webview decides (see ARCHITECTURE, "Spreadsheet: same watcher"). `initVirtualTable.reason`
  (`open | reload | save | preview | previewEnd | restore`) tells the webview whether to keep unsaved
  edits. `convertToXlsx` and `dismissLegacyStyles` come from the CSV/TSV legacy-formatting notice
  (`initVirtualTable.legacyStylesNotice`). The old `setPreferredViewMode`, `requestStyleMode`,
  `styleModeDecision`, `styleModeActivated`, `showStyleModeNotice` and `styleModeCancelled` messages and
  the `settingsScope` / `plainSettings` / `styledSettings` fields are gone: `initSettings` and
  `settingsUpdated` carry one `settings` for the file's type.
- **Disk-vs-editor diff.** The overlay itself is entirely webview-side: the baseline is
  `currentContent` captured in the existing `diskChangedExternally` handler, and the new content
  already arrives in that message's `content` field. The settings payloads gained fields
  (`diffReviewEnabled`, `diffLayout`). `diffLayout` is the one non-boolean setting, so the host's
  `updateSettings` writer validates it against `'inline' | 'sideBySide'` instead of coercing.
  The two exceptions are `acceptAllDiskChanges` / `rejectAllDiskChanges` (see the host to webview
  table above): real `contributes.commands` / `keybindings` in package.json, routed through
  `MDEditorProvider`'s tracked `activePanel` (there is no VS Code API to ask "which custom editor
  is focused") rather than through the webview's own message flow. UX flow: [flow.md](../flow.md).
- **External file watching.** Both providers use `createExternalFileChangeWatcher` from
  [fileExternalChangeWatcher.ts](../../src/shared/fileExternalChangeWatcher.ts) (VS Code watcher +
  `fs.watch` fallback, debounced delete). Renames send no message: VS Code reopens the editor at the
  new path, and per-file state moves first in
  [renameStateMigration.ts](../../src/shared/renameStateMigration.ts).
