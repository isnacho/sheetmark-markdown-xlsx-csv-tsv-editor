// Column widths on the extension-host side: Excel stores a width in "characters", the webview works in
// pixels (0 = no manual width, size from content). Pure functions, unit-tested. Runtime: HOST (Node).
//
// The webview has its own copy of the limits in src/webviews/spreadsheet/columnWidths.ts (the two
// runtimes must not import each other); keep MIN_COLUMN_WIDTH_PX / MAX_COLUMN_WIDTH_PX in sync.

export const MIN_COLUMN_WIDTH_PX = 20;
export const MAX_COLUMN_WIDTH_PX = 1000;
/** Upper bound on the number of columns accepted from the webview (Excel has 16384). */
export const MAX_COLUMN_COUNT = 16384;

/** Excel's default font draws one character in about 7 px, plus 5 px of cell padding. */
const PX_PER_CHAR = 7;
const PX_PADDING = 5;

/** An Excel column width (characters) as pixels; 0 when the column has no explicit width. */
export function charsToPx(chars: number | undefined | null): number {
    if (typeof chars !== 'number' || !Number.isFinite(chars) || chars <= 0) { return 0; }
    return clampPx(Math.round(chars * PX_PER_CHAR + PX_PADDING));
}

/** Pixels as an Excel column width, not rounded so that `charsToPx(pxToChars(px)) === px`. */
export function pxToChars(px: number): number {
    return (px - PX_PADDING) / PX_PER_CHAR;
}

function clampPx(px: number): number {
    return Math.min(MAX_COLUMN_WIDTH_PX, Math.max(MIN_COLUMN_WIDTH_PX, px));
}

/**
 * Widths from storage or from the webview, made safe for `columnCount` columns: anything that is not a
 * finite positive number becomes 0 (automatic), the rest is clamped and rounded, the list is cut to
 * `columnCount` and padded with 0. Widths never shift onto other columns.
 */
export function sanitizeColumnWidths(raw: unknown, columnCount: number): number[] {
    const count = Number.isFinite(columnCount) ? Math.max(0, Math.min(MAX_COLUMN_COUNT, Math.floor(columnCount))) : 0;
    const list = Array.isArray(raw) ? raw : [];
    const result: number[] = [];
    for (let i = 0; i < count; i++) {
        const value = list[i];
        result.push(typeof value === 'number' && Number.isFinite(value) && value > 0 ? clampPx(Math.round(value)) : 0);
    }
    return result;
}
