---
title: Spreadsheet column management
slug: spreadsheet-column-management
status: to-qa
created: 2026-11-26
updated: 2026-11-26
---

# Spreadsheet column management

## Idea

I want to improve how columns are managed in Excel, CSVs, and other files of these kinds. Some of the improvements that I wanted to add, for example:

* I want the program to remember the width of the columns across sessions so that a user can resize a column, and that resize will be remembered.
* I also would like to be able to select multiple columns and resize one of them, and that resize should be applied exactly the same to the rest.

Suggest other possible improvements as well.

## Brainstorm

### Starting point (as of 2026-11-26)

- Dragging a column header edge resizes it; double-click on the edge auto-fits. Ctrl/Cmd-click and Shift-click on headers already select several columns.
- A resize is never saved. XLSX widths are read from the file on open but, as far as the code shows, never written back on save; CSV/TSV always open at a default width.
- The Expand/Default toggle recomputes widths from cell content (capped at 200px in Default), so it can override a manual resize.
- Markdown tables already remember per-file column widths (`preferenceStore.ts`), a pattern to reuse for CSV/TSV.
- Undo snapshots already include `columnWidths`.

### Product spec

**Goal:** a column width the user sets stays set, and several columns can be sized together. Applies to XLSX, CSV and TSV in the spreadsheet editor.

**Remembered widths (where they live)**
- XLSX: a manual resize is saved into the `.xlsx` file itself (Excel sees the same widths). The resize marks the file as having unsaved changes, like any other edit.
- CSV/TSV: widths cannot live in the file (data only). They are stored per file in VS Code storage, keyed by path, and follow the file when it is renamed or moved (same mechanism as Markdown table widths). A resize does not mark a CSV/TSV as unsaved.
- Widths are stored per sheet in multi-sheet XLSX files.
- Reopening the file in a new session shows the saved widths.

**Interaction with automatic sizing**
- A manually set width always wins. Columns the user never resized keep the current content-based sizing (Default and Expand modes).
- Min and max width limits apply, so a column cannot be dragged to zero or to an absurd width.

**Multi-column resize**
- With several columns selected, dragging the edge of one selected column sets all selected columns to that same width, exactly. They snap to the dragged column's width and follow it live while dragging.
- Dragging the edge of a column that is not part of the selection resizes only that column.
- Double-click auto-fit on the edge of a selected column auto-fits every selected column, each to its own content.

**Header context menu additions** (right-click on a column header, acting on the selected columns, or the clicked column if none)
- **Set width...**: type a pixel value; applies to all selected columns.
- **Equalize widths**: sets the selected columns to the width of the widest one.
- **Reset column widths**: clears manual widths for the selected columns (or all columns if none are selected) and returns them to automatic sizing. Also reachable from the existing Column widths toolbar button.

**Edge cases that follow from the goal**
- Inserting, deleting or (later) reordering a column moves its remembered width with it.
- Resizing is undoable and redoable.
- If a CSV/TSV is changed outside VS Code and ends up with fewer columns, stored widths for columns that no longer exist are ignored; they never shift onto other columns.

**Out of scope here (split into its own idea):** hide/unhide columns and freeze columns. Column drag-reorder stays in `spreadsheet-parity-add-ons`.

**Open point for the Plan:** whether a width-only change in an XLSX should really trigger the unsaved/Save state. Chosen direction is yes (the file bytes change); revisit if it feels noisy in QA.

## Plan

Approved 2026-11-26.

### Why the current code needs more than a "save on mouseup"

A drag-resize only changes the DOM: `state.columnWidths` is never updated, nothing is saved, and a re-render drops the width. XLSX widths come from ExcelJS in character units but the webview treats them as pixels, so file widths are effectively ignored today.

### Design decisions

