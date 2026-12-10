// Undo/redo for the spreadsheet webview, one stack pair per sheet. Four kinds of entries:
// 'style' (per-cell DOM + pending style snapshots, used for text, formatting and controls),
// 'values' (cell values only: paste and clear), 'widths' (the column-width list) and 'sheet' (whole-worksheet snapshots, used for
// structure edits, merges and inserted controls). Undoing or redoing records the restored state into
// the edit ledger and saves it like any other edit, so history survives a save; only 'sheet' entries
// and formatting that are already on disk are dropped when a save succeeds (dropUnrecoverableUndoEntries),
// because restoring a snapshot would no longer match the file.
// Runtime: WEBVIEW (browser).

import { Utils } from '../shared/utils';
import { state } from './state';
import { getCellNormalizedValue, normalizeCellText } from './cellValues';
import { recordCellValue, recordChange } from './persistence';
import { deletePendingStyle, getPendingStyle, ledger, setPendingStyle } from './ledger';
import type { CellUndoState, EditUndoEntry, WorksheetStateSnapshot } from './components/spreadsheetTypes';
import { cloneCellData, normalizeRowsAfterStructureChange } from './components/spreadsheetSheetDataComponent';
import { getMutableRowsSnapshot, invalidateRowMetrics } from './rowLayout';
import { cloneCellStyleEdit } from './styleEdits';
import { applyInteractiveControlState } from './interactiveControls';

/** What undo needs from the rest of the webview (still in spreadsheetWebview.ts). */
export interface UndoHooks {
    clearSelection(): void;
    hideHeaderContextMenu(): void;
    rerenderCurrentSheetFromLocalState(): void;
    applyFindHighlightsInVisibleCells(): void;
    /** Puts a column-width list back on screen and records it (ledger or CSV/TSV storage). */
    applyColumnWidths(widths: number[]): void;
}

let hooks: UndoHooks;

/** Call once at startup, before any edit. */
export function initUndo(h: UndoHooks): void {
    hooks = h;
}

export function captureCellUndoState(cell: HTMLElement): CellUndoState | null {
    const row = parseInt(cell.getAttribute('data-row') || '-1', 10);
    const col = parseInt(cell.getAttribute('data-col') || '-1', 10);
    const rowNum = parseInt(cell.getAttribute('data-rownum') || '0', 10);
    const colNum = parseInt(cell.getAttribute('data-colnum') || '0', 10);
    if (row < 0 || col < 0 || !rowNum || !colNum) {return null;}

    const key = `${rowNum}:${colNum}`;
    const pendingStyle = cloneCellStyleEdit(getPendingStyle(key) || null);
    const dropdown = cell.querySelector('.xlsx-cell-dropdown') as HTMLSelectElement | null;
    const dropdownValue = dropdown
        ? normalizeCellText(dropdown.value || '')
        : (cell.getAttribute('data-dropdown-value') || '');

    return {
        row,
        col,
        key,
        styleAttr: cell.getAttribute('style') || '',
        innerHtml: cell.innerHTML,
        dataCellType: cell.getAttribute('data-cell-type') || 'text',
        dataCheckboxChecked: cell.getAttribute('data-checkbox-checked') || '',
        dataDropdownValue: dropdownValue,
        dataRatingValue: cell.getAttribute('data-rating-value') || '',
        dataDateValue: cell.getAttribute('data-date-value') || '',
        pendingStyle,
        value: getCellNormalizedValue(cell).replace(/\u00a0/g, '')
    };
}

export function applyCellUndoState(undoState: CellUndoState) {
    const cell = document.querySelector(`td[data-row="${undoState.row}"][data-col="${undoState.col}"]`) as HTMLElement | null;
    if (cell) {
        if (undoState.styleAttr) {
            cell.setAttribute('style', undoState.styleAttr);
        } else {
            cell.removeAttribute('style');
        }
        cell.innerHTML = undoState.innerHtml;

        cell.setAttribute('data-cell-type', undoState.dataCellType || 'text');
        if (undoState.dataCheckboxChecked) {
            cell.setAttribute('data-checkbox-checked', undoState.dataCheckboxChecked);
        } else {
            cell.removeAttribute('data-checkbox-checked');
        }
        if (undoState.dataDropdownValue) {
            cell.setAttribute('data-dropdown-value', undoState.dataDropdownValue);
        } else {
            cell.removeAttribute('data-dropdown-value');
        }
        if (undoState.dataRatingValue) {
            cell.setAttribute('data-rating-value', undoState.dataRatingValue);
        } else {
            cell.removeAttribute('data-rating-value');
        }
        if (undoState.dataDateValue) {
            cell.setAttribute('data-date-value', undoState.dataDateValue);
        } else {
            cell.removeAttribute('data-date-value');
        }

        const select = cell.querySelector('.xlsx-cell-dropdown') as HTMLSelectElement | null;
        if (select) {
            select.value = undoState.dataDropdownValue || '';
        }

        applyInteractiveControlState(cell);
    }

    if (undoState.pendingStyle) {
        setPendingStyle(undoState.key, cloneCellStyleEdit(undoState.pendingStyle)!);
    } else {
        deletePendingStyle(undoState.key);
    }

    // The restored value goes into the ledger too, so an undo is saved like any other edit.
    if (undoState.value !== undefined) {
        const [rowNum, colNum] = undoState.key.split(':').map(Number);
        recordCellValue(rowNum, colNum, undoState.value);
    }
}

