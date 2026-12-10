// Column widths on the host: XLSX widths live in the file (Excel characters on disk, pixels in the
// webview), CSV/TSV widths are stored per file on the side and follow renames.

import * as assert from 'assert';
import * as vscode from 'vscode';
import * as Excel from 'exceljs';
import * as fs from 'fs';
import * as path from 'path';
import { closeAllEditors, fixtureDir, openInSheetmark, sheetmark, waitFor } from './helpers';
import type { OpenEditorHandle } from '../../shared/editorTestHooks';

interface InitMessage { command: 'initVirtualTable'; worksheets: Array<{ columnWidths: number[] }> }

const initsOf = (editor: OpenEditorHandle) => editor.sent().filter((m: any) => m?.command === 'initVirtualTable') as InitMessage[];
/** The grid always shows at least 10 columns; the ones past `count` have no width. */
const widthsOf = (init: InitMessage, count: number) => {
    const all = init.worksheets[0].columnWidths;
    assert.ok(all.slice(count).every(width => width === 0), `columns past ${count} have no width: ${JSON.stringify(all)}`);
    return all.slice(0, count);
};
const latestInit = async (editor: OpenEditorHandle) => waitFor('initVirtualTable', () => initsOf(editor).at(-1));

async function reopen(api: Awaited<ReturnType<typeof sheetmark>>, file: string, viewType: string) {
    await closeAllEditors();
    return openInSheetmark(api, file, viewType);
}

async function makeXlsx(file: string, widthsInChars: Array<number | undefined>) {
    const workbook = new Excel.Workbook();
    const sheet = workbook.addWorksheet('Sheet1');
    sheet.addRow(['a', 'b', 'c']);
    sheet.addRow(['1', '2', '3']);
    widthsInChars.forEach((width, i) => { if (width !== undefined) { sheet.getColumn(i + 1).width = width; } });
    await workbook.xlsx.writeFile(file);
}

async function widthsInFile(file: string): Promise<Array<number | undefined>> {
    const workbook = new Excel.Workbook();
    await workbook.xlsx.readFile(file);
    const sheet = workbook.worksheets[0];
    return [1, 2, 3].map(c => sheet.getColumn(c).width);
}