1. **One width model in the webview:** `state.columnWidths[i]` is pixels, `0` means automatic (content-sized). A value above 0 is a manual width and always wins over Default/Expand sizing. The host converts XLSX characters to px (unset becomes 0).
2. **Units (host only):** `px = round(chars * 7 + 5)`, `chars = (px - 5) / 7`. Write chars unrounded so a px value round-trips exactly.
3. **The ledger carries widths as a full array**, not per-column edits: one `columnWidths: number[] | null` per sheet in `PendingEdits`. The webview already splices `state.columnWidths` on column insert/delete, so the array is authoritative and needs no `remapAddress` handling. `ledger.snapshot/restore` plus `captureWorksheetStateSnapshot` (already holds `columnWidths`) give undo/redo through `pushSheetUndoEntry`.
4. **XLSX:** a resize records the array in the ledger, marks the file unsaved, and rides `saveXlsxEdits.columnWidths`. The host applies it after structural ops, before `writeFile`. No full webview re-init for a width-only save.
5. **CSV/TSV:** widths never touch the file and never mark it unsaved.
   - No pending structure ops on the sheet: the webview posts a new `setColumnWidths` message immediately.
   - Pending column ops: widths are recorded in the ledger and ride the next save, so stored widths never disagree with the file's columns. Undoing the ops drops them too.
   - Storage is **global** (`context.globalState`), key `xlsxViewer.csvColumnWidths.<lowercased fsPath>`, so a CSV keeps its widths from any window or workspace. Follows renames via `onWillRenameFiles`.
6. **Stale data:** on load the host truncates stored widths to the real column count and pads with 0. Widths never shift onto other columns.
7. **Limits:** min 20px, max 1000px. The host re-clamps and rejects non-finite or oversized arrays (webview input is untrusted).
8. **Version preview mode:** resizing works visually but nothing is recorded or posted.

### Steps

1. **Protocol** (`src/protocol/spreadsheet.ts`): document `WorksheetMeta.columnWidths` as px (0 = auto); add optional `columnWidths` to `saveXlsxEdits`; add webview-to-host `setColumnWidths { sheetIndex, widths }`. Run `npm run check-types` and fix everything it lists.
2. **Host units and storage:**
   - New `src/shared/columnWidthUnits.ts` (`charsToPx`, `pxToChars`, `sanitizeColumnWidths`).
   - `src/shared/preferenceStore.ts`: `createSpreadsheetPreferences(globalState)` with `csvColumnWidths` and a `perFile` list.
   - `migrateFileUriState.ts`, `renameStateMigration.ts`, `src/extension.ts`: pass spreadsheet `perFile` preferences for csv/tsv/xlsx.
   - `src/spreadsheetEditorProvider.ts`: `extractWorksheetData` converts widths with `charsToPx` (0 when unset); CSV/TSV load fills widths from storage through `sanitizeColumnWidths`; handle `setColumnWidths`; XLSX save sets `ws.getColumn(i).width` after the operations loop (confirm ExcelJS clears on `undefined`); CSV save with a `columnWidths` payload stores them after sanitizing.
3. **Webview model** (`src/webviews/spreadsheet/`):
   - New `columnWidths.ts` (pure): `clampWidth`, `applyWidthToColumns`, `equalizeWidths`, `resetWidths`, `resizeTargets`.
   - `pendingEdits.ts`: add `columnWidths` to `SheetLedger`, `SavePayload`, `SentMark`, `SheetSnapshot`; `recordColumnWidths`; include in `takePayload`, `settleSaved`, `snapshot/restore` and the "has pending" check.
   - `persistence.ts`: send `columnWidths` in the save post; add `'layout'` to `ChangeKind`.
   - `state.ts`: `resizeTargets`.
4. **Webview behavior** (`spreadsheetWebview.ts`, `components/spreadsheetRenderComponent.ts`):
   - Render widths: above 0 uses it, 0 uses the default.
   - `adjustColumnWidths` skips columns with a manual width.
   - Column insert/delete and `insertCellShiftRight` insert `0` instead of `80`, then record the array in the ledger.
   - `initializeResize`: mousedown computes `resizeTargets`; mousemove applies one clamped width to every target; mouseup (not in preview) snapshots before, writes `state.columnWidths`, `pushSheetUndoEntry`, then `commitColumnWidths()` (rule 4 or 5).
   - Double-click auto-fit applies to all `resizeTargets`, each to its own content, and commits the result as manual widths.
   - Header context menu, column targets only: **Set width...** (small anchored number input, built with `textContent`), **Equalize widths**, **Reset column widths**, **Reset all column widths**. Acts on the selection when the clicked column is in it, else on the clicked column.
   - After undo/redo of a resize, call `commitColumnWidths()` so storage and ledger match.
   - Deviation from the spec: Reset lives in the header menu only; the toolbar "Column widths" button is the Expand/Default toggle and wiring a menu onto it is more UI than needed. Record this in the Implementation Log.
