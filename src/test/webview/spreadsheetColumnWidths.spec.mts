// Column widths in the spreadsheet webview: drag-resize, resizing several selected columns together,
// what gets saved (XLSX in the file, CSV/TSV on the side), undo, and the header menu.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { closeHarness } from './harness.mts';
import { bootSpreadsheet, type SpreadsheetFixture } from './spreadsheetFixture.mts';
import type { HostToSpreadsheetWebview } from '../../protocol/spreadsheet.ts';

const VALUES = [['a1', 'b1', 'c1', 'd1'], ['a2', 'b2', 'c2', 'd2'], ['a3', 'b3', 'c3', 'd3']];

after(closeHarness);

const header = (col: number) => `th.col-header[data-col="${col}"]`;
const handle = (col: number) => `.col-resize-handle[data-col="${col}"]`;

const widthOf = (sheet: SpreadsheetFixture, col: number) =>
    sheet.page.evaluate((c) => (document.querySelector(`table:not([data-stale]) th.col-header[data-col="${c}"]`) as HTMLElement).offsetWidth, col);

/** Drag the right edge of a column header by `dx` pixels. */
async function dragHandle(sheet: SpreadsheetFixture, col: number, dx: number) {
    const box = await sheet.page.locator(handle(col)).boundingBox();
    assert.ok(box, `column ${col} has a resize handle`);
    const x = box.x + 1; // the handle sticks out of its header by 2px and only the inner part takes the mouse
    const y = box.y + box.height / 2;
    await sheet.page.mouse.move(x, y);
    await sheet.page.mouse.down();
    await sheet.page.mouse.move(x + dx / 2, y, { steps: 3 });
    await sheet.page.mouse.move(x + dx, y, { steps: 3 });
    await sheet.page.mouse.up();
}

// Ctrl-click opens the context menu on macOS, so the add-to-selection key there is Cmd.
const ADD_TO_SELECTION = process.platform === 'darwin' ? 'Meta' : 'Control';

/** Selects columns by Ctrl-clicking their headers (a plain click on a header opens its menu). */
async function selectColumns(sheet: SpreadsheetFixture, cols: number[]) {
    for (const col of cols) {
        await sheet.page.click(header(col), { position: { x: 10, y: 8 }, modifiers: [ADD_TO_SELECTION] });
    }
}

async function openHeaderMenu(sheet: SpreadsheetFixture, col: number) {
    await sheet.page.click(header(col), { position: { x: 10, y: 8 }, button: 'right' });
}

const widths = (columnWidths: number[]) => ({ worksheets: [{ name: 'Sheet1', index: 0, totalRows: 3, columnCount: 4, columnWidths, mergedCells: [], rowHeights: [21, 21, 21] }] });

test('a dragged column keeps its width and an XLSX resize is saved with the next save', async () => {
    const sheet = await bootSpreadsheet({ values: VALUES, initVirtualTable: widths([120, 120, 120, 120]) });
    assert.equal(await widthOf(sheet, 1), 120);
    await dragHandle(sheet, 1, 80);
    assert.equal(await widthOf(sheet, 1), 200);
    assert.equal(await widthOf(sheet, 0), 120, 'other columns are untouched');

    // Re-rendering the rows (scroll, expand toggle) must not lose it.
    await sheet.page.click('#toggleExpandButton');
    await sheet.page.waitForTimeout(300);
    assert.equal(await widthOf(sheet, 1), 200, 'Expand does not widen a manually sized column');
    await sheet.page.click('#toggleExpandButton');
    await sheet.page.waitForTimeout(300);
    assert.equal(await widthOf(sheet, 1), 200);

    assert.equal(await sheet.page.locator('#saveEditsButton').isDisabled(), false, 'an XLSX resize is an unsaved change');
    assert.deepEqual(await sheet.postedOf('setColumnWidths'), [], 'XLSX widths are not stored on the side');
    await sheet.page.click('#saveEditsButton');
    const save = await sheet.waitForPosted('saveXlsxEdits');
    assert.deepEqual(save.columnWidths, [120, 200, 120, 120]);
    assert.deepEqual(save.edits, []);
    await sheet.stop();
});

test('a width above the default cap and below the content width is honoured', async () => {
    const sheet = await bootSpreadsheet({ values: [['a very long cell value that needs more room', 'b']], initVirtualTable: { worksheets: [{ name: 'Sheet1', index: 0, totalRows: 1, columnCount: 2, columnWidths: [320, 40], mergedCells: [], rowHeights: [21] }] } });
    assert.equal(await widthOf(sheet, 0), 320, 'wider than the 200px automatic cap');
    assert.equal(await widthOf(sheet, 1), 40);
    await sheet.page.click('#toggleExpandButton');
    await sheet.page.waitForTimeout(300);
    assert.equal(await widthOf(sheet, 0), 320);
    assert.equal(await widthOf(sheet, 1), 40);
    await sheet.stop();
});