suite('Column widths', () => {
    teardown(closeAllEditors);

    test('CSV widths are stored on the side and come back when the file is reopened', async () => {
        const api = await sheetmark();
        const dir = fixtureDir({ 'data.csv': 'x,y,z\n1,2,3\n' });
        const file = path.join(dir, 'data.csv');
        const editor = await openInSheetmark(api, file, 'xlsxViewer.csv');
        assert.deepStrictEqual(widthsOf(await latestInit(editor), 3), [0, 0, 0], 'no manual widths yet');

        await editor.dispatch({ command: 'setColumnWidths', sheetIndex: 0, widths: [120, 0, 250] });

        const again = await reopen(api, file, 'xlsxViewer.csv');
        assert.deepStrictEqual(widthsOf(await latestInit(again), 3), [120, 0, 250]);
    });

    test('CSV widths are never written into the file', async () => {
        const api = await sheetmark();
        const dir = fixtureDir({ 'data.csv': 'x,y\n1,2\n' });
        const file = path.join(dir, 'data.csv');
        const editor = await openInSheetmark(api, file, 'xlsxViewer.csv');
        await editor.dispatch({ command: 'setColumnWidths', sheetIndex: 0, widths: [120, 90] });
        assert.strictEqual(fs.readFileSync(file, 'utf8'), 'x,y\n1,2\n');
    });

    test('widths from the webview are clamped, and junk is dropped', async () => {
        const api = await sheetmark();
        const dir = fixtureDir({ 'data.csv': 'x,y,z\n1,2,3\n' });
        const file = path.join(dir, 'data.csv');
        const editor = await openInSheetmark(api, file, 'xlsxViewer.csv');
        await editor.dispatch({ command: 'setColumnWidths', sheetIndex: 0, widths: [5, 'wide', 99999] as unknown as number[] });
        const again = await reopen(api, file, 'xlsxViewer.csv');
        assert.deepStrictEqual(widthsOf(await latestInit(again), 3), [20, 0, 1000]);
    });

    test('stored CSV widths past the columns the file has now are ignored, never shifted', async () => {
        const api = await sheetmark();
        const dir = fixtureDir({ 'data.csv': 'x,y,z\n1,2,3\n' });
        const file = path.join(dir, 'data.csv');
        const editor = await openInSheetmark(api, file, 'xlsxViewer.csv');
        await editor.dispatch({ command: 'setColumnWidths', sheetIndex: 0, widths: [100, 200, 300] });
        await closeAllEditors();

        fs.writeFileSync(file, 'x,y\n1,2\n'); // changed outside: one column fewer
        const again = await openInSheetmark(api, file, 'xlsxViewer.csv');
        assert.deepStrictEqual(widthsOf(await latestInit(again), 2), [100, 200]);
    });

    test('a CSV save with a column insert stores the widths that came with it', async () => {
        const api = await sheetmark();
        const dir = fixtureDir({ 'data.csv': 'x,y\n1,2\n' });
        const file = path.join(dir, 'data.csv');
        const editor = await openInSheetmark(api, file, 'xlsxViewer.csv');
        await editor.dispatch({
            command: 'saveXlsxEdits', sheetIndex: 0, edits: [], richEdits: [], styleEdits: [], isAutosave: false,
            operations: [{ type: 'insertColumnLeft', index: 1 }], columnWidths: [0, 140, 90],
        });
        const again = await reopen(api, file, 'xlsxViewer.csv');
        assert.deepStrictEqual(widthsOf(await latestInit(again), 3), [0, 140, 90]);
    });

    test('CSV widths follow a rename done in VS Code', async () => {
        const api = await sheetmark();
        const dir = fixtureDir({ 'a/data.csv': 'x,y\n1,2\n' });
        const from = vscode.Uri.file(path.join(dir, 'a', 'data.csv'));
        const to = vscode.Uri.file(path.join(dir, 'b', 'data.csv'));
        const editor = await openInSheetmark(api, from.fsPath, 'xlsxViewer.csv');
        await editor.dispatch({ command: 'setColumnWidths', sheetIndex: 0, widths: [160, 80] });

        const edit = new vscode.WorkspaceEdit();
        edit.renameFile(from, to, { overwrite: false });
        assert.ok(await vscode.workspace.applyEdit(edit), 'rename failed');

        const reopened = await waitFor('reopened CSV editor', () => api.openEditors().find(e => e.uri().fsPath === to.fsPath));
        assert.deepStrictEqual(widthsOf(await latestInit(reopened), 2), [160, 80]);
    });

    test('an XLSX file opens with the widths Excel stored (characters become pixels), 0 where it stored none', async () => {
        const api = await sheetmark();
        const dir = fixtureDir({});
        const file = path.join(dir, 'book.xlsx');
        await makeXlsx(file, [10, undefined, 30]);
        const editor = await openInSheetmark(api, file, 'xlsxViewer.xlsx');
        assert.deepStrictEqual(widthsOf(await latestInit(editor), 3), [75, 0, 215]);
    });

    test('saving widths writes them into the XLSX and they read back as the same pixels', async () => {
        const api = await sheetmark();
        const dir = fixtureDir({});
        const file = path.join(dir, 'book.xlsx');
        await makeXlsx(file, [10, 20, undefined]);
        const editor = await openInSheetmark(api, file, 'xlsxViewer.xlsx');
        await latestInit(editor);

        // A width change alone is a save: widths 100, automatic, 133.
        await editor.dispatch({ command: 'saveXlsxEdits', sheetIndex: 0, edits: [], richEdits: [], styleEdits: [], operations: [], columnWidths: [100, 0, 133], isAutosave: false });

        const onDisk = await widthsInFile(file);
        assert.strictEqual(onDisk[1], undefined, 'a column reset to automatic has no stored width');
        assert.ok(Math.abs((onDisk[0] ?? 0) - 95 / 7) < 1e-6, 'pixels are written as Excel characters');

        const again = await reopen(api, file, 'xlsxViewer.xlsx');
        assert.deepStrictEqual(widthsOf(await latestInit(again), 3), [100, 0, 133]);
    });

    test('saving widths together with a column insert keeps the list the webview sent', async () => {
        const api = await sheetmark();
        const dir = fixtureDir({});
        const file = path.join(dir, 'book.xlsx');
        await makeXlsx(file, [10, 20, 30]);
        const editor = await openInSheetmark(api, file, 'xlsxViewer.xlsx');
        await latestInit(editor);
        await editor.dispatch({
            command: 'saveXlsxEdits', sheetIndex: 0, edits: [], richEdits: [], styleEdits: [], isAutosave: false,
            operations: [{ type: 'insertColumnLeft', index: 2 }], columnWidths: [75, 0, 145, 215],
        });
        const again = await reopen(api, file, 'xlsxViewer.xlsx');
        assert.deepStrictEqual(widthsOf(await latestInit(again), 4), [75, 0, 145, 215]);
    });
});