5. **Docs and release notes:** `.docs/dev/MESSAGE-PROTOCOL.md`, `.docs/dev/MAP-spreadsheetWebview.md`, `.docs/dev/ARCHITECTURE.md` if it lists per-file state; `CHANGELOG.md` under `## Unreleased`.

### Visible behavior changes to mention in the changelog

- Existing XLSX files open with their stored Excel widths (previously ignored); columns without one stay content-sized.
- Expand no longer widens a column the user sized manually.
- Resizing an XLSX column enables Save (and autosave if on).

### Tests

- **Unit:** `columnWidthUnits.test.mts`, `columnWidths.test.mts`, `pendingEdits.test.mts` (widths in payload, settle, snapshot), `preferenceStore.test.mts` (spreadsheet prefs, rename migrate).
- **Webview (`src/test/webview/`):** drag one column; drag one of three selected columns sets all three equal; drag outside the selection resizes only that column; double-click auto-fit on a selected column fits all selected; header menu Set / Equalize / Reset; CSV posts `setColumnWidths`; XLSX posts `saveXlsxEdits.columnWidths`; undo restores; manual width survives re-render and the Expand toggle; preview mode posts nothing.
- **Integration (`src/test/integration/`):** XLSX save writes widths and a reopen reads the same px; CSV `setColumnWidths` stored and restored on reopen; widths beyond a reduced column count ignored; rename migrates stored CSV widths; oversized/NaN input rejected.
- **Regression entry** in `scripts/check-regression-tests.mjs` for "XLSX file widths were read as pixels".

### Verification

1. `npm run verify` green.
2. `npm run test:integration` (touches `src/*.ts` and `src/shared/**`).
3. Manual smoke (F5 on `samples/`): resize a CSV column, reopen and reload the window, width kept. Select 3 columns, drag one, all match. Set width / Equalize / Reset from the header menu. XLSX: resize, save, reopen and confirm. Rename the CSV in the Explorer, widths follow. Insert a column then reopen, widths stay aligned.
4. `npm run shot -- samples/test.csv --theme dark`, then read the PNG to check the Set-width input and menu items.

### Out of scope

Hide/unhide and freeze columns (`hide-and-freeze-spreadsheet-columns`), column drag-reorder (`spreadsheet-parity-add-ons`), sharing CSV widths between machines.

## Implementation Log

Built 2026-11-26 on branch `column-widths-management` (not committed).

### Files

- **New:** `src/shared/columnWidthUnits.ts` (+ test), `src/webviews/spreadsheet/columnWidths.ts` (+ test), `src/webviews/spreadsheet/columnWidthCommands.ts`, `src/test/webview/spreadsheetColumnWidths.spec.mts`, `src/test/integration/columnWidths.test.ts`.
- **Changed:** `src/protocol/spreadsheet.ts`, `src/shared/preferenceStore.ts` (+ test), `src/shared/renameStateMigration.ts`, `src/shared/migrateFileUriState.ts`, `src/extension.ts`, `src/spreadsheetEditorProvider.ts`, `src/webviews/spreadsheet/{pendingEdits,persistence,undo,state,spreadsheetWebview}.ts`, `components/spreadsheetTypes.ts`, `pendingEdits.test.mts`, `scripts/check-regression-tests.mjs` (5 new entries), `.docs/dev/MESSAGE-PROTOCOL.md`, `.docs/dev/ARCHITECTURE.md`, `CHANGELOG.md`.

### Deviations from the plan

1. **Reset is in the header menu only** (as planned). The toolbar "Column widths" button is the Expand/Default toggle and was left alone.
2. **Undo uses a new lightweight `widths` entry**, not a `sheet` snapshot entry. A `sheet` entry is dropped after any save and takes all older history with it (`dropUnrecoverableUndoEntries`), which would have wiped undo for a simple resize.
3. **Ledger drops the width list when it returns to what the file holds** (`recordColumnWidths(sheet, widths, original)`), so undoing a resize leaves Save disabled. The original is kept in snapshots too.
4. **CSV/TSV stored widths are cut to the columns the file really has**, not to the grid's column count (the grid always shows at least 10). A width on an empty padding column is therefore not remembered. This is what makes "widths never shift onto other columns" hold when a CSV loses columns.
5. **Drag no longer writes inline widths on body cells.** Only the header sets a column's width; leftover cell widths held a column open after undo.
6. **A right-click on one of several selected column headers now keeps the selection** (before it collapsed to the clicked column), otherwise the header menu could never act on a selection.
7. **The `Set width...` item swaps itself for an inline number field** inside the menu (same look as the existing filter panel), and stops the click from reaching the page's outside-click handler.