test('columns with no manual width (0) are still sized from their content', async () => {
    const sheet = await bootSpreadsheet({ values: [['a very long cell value, longer than eighty pixels', 'b']], initVirtualTable: { worksheets: [{ name: 'Sheet1', index: 0, totalRows: 1, columnCount: 2, columnWidths: [0, 0], mergedCells: [], rowHeights: [21] }] } });
    await sheet.page.waitForFunction(() => (document.querySelector('th.col-header[data-col="0"]') as HTMLElement).offsetWidth > 120);
    assert.ok(await widthOf(sheet, 0) > 120, 'sized from content');
    await sheet.stop();
});

test('a CSV resize is stored on the side at once and does not make the file unsaved', async () => {
    const sheet = await bootSpreadsheet({ values: VALUES, fileType: 'csv', initVirtualTable: widths([0, 0, 0, 0]) });
    await dragHandle(sheet, 2, 60);
    const stored = await sheet.waitForPosted('setColumnWidths');
    assert.equal(stored.sheetIndex, 0);
    assert.equal(stored.widths.length, 4);
    assert.equal(stored.widths[2], await widthOf(sheet, 2));
    assert.deepEqual(stored.widths.filter((_: number, i: number) => i !== 2), [0, 0, 0], 'untouched columns stay automatic');
    assert.equal(await sheet.page.locator('#saveEditsButton').isDisabled(), true, 'a CSV stays clean');
    assert.deepEqual(await sheet.postedOf('saveXlsxEdits'), []);
    await sheet.stop();
});

test('dragging one of several selected columns gives all of them exactly that width', async () => {
    const sheet = await bootSpreadsheet({ values: VALUES, initVirtualTable: widths([100, 140, 180, 220]) });
    await selectColumns(sheet, [0, 1, 2]);
    await dragHandle(sheet, 1, 60);
    assert.equal(await widthOf(sheet, 1), 200);
    assert.equal(await widthOf(sheet, 0), 200, 'the other selected columns follow');
    assert.equal(await widthOf(sheet, 2), 200);
    assert.equal(await widthOf(sheet, 3), 220, 'an unselected column is untouched');

    await sheet.page.click('#saveEditsButton');
    const save = await sheet.waitForPosted('saveXlsxEdits');
    assert.deepEqual(save.columnWidths, [200, 200, 200, 220]);
    await sheet.stop();
});

test('dragging a column outside the selection resizes only that column', async () => {
    const sheet = await bootSpreadsheet({ values: VALUES, initVirtualTable: widths([100, 100, 100, 100]) });
    await selectColumns(sheet, [0, 1]);
    await dragHandle(sheet, 3, 50);
    assert.equal(await widthOf(sheet, 3), 150);
    assert.equal(await widthOf(sheet, 0), 100);
    assert.equal(await widthOf(sheet, 1), 100);
    await sheet.stop();
});

test('undo and redo put the widths back, and undoing a CSV resize stores the old widths again', async () => {
    const sheet = await bootSpreadsheet({ values: VALUES, fileType: 'csv', initVirtualTable: widths([100, 100, 100, 100]) });
    await dragHandle(sheet, 0, 70);
    assert.equal(await widthOf(sheet, 0), 170);
    await sheet.page.click('#undoEditsButton');
    assert.equal(await widthOf(sheet, 0), 100);
    const posts = await sheet.postedOf('setColumnWidths');
    assert.deepEqual(posts[posts.length - 1].widths, [100, 100, 100, 100]);
    await sheet.page.click('#redoEditsButton');
    assert.equal(await widthOf(sheet, 0), 170);
    await sheet.stop();
});

test('an XLSX resize that is undone leaves nothing to save', async () => {
    const sheet = await bootSpreadsheet({ values: VALUES, initVirtualTable: widths([100, 100, 100, 100]) });
    await dragHandle(sheet, 0, 70);
    assert.equal(await sheet.page.locator('#saveEditsButton').isDisabled(), false);
    await sheet.page.click('#undoEditsButton');
    assert.equal(await widthOf(sheet, 0), 100);
    assert.equal(await sheet.page.locator('#saveEditsButton').isDisabled(), true, 'the file holds those widths again');
    assert.deepEqual(await sheet.postedOf('saveXlsxEdits'), []);
    await sheet.stop();
});

test('double-clicking the edge of a selected column fits every selected column to its own content', async () => {
    const sheet = await bootSpreadsheet({
        values: [['short', 'a much much longer value in this column', 'x'], ['s', 'y', 'z']],
        initVirtualTable: { worksheets: [{ name: 'Sheet1', index: 0, totalRows: 2, columnCount: 3, columnWidths: [150, 150, 150], mergedCells: [], rowHeights: [21, 21] }] },
    });
    await selectColumns(sheet, [0, 1]);
    await sheet.page.locator(handle(0)).dblclick({ position: { x: 1, y: 8 } });
    const [a, b, c] = [await widthOf(sheet, 0), await widthOf(sheet, 1), await widthOf(sheet, 2)];
    assert.ok(a < 150, `column A fits its short content (${a})`);
    assert.ok(b > a, `column B fits its longer content (${b} > ${a})`);
    assert.equal(c, 150, 'an unselected column is untouched');
    await sheet.stop();
});

