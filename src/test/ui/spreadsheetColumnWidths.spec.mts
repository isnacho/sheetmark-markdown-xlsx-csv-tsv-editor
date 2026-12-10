// Column widths in the real VS Code window: a real mouse drag on a column header edge, then close and
// reopen. XLSX widths must be in the saved file; CSV widths must come back from VS Code's own storage
// (the same user data folder is reused for the second window). Run with `npm run test:ui`.

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import { LIGHT, MOD, withEditor, type Editor } from './harness.mts';

const CSV = 'Name,Qty,Notes\nApple,3,fresh\nPear,5,ripe\n';

/** A header's rendered width in CSS pixels. */
async function headerWidth(editor: Editor, col: number): Promise<number> {
    return editor.frame.locator(`#xlsxTable th[data-col="${col}"]`).evaluate(el => Math.round(el.getBoundingClientRect().width));
}

/** Drag the right edge of column `col` by `dx` pixels with the real mouse. */
async function dragColumn(editor: Editor, col: number, dx: number): Promise<void> {
    const box = await editor.frame.locator(`.col-resize-handle[data-col="${col}"]`).boundingBox();
    assert.ok(box, `column ${col} has a resize handle`);
    // The handle sticks out of its header by 2px and only the inner part takes the mouse.
    const x = box.x + 1;
    const y = box.y + box.height / 2;
    await editor.page.mouse.move(x, y);
    await editor.page.mouse.down();
    await editor.page.mouse.move(x + dx / 2, y, { steps: 4 });
    await editor.page.mouse.move(x + dx, y, { steps: 4 });
    await editor.page.mouse.up();
    await editor.page.waitForTimeout(500);
}

test('csv: a dragged column width is still there after closing and reopening the file', { timeout: 180000 }, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'smk-ui-widths-'));
    let dragged = 0;
    await withEditor({ content: CSV, ext: 'csv' }, LIGHT, async editor => {
        const before = await headerWidth(editor, 1);
        await dragColumn(editor, 1, 120);
        dragged = await headerWidth(editor, 1);
        assert.ok(dragged >= before + 100, `column B grew from ${before}px to ${dragged}px`);
        assert.equal(editor.raw(), CSV, 'a CSV resize never changes the file');
        assert.equal(await editor.frame.locator('#saveEditsButton').isDisabled(), true, 'a CSV resize is not an unsaved change');
    }, { dir });
    await withEditor({ content: CSV, ext: 'csv' }, LIGHT, async editor => {
        assert.equal(await headerWidth(editor, 1), dragged, 'column B opens at the width it was left at');
        assert.ok(await headerWidth(editor, 0) < dragged, 'column A is untouched');
        await editor.shot('spreadsheet-csv-widths-reopened');
    }, { dir });
});

test('xlsx: a dragged column width is saved into the file and shown again after reopening', { timeout: 180000 }, async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Sheet1');
    sheet.addRow(['Name', 'Qty', 'Notes']);
    sheet.addRow(['Apple', 3, 'fresh']);
    const content = Buffer.from(await workbook.xlsx.writeBuffer());
    const dir = mkdtempSync(join(tmpdir(), 'smk-ui-widths-'));
    let dragged = 0;
    await withEditor({ content, ext: 'xlsx' }, LIGHT, async editor => {
        await dragColumn(editor, 1, 150);
        dragged = await headerWidth(editor, 1);
        assert.equal(await editor.frame.locator('#saveEditsButton').isDisabled(), false, 'an XLSX resize is an unsaved change');
        await editor.page.keyboard.press(`${MOD}+s`);
        await editor.page.waitForTimeout(1500);
        const saved = new ExcelJS.Workbook();
        await saved.xlsx.load(editor.bytes() as unknown as ArrayBuffer);
        const chars = saved.getWorksheet('Sheet1')!.getColumn(2).width;
        assert.ok(chars !== undefined && chars > 15, `column B is stored as ${chars} characters`);
        assert.ok(!saved.getWorksheet('Sheet1')!.getColumn(1).width, 'column A keeps no manual width');
    }, { dir });
    await withEditor({ content, ext: 'xlsx' }, LIGHT, async editor => {
        assert.equal(await headerWidth(editor, 1), dragged, 'column B opens at the width that was saved');
    }, { dir });
});