export function captureWorksheetStateSnapshot(): WorksheetStateSnapshot {
    return {
        rows: cloneCellData(getMutableRowsSnapshot()),
        totalRows: state.totalRows,
        columnCount: state.columnCount,
        columnWidths: cloneCellData(state.columnWidths),
        allRowHeights: cloneCellData(state.allRowHeights),
        mergedCells: cloneCellData(state.mergedCells || []),
        pending: ledger.snapshot(state.currentWorksheet)
    };
}

/** Puts a snapshot's rows and sizes back into `state` (no re-render, the ledger is untouched). */
export function applyWorksheetSnapshotState(snapshot: WorksheetStateSnapshot) {
    state.totalRows = snapshot.totalRows;
    state.columnCount = snapshot.columnCount;
    state.columnWidths = cloneCellData(snapshot.columnWidths || []);
    state.allRowHeights = cloneCellData(snapshot.allRowHeights || []);
    invalidateRowMetrics();
    state.mergedCells = cloneCellData(snapshot.mergedCells || []);
    normalizeRowsAfterStructureChange(cloneCellData(snapshot.rows || []), state.rowCache);
}

export function restoreWorksheetStateSnapshot(snapshot: WorksheetStateSnapshot) {
    applyWorksheetSnapshotState(snapshot);
    ledger.restore(state.currentWorksheet, snapshot.pending);
    hooks.clearSelection();
    hooks.hideHeaderContextMenu();
    hooks.rerenderCurrentSheetFromLocalState();
}

let undoSeq = 0;

/** The sequence number of the most recent undo entry (entries made later have a higher one). */
export function lastUndoSeq(): number {
    return undoSeq;
}

function pushEntry(entry: EditUndoEntry) {
    state.editUndoStack.push(entry);
    if (state.editUndoStack.length > 100) {
        state.editUndoStack.shift();
    }
    state.editRedoStack.length = 0;
}

export function pushEditUndoEntry(entry: { before: CellUndoState[]; after: CellUndoState[] }) {
    if (!entry.before.length || !entry.after.length) {return;}
    pushEntry({ kind: 'style', seq: ++undoSeq, before: entry.before, after: entry.after });
}

export function pushSheetUndoEntry(before: WorksheetStateSnapshot, after: WorksheetStateSnapshot) {
    pushEntry({ kind: 'sheet', seq: ++undoSeq, before, after });
}

/** Paste and clear: the values of the cells they changed, before and after (1-based addresses). */
export function pushValuesUndoEntry(before: Array<{ row: number; col: number; value: string }>, after: Array<{ row: number; col: number; value: string }>) {
    if (!before.length) {return;}
    pushEntry({ kind: 'values', seq: ++undoSeq, before, after });
}

/** A column-width change: the full lists before and after (px per column, 0 = automatic). */
export function pushWidthsUndoEntry(before: number[], after: number[]) {
    pushEntry({ kind: 'widths', seq: ++undoSeq, before: [...before], after: [...after] });
}

function applyValuesEntry(values: Array<{ row: number; col: number; value: string }>) {
    values.forEach(({ row, col, value }) => recordCellValue(row, col, value));
    hooks.rerenderCurrentSheetFromLocalState();
}

function applyEntry(entry: EditUndoEntry, direction: 'before' | 'after') {
    if (entry.kind === 'style') {
        entry[direction].forEach((undoState: CellUndoState) => applyCellUndoState(undoState));
    } else if (entry.kind === 'values') {
        applyValuesEntry(entry[direction]);
    } else if (entry.kind === 'widths') {
        hooks.applyColumnWidths([...entry[direction]]);
    } else {
        restoreWorksheetStateSnapshot(entry[direction]);
    }
}