test('header menu: Set width, Equalize widths and Reset widths act on the selected columns', async () => {
    const sheet = await bootSpreadsheet({ values: VALUES, initVirtualTable: widths([100, 160, 220, 90]) });
    await selectColumns(sheet, [0, 2]);

    // Equalize: both take the wider of the two.
    await openHeaderMenu(sheet, 0);
    await sheet.page.click('.header-context-item:has-text("Equalize widths")');
    assert.equal(await widthOf(sheet, 0), 220);
    assert.equal(await widthOf(sheet, 2), 220);
    assert.equal(await widthOf(sheet, 1), 160);

    // Set width: a typed value, same for both.
    await openHeaderMenu(sheet, 2);
    await sheet.page.click('.header-context-item:has-text("Set width of 2 columns")');
    await sheet.page.fill('.header-filter-input[type="number"]', '130');
    await sheet.page.keyboard.press('Enter');
    assert.equal(await widthOf(sheet, 0), 130);
    assert.equal(await widthOf(sheet, 2), 130);
    assert.equal(await widthOf(sheet, 3), 90);

    // Reset the selected columns back to automatic.
    await openHeaderMenu(sheet, 0);
    await sheet.page.click('.header-context-item:has-text("Reset widths")');
    await sheet.page.click('#saveEditsButton');
    const save = await sheet.waitForPosted('saveXlsxEdits');
    assert.deepEqual(save.columnWidths, [0, 160, 0, 90]);
    await sheet.send({ command: 'saveResult', ok: true, isAutosave: false } satisfies HostToSpreadsheetWebview);
    await sheet.page.waitForSelector('#loadingOverlay', { state: 'hidden' });

    // Reset everything.
    await openHeaderMenu(sheet, 1);
    await sheet.page.click('.header-context-item:has-text("Reset all column widths")');
    await sheet.page.click('#saveEditsButton');
    await sheet.page.waitForFunction(() => ((window as any).__posted as any[]).filter(m => m?.command === 'saveXlsxEdits').length === 2);
    const saves = await sheet.postedOf('saveXlsxEdits');
    assert.deepEqual(saves[1].columnWidths, [0, 0, 0, 0]);
    assert.deepEqual(await sheet.problems(), []);
    await sheet.stop();
});

test('inserting a column keeps every width with its column and sends the list with the operation', async () => {
    const sheet = await bootSpreadsheet({ values: VALUES, initVirtualTable: widths([100, 160, 220, 90]) });
    await openHeaderMenu(sheet, 1);
    await sheet.page.click('.header-context-item:has-text("Insert column left")');
    await sheet.page.waitForSelector('th.col-header[data-col="4"]');
    assert.equal(await widthOf(sheet, 0), 100);
    assert.equal(await widthOf(sheet, 2), 160, 'the old column B moved to C with its width');
    assert.equal(await widthOf(sheet, 3), 220);
    assert.equal(await widthOf(sheet, 4), 90);

    await sheet.page.click('#saveEditsButton');
    const save = await sheet.waitForPosted('saveXlsxEdits');
    assert.equal(save.operations.length, 1);
    assert.deepEqual(save.columnWidths, [100, 0, 160, 220, 90], 'the new column is automatic');
    await sheet.stop();
});

test('a CSV with an unsaved column insert sends its widths with the save, not on their own', async () => {
    const sheet = await bootSpreadsheet({ values: VALUES, fileType: 'csv', initVirtualTable: widths([100, 160, 220, 90]) });
    await openHeaderMenu(sheet, 1);
    await sheet.page.click('.header-context-item:has-text("Insert column left")');
    await sheet.page.waitForSelector('th.col-header[data-col="4"]');
    await dragHandle(sheet, 0, 20);
    assert.deepEqual(await sheet.postedOf('setColumnWidths'), [], 'stored widths would not match the file yet');
    await sheet.page.click('#saveEditsButton');
    const save = await sheet.waitForPosted('saveXlsxEdits');
    assert.deepEqual(save.columnWidths, [120, 0, 160, 220, 90]);
    await sheet.stop();
});

test('in version preview a resize changes nothing that is saved', async () => {
    const sheet = await bootSpreadsheet({ values: VALUES, fileType: 'csv', initVirtualTable: { ...widths([100, 100, 100, 100]), previewMode: true, versionId: 'v1', timestamp: 1 } });
    await dragHandle(sheet, 0, 40);
    await sheet.page.waitForTimeout(200);
    assert.deepEqual(await sheet.postedOf('setColumnWidths'), []);
    assert.deepEqual(await sheet.postedOf('saveXlsxEdits'), []);
    await sheet.send({ command: 'saveResult', ok: true } satisfies HostToSpreadsheetWebview);
    await sheet.stop();
});
