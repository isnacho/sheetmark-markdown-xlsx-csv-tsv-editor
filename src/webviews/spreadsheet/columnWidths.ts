// Column width rules for the spreadsheet webview, as pure functions (unit-tested). Widths are a list of
// pixels per column, in column order (index 0 = column A); 0 means "no manual width": the column is sized
// from its content. Runtime: WEBVIEW (browser).
//
// The host has its own copy of the limits in src/shared/columnWidthUnits.ts (the two runtimes must not
// import each other); keep MIN_COLUMN_WIDTH / MAX_COLUMN_WIDTH in sync.

export const MIN_COLUMN_WIDTH = 20;
export const MAX_COLUMN_WIDTH = 1000;

export function clampWidth(px: number): number {
    if (!Number.isFinite(px)) { return MIN_COLUMN_WIDTH; }
    return Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, Math.round(px)));
}

/** A copy of `widths` with exactly `columnCount` entries: cut, or padded with 0 (automatic). */
export function normalizeWidths(widths: readonly number[], columnCount: number): number[] {
    const result: number[] = [];
    for (let i = 0; i < columnCount; i++) {
        const value = widths[i];
        result.push(typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);
    }
    return result;
}

/**
 * The columns a resize or width command acts on: the whole selection when `clicked` is one of several
 * selected columns, otherwise just `clicked`. Sorted, without duplicates.
 */
export function resizeTargets(clicked: number, selected: Iterable<number>): number[] {
    const set = new Set(selected);
    if (set.size > 1 && set.has(clicked)) {
        return [...set].sort((a, b) => a - b);
    }
    return [clicked];
}

/** Every target column gets exactly `px` (clamped). Other columns are untouched. */
export function applyWidthToColumns(widths: readonly number[], targets: readonly number[], px: number, columnCount: number): number[] {
    const next = normalizeWidths(widths, columnCount);
    const width = clampWidth(px);
    for (const col of targets) {
        if (col >= 0 && col < columnCount) { next[col] = width; }
    }
    return next;
}

/** Every target column gets the width of the widest target; `current(col)` is the width a column shows now. */
export function equalizeWidths(widths: readonly number[], targets: readonly number[], columnCount: number, current: (col: number) => number): number[] {
    const valid = targets.filter(col => col >= 0 && col < columnCount);
    if (valid.length === 0) { return normalizeWidths(widths, columnCount); }
    const widest = Math.max(...valid.map(current));
    return applyWidthToColumns(widths, valid, widest, columnCount);
}

/** The targets (or every column when `targets` is null) go back to automatic sizing. */
export function resetWidths(widths: readonly number[], targets: readonly number[] | null, columnCount: number): number[] {
    const next = normalizeWidths(widths, columnCount);
    if (targets === null) { return next.map(() => 0); }
    for (const col of targets) {
        if (col >= 0 && col < columnCount) { next[col] = 0; }
    }
    return next;
}

export function widthsEqual(a: readonly number[], b: readonly number[]): boolean {
    if (a.length !== b.length) { return false; }
    return a.every((value, i) => value === b[i]);
}
