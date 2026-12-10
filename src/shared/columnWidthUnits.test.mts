import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_COLUMN_WIDTH_PX, MIN_COLUMN_WIDTH_PX, charsToPx, pxToChars, sanitizeColumnWidths } from './columnWidthUnits.ts';

test('charsToPx: unset or invalid widths are 0 (automatic), real ones become pixels', () => {
    assert.equal(charsToPx(undefined), 0);
    assert.equal(charsToPx(null), 0);
    assert.equal(charsToPx(0), 0);
    assert.equal(charsToPx(Number.NaN), 0);
    assert.equal(charsToPx(10), 75);
    assert.equal(charsToPx(8.43), 64);
    assert.equal(charsToPx(0.1), MIN_COLUMN_WIDTH_PX);
    assert.equal(charsToPx(1e6), MAX_COLUMN_WIDTH_PX);
});

test('a pixel width survives the round trip through Excel units', () => {
    for (const px of [20, 64, 75, 100, 133, 257, 1000]) {
        assert.equal(charsToPx(pxToChars(px)), px);
    }
});

test('sanitizeColumnWidths cuts to the column count, pads with 0 and never shifts widths', () => {
    assert.deepEqual(sanitizeColumnWidths([100, 200, 300], 2), [100, 200]);
    assert.deepEqual(sanitizeColumnWidths([100], 3), [100, 0, 0]);
    assert.deepEqual(sanitizeColumnWidths([0, 150], 2), [0, 150]);
});

test('sanitizeColumnWidths rejects junk from the webview', () => {
    assert.deepEqual(sanitizeColumnWidths([Number.NaN, -3, 'wide', null, Infinity, 5, 5000], 7), [0, 0, 0, 0, 0, MIN_COLUMN_WIDTH_PX, MAX_COLUMN_WIDTH_PX]);
    assert.deepEqual(sanitizeColumnWidths('nope', 2), [0, 0]);
    assert.deepEqual(sanitizeColumnWidths(undefined, 1), [0]);
    assert.deepEqual(sanitizeColumnWidths([1, 2], Number.NaN), []);
    assert.equal(sanitizeColumnWidths([], 1e9).length, 16384, 'the column count is bounded');
});
