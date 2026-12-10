// Changing column widths and keeping them: the one place where a width list on screen becomes undo
// history and a saved change. Pure width rules are in columnWidths.ts.
//
// - XLSX: the list goes into the edit ledger, so the file shows as unsaved and the next save writes it.
// - CSV/TSV hold data only: the list is sent to the host at once (`setColumnWidths`) and stored on the
//   side, without marking the file unsaved. The exception is a sheet with unsaved column inserts or
//   deletes: then the list rides the ledger, so the stored widths always match the columns the file has.
// Runtime: WEBVIEW (browser).

import { ledger } from './ledger';
import { post } from './messaging';
import { recordChange } from './persistence';
import { state } from './state';
import { pushWidthsUndoEntry } from './undo';
import { normalizeWidths, widthsEqual } from './columnWidths';

export interface ColumnWidthHooks {
    /** Draws the current `state.columnWidths` (manual columns exact, automatic ones sized from content). */
    refreshColumnWidths(): void;
}

let hooks: ColumnWidthHooks;

export function initColumnWidthCommands(h: ColumnWidthHooks): void {
    hooks = h;
}

/** After a column was inserted or deleted: the host gets the whole list together with the operation. */
export function recordColumnWidthsAfterStructureEdit(): void {
    state.columnWidths = normalizeWidths(state.columnWidths, state.columnCount);
    ledger.recordColumnWidths(state.currentWorksheet, state.columnWidths);
}

function persistColumnWidths(original?: readonly number[]): void {
    const sheet = state.currentWorksheet;
    const widths = normalizeWidths(state.columnWidths, state.columnCount);
    state.columnWidths = widths;
    // The sheet's metadata is what it is drawn from after a sheet switch, so it follows the edit.
    const meta = state.worksheetsMeta[sheet];
    if (meta) { meta.columnWidths = [...widths]; }

    if (state.isDataOnly && !ledger.hasOps(sheet)) {
        post({ command: 'setColumnWidths', sheetIndex: sheet, widths });
    } else {
        ledger.recordColumnWidths(sheet, widths, original);
    }
    // Refreshes the toolbar (Undo and Redo, and Save for XLSX); a CSV is not dirty, so nothing autosaves.
    recordChange('layout');
}

/** Puts `widths` on screen and stores them; used by undo and redo, and by `changeColumnWidths`. */
export function applyColumnWidths(widths: number[], original?: readonly number[]): void {
    state.columnWidths = normalizeWidths(widths, state.columnCount);
    if (!state.isVersionPreviewMode) { persistColumnWidths(original); }
    hooks.refreshColumnWidths();
}

/**
 * The user changed widths (drag, Set width, Equalize, Reset, auto-fit): `next` is the whole new list.
 * Does nothing when no width really changes. One undo step per call.
 */
export function changeColumnWidths(next: number[]): void {
    const before = normalizeWidths(state.columnWidths, state.columnCount);
    const after = normalizeWidths(next, state.columnCount);
    if (widthsEqual(before, after)) {
        hooks.refreshColumnWidths();
        return;
    }
    if (!state.isVersionPreviewMode) { pushWidthsUndoEntry(before, after); }
    applyColumnWidths(after, before);
}