### Verification run

- `npm run verify`: green (640 unit tests, 151 webview tests; new: 13 in `spreadsheetColumnWidths.spec.mts`).
- `npm run test:integration`: 32 passing (9 new, `columnWidths.test.ts`: XLSX widths round-trip, CSV storage, junk input, rename, shrinking CSV).
- ExcelJS checked: setting a column width to `undefined` clears it in the written file.
- Screenshots of the header menu and the Set width field read and look right (light theme, headless Chrome).
- `markdownBlockDrag.spec.mts` ("hovering a block shows + and the grip") failed once in a full `verify` run and passed 3 of 3 alone and on the next full run: it looks flaky under load and does not touch spreadsheet code.

### Not done

- No manual smoke test in a real VS Code window yet, and `npm run test:ui` and `npm run test:regressions` were not run (see QA).
- Known, not changed: the column resize handle sticks out of its header by 2px and only the inner part takes the mouse (found while writing the tests), so the grab area is narrow.

## QA

Started 2026-11-26.

### Automated checks run in QA

- `npm run test:ui` (real VS Code 1.148, real mouse): 13 of 13 pass.
- New `src/test/ui/spreadsheetColumnWidths.spec.mts` (2 tests, pass): drag column B of a CSV, close the window, reopen the same file with the same user data folder, and B is the dragged width (file bytes unchanged, Save stays disabled). Same for XLSX: the drag enables Save, the saved file stores B as a width in characters, column A has none, and the reopened window shows B at the dragged width. The harness got a `dir` option for this (reuse an earlier run's folder).
- Screenshot `.vscode-test/ui-shots/spreadsheet-csv-widths-reopened.png` read: column B wide, A and C narrow, headers aligned with cells.
- `check-types` and `lint` green after the harness change.
- `npm run test:regressions`: **did not run for this work.** The script re-breaks code in a worktree of `HEAD`, and the column-width files are not committed yet, so it crashed (ENOENT on `src/shared/columnWidthUnits.ts`) on the first new entry. It left no worktree behind. To finish this check: commit the work, then `npm run test:regressions -- xlsx-widths`, `csv-widths`, `manual-width`, `multi-column`, `right-click-keeps` (the filter matches entry ids; slow, one run per entry).

### Manual smoke checklist (run in F5 Extension Development Host on `samples/`)

Mark each line pass or fail below the table.

| # | Steps | Expected |
|---|---|---|
| 1 | Open `samples/test.csv`. Drag the edge of column B wider. Close the tab, reopen it. Then run "Developer: Reload Window" and open it again. | B keeps the width each time. The tab never shows an unsaved dot. |
| 2 | Cmd-click headers A, B, C to select them. Drag the edge of B. | A, B and C all end at the same width. |
| 3 | With A, B, C still selected, double-click the edge of B. | Each of the three fits its own content. |
| 4 | Right-click header B (while A, B, C are selected). | The selection stays. Menu shows Set width..., Equalize widths, Reset width(s), Reset all column widths. |
| 5 | Set width... to 200, Enter. Then Equalize widths. Then Reset width(s). | 200 on all three; all take the widest; all go back to content size. |
| 6 | Resize a column, press Undo, then Redo. | Width goes back, then returns. |
| 7 | Open `samples/test.xlsx`. Resize a column. | Save becomes enabled. Undo the resize: Save disables again. |
| 8 | Resize again and Save. Open the same file in Excel (or Numbers). | The column has the new width. |
| 9 | In a CSV with a resized column C, insert a column before it, then reopen after saving. | The resized width sits on the same data, not on its old position. |
| 10 | Rename the CSV in the Explorer, open it. | Widths came along. |
| 11 | Click Expand in the toolbar on a sheet with a resized column. | The resized column stays at its width; the others widen. |
| 12 | Open an XLSX made in Excel with custom widths. | It opens close to how Excel shows it. |

### Results

Merged to `main` on the owner's instruction (2026-12-10) before any manual result was reported back. The 12-step manual checklist above is therefore **not recorded as run**, and the five new regression entries have not been run (see above). The idea stays in `4-to-qa/` until the checklist is done; run `npm run test:regressions -- <id>` from `main` for the five new entries.
