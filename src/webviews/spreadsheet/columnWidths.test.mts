import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    MAX_COLUMN_WIDTH, MIN_COLUMN_WIDTH, applyWidthToColumns, clampWidth, equalizeWidths, normalizeWidths, resetWidths, resizeTargets, widthsEqual,
} from './columnWidths.ts';

test('clampWidth keeps widths inside the limits and rounds', () => {
    assert.equal(clampWidth(5), MIN_COLUMN_WIDTH);
    assert.equal(clampWidth(99999), MAX_COLUMN_WIDTH);
    assert.equal(clampWidth(120.6), 121);
    assert.equal(clampWidth(Number.NaN), MIN_COLUMN_WIDTH);
});

test('normalizeWidths pads with 0, cuts, and turns junk into 0', () => {
    assert.deepEqual(normalizeWidths([100, 200], 4), [100, 200, 0, 0]);
    assert.deepEqual(normalizeWidths([100, 200, 300], 2), [100, 200]);
    assert.deepEqual(normalizeWidths([-5, Number.NaN, 90], 3), [0, 0, 90]);
});

test('resizeTargets: a column inside a multi-selection acts on the whole selection, anything else on itself', () => {
    assert.deepEqual(resizeTargets(2, new Set([4, 2, 0])), [0, 2, 4]);
    assert.deepEqual(resizeTargets(3, new Set([4, 2, 0])), [3], 'dragging a column outside the selection');
    assert.deepEqual(resizeTargets(2, new Set([2])), [2], 'a single selected column is just that column');
    assert.deepEqual(resizeTargets(1, new Set()), [1]);
});

test('applyWidthToColumns gives every target exactly the same width and leaves the others alone', () => {
    assert.deepEqual(applyWidthToColumns([100, 0, 300, 400], [0, 2], 150, 4), [150, 0, 150, 400]);
    assert.deepEqual(applyWidthToColumns([100], [0, 5], 5, 2), [MIN_COLUMN_WIDTH, 0], 'clamped, and out-of-range targets are ignored');
});

test('equalizeWidths uses the widest target as shown now', () => {
    const shown = [100, 220, 140, 999];
    assert.deepEqual(equalizeWidths([100, 0, 0, 0], [0, 1, 2], 4, col => shown[col]), [220, 220, 220, 0]);
    assert.deepEqual(equalizeWidths([100], [], 1, () => 5), [100]);
});

test('resetWidths clears the targets, or every column when targets is null', () => {
    assert.deepEqual(resetWidths([100, 200, 300], [1], 3), [100, 0, 300]);
    assert.deepEqual(resetWidths([100, 200, 300], null, 3), [0, 0, 0]);
});

test('widthsEqual compares lists by value', () => {
    assert.equal(widthsEqual([1, 2], [1, 2]), true);
    assert.equal(widthsEqual([1, 2], [1, 3]), false);
    assert.equal(widthsEqual([1], [1, 0]), false);
});