export function canUndo(): boolean {
    return state.editUndoStack.length > 0;
}

export function canRedo(): boolean {
    return state.editRedoStack.length > 0;
}

/**
 * While a save is in flight, a structure or formatting step cannot be undone or redone: restoring its
 * snapshot would replace the pending operations the host is writing right now. Text and value steps are
 * safe (the ledger keeps what was sent), so they still go through.
 */
function blockedBySave(entry: EditUndoEntry | undefined): boolean {
    if (!entry || !state.isSaving) {return false;}
    if (entry.kind !== 'sheet' && !changesFormatting(entry)) {return false;}
    Utils.showToast('Saving, try again in a moment');
    return true;
}

function changeKindOf(entry: EditUndoEntry): 'structure' | 'layout' | 'text' {
    return entry.kind === 'sheet' ? 'structure' : entry.kind === 'widths' ? 'layout' : 'text';
}

export function undoEditAction() {
    if (blockedBySave(state.editUndoStack[state.editUndoStack.length - 1])) {return false;}
    const entry = state.editUndoStack.pop();
    if (!entry) {return false;}

    applyEntry(entry, 'before');
    state.editRedoStack.push(entry);
    hooks.applyFindHighlightsInVisibleCells();
    recordChange(changeKindOf(entry));
    return true;
}

export function redoEditAction() {
    if (blockedBySave(state.editRedoStack[state.editRedoStack.length - 1])) {return false;}
    const entry = state.editRedoStack.pop();
    if (!entry) {return false;}

    applyEntry(entry, 'after');
    state.editUndoStack.push(entry);
    hooks.applyFindHighlightsInVisibleCells();
    recordChange(changeKindOf(entry));
    return true;
}

export function pushSingleCellUndo(before: CellUndoState | null, after: CellUndoState | null) {
    if (!before || !after) {return;}
    pushEditUndoEntry({ before: [before], after: [after] });
}

/** Switching sheets: each sheet keeps its own undo and redo history. */
export function switchUndoSheet(fromSheet: number, toSheet: number) {
    if (fromSheet === toSheet) {return;}
    state.undoStacksBySheet.set(fromSheet, { undo: state.editUndoStack, redo: state.editRedoStack });
    const next = state.undoStacksBySheet.get(toSheet);
    state.editUndoStack = next ? next.undo : [];
    state.editRedoStack = next ? next.redo : [];
    state.undoStacksBySheet.delete(toSheet);
}

/** The file was reloaded from disk (or restored): no sheet has history any more. */
export function resetUndoHistory() {
    state.editUndoStack = [];
    state.editRedoStack = [];
    state.undoStacksBySheet.clear();
}

function changesFormatting(entry: EditUndoEntry): boolean {
    if (entry.kind !== 'style') {return false;}
    return entry.before.some((before, index) => {
        const after = entry.after[index];
        return !after
            || before.styleAttr !== after.styleAttr
            || JSON.stringify(before.pendingStyle) !== JSON.stringify(after.pendingStyle);
    });
}

/**
 * A save of `sheetIndex` succeeded. Entries made up to `upToSeq` that restore a snapshot ('sheet') or
 * formatting can no longer be undone correctly, because what they would restore is not on disk any
 * more and no inverse operation exists yet. When the save drops any such entry, every older entry of
 * that sheet goes too: they hold cell addresses and styles from before the structure edit or the
 * formatting, so undoing them would write into the wrong cell (a row was inserted above) or put back
 * an unformatted style. Undo then disables instead of misleading. Entries made after the save was sent
 * stay. When the save carried only text and control edits nothing is dropped: undoing those records
 * the old value, which is then saved.
 */
export function dropUnrecoverableUndoEntries(sheetIndex: number, upToSeq: number) {
    const stacksOf = () => sheetIndex === state.currentWorksheet
        ? { undo: state.editUndoStack, redo: state.editRedoStack }
        : state.undoStacksBySheet.get(sheetIndex);
    const stacks = stacksOf();
    if (!stacks) {return;}
    const unrecoverable = (entry: EditUndoEntry) => entry.seq <= upToSeq && (entry.kind === 'sheet' || changesFormatting(entry));
    if (![...stacks.undo, ...stacks.redo].some(unrecoverable)) {return;}
    const keep = (entry: EditUndoEntry) => entry.seq > upToSeq;
    stacks.undo = stacks.undo.filter(keep);
    stacks.redo = stacks.redo.filter(keep);
    if (sheetIndex === state.currentWorksheet) {
        state.editUndoStack = stacks.undo;
        state.editRedoStack = stacks.redo;
    }
}
