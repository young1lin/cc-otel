import { test } from 'node:test';
import assert from 'node:assert/strict';
import { File } from 'node:buffer';
import { cursorImportForm, cursorImportView } from '../js/cursor-import.js';

test('the streaming CSV parser sees keep_zero before the first file', () => {
    const files = [new File(['a'], 'a.csv'), new File(['b'], 'b.csv')];
    const form = cursorImportForm(files, true);
    assert.deepEqual([...form.keys()], ['keep_zero', 'files', 'files']);
    assert.equal(form.get('keep_zero'), '1');
    assert.deepEqual(form.getAll('files').map(f => f.name), ['a.csv', 'b.csv']);
    assert.deepEqual([...cursorImportForm(files, false).keys()], ['files', 'files']);
});

test('cursorImportView: idle without files keeps start disabled', () => {
    const v = cursorImportView(null, false, false);
    assert.equal(v.running, false);
    assert.equal(v.status, '');
    assert.equal(v.progress.visible, false);
    assert.equal(v.startLabel, 'Import Cursor CSV');
    assert.equal(v.startDisabled, true);
    assert.equal(v.chooseDisabled, false);
});

test('cursorImportView: chosen files enable start; other writers block it', () => {
    assert.equal(cursorImportView(null, true, false).startDisabled, false);
    assert.equal(cursorImportView(null, true, true).startDisabled, true);
    assert.equal(cursorImportView(null, true, true).chooseDisabled, true);
});

test('cursorImportView: running shows progress and disables everything', () => {
    const v = cursorImportView({
        running: true, total_rows: 100, processed_rows: 25,
        inserted_rows: 20, duplicate_rows: 5,
    }, true, false);
    assert.equal(v.running, true);
    assert.equal(v.status, 'Importing…');
    // Progress bar: exact fraction for the fill, rounded % for text, counts
    // and running tallies in the meta line (same language as the DB import).
    assert.equal(v.progress.visible, true);
    assert.equal(v.progress.fraction, 0.25);
    assert.equal(v.progress.ariaPercent, 25);
    assert.equal(v.progress.countText, '25 / 100 rows · inserted 20 · duplicates 5');
    assert.equal(v.progress.percentText, '25%');
    assert.equal(v.startLabel, 'Importing…');
    assert.equal(v.startDisabled, true);
});

test('cursorImportView: done summarizes dedup counters', () => {
    const v = cursorImportView({
        running: false, error: '', finished_at: 1770000000,
        last_result: {
            inserted_rows: 18890, duplicate_rows: 0,
            skipped_zero_rows: 1793, identity_violations: 2, invalid_rows: 0,
        },
    }, true, false);
    assert.match(v.status, /Done: 18,890 rows added/);
    assert.match(v.status, /1,793 zero-token skipped/);
    assert.match(v.status, /2 row anomalies/);
    assert.equal(v.startLabel, 'Import Cursor CSV');
    assert.equal(v.startDisabled, false);
});

test('cursorImportView: failure offers retry and a public message', () => {
    const v = cursorImportView({ running: false, error: 'the import failed; committed rows are kept' }, true, false);
    assert.match(v.status, /Import failed: the import failed/);
    assert.equal(v.startLabel, 'Retry import');
    assert.equal(v.startDisabled, false);
});

test('cursorImportView: superseded hint appended only when non-zero', () => {
    const base = {
        running: false, error: '', finished_at: 1770000000,
        last_result: { inserted_rows: 10, duplicate_rows: 0 },
    };
    assert.equal(cursorImportView(base, true, false).status.includes('revised rows'), false);
    const hinted = cursorImportView({ ...base, superseded_hint: 3 }, true, false);
    assert.match(hinted.status, /⚠ 3 possibly revised rows \(both kept\)/);
});

test('cursorImportView: history normalizes entries and survives empty jobs', () => {
    assert.deepEqual(cursorImportView(null, false, false).history, []);
    const v = cursorImportView({
        running: false,
        history: [
            { file: 'usage-events-a.csv', rows: '18890', imported_at: '1794070225' },
            { file: 'usage-events-b.csv', rows: 2651, imported_at: 1794071970 },
        ],
    }, false, false);
    assert.deepEqual(v.history, [
        { file: 'usage-events-a.csv', rows: 18890, importedAt: 1794070225 },
        { file: 'usage-events-b.csv', rows: 2651, importedAt: 1794071970 },
    ]);
});

test('cursorImportView: dry-run preview line formats result and states', () => {
    assert.equal(cursorImportView(null, true, false, null).previewText, '');
    assert.equal(cursorImportView(null, true, false, { pending: true }).previewText, 'Previewing…');
    assert.equal(cursorImportView(null, true, false, { error: true }).previewText, '');
    assert.equal(cursorImportView(null, true, false, { none_importable: true }).previewText,
        'No importable rows in these files');
    const text = cursorImportView(null, true, false, {
        files: [{ file: 'a.csv' }, { file: 'b.csv' }],
        total_new: 412, total_duplicates: 1204,
        first_date: '2025-06-18', last_date: '2026-11-07',
        new_models: ['mimo-v2-flash', 'github_bugbot', 'x1', 'x2', 'x3', 'x4', 'x5'],
    }).previewText;
    assert.match(text, /^412 new · 1,204 duplicates/);
    assert.match(text, /2025-06-18 → 2026-11-07/);
    assert.match(text, /New models: mimo-v2-flash, github_bugbot, x1, x2 \+3/);
});

test('single-day preview and result show rows skipped by the CSV parser', () => {
    const preview = {
        first_date: '2026-12-13', last_date: '2026-12-13',
        total_new: 5, total_duplicates: 2, skipped_zero_rows: 3,
    };
    assert.equal(cursorImportView(null, true, false, preview).previewText,
        '5 new · 2 duplicates · 3 zero-token skipped · 2026-12-13');
    const job = {
        finished_at: 123, skipped_zero_rows: 3, identity_violations: 1, invalid_rows: 2,
        last_result: { skipped_zero_rows: 0, identity_violations: 0, invalid_rows: 0 },
    };
    assert.match(cursorImportView(job, false, false).status, /3 zero-token skipped · 1 row anomaly · 2 unparseable/);
});

test('a fresh CSV preview replaces the previous import status, link and retry action', () => {
    const job = { finished_at: 12, last_result: { inserted_rows: 7 } };
    const preview = { pending: true };
    const next = cursorImportView(job, true, false, preview);
    assert.equal(next.status, '');
    assert.equal(next.clientsLink, false);
    assert.equal(next.previewText, 'Previewing…');
    const afterError = cursorImportView({ ...job, error: 'invalid file' }, true, false, preview);
    assert.equal(afterError.startLabel, 'Import Cursor CSV');
    assert.equal(afterError.status, '');
    const running = cursorImportView({ running: true }, true, false, preview);
    assert.equal(running.previewText, '');
    assert.equal(running.progress.visible, true);
});

test('cursorImportView: clients link appears only on a clean finished state', () => {
    const done = { running: false, error: '', finished_at: 1770000000, last_result: { inserted_rows: 1 } };
    assert.equal(cursorImportView(done, true, false).clientsLink, true);
    assert.equal(cursorImportView({ ...done, error: 'x' }, true, false).clientsLink, false);
    assert.equal(cursorImportView({ ...done, running: true }, true, false).clientsLink, false);
    assert.equal(cursorImportView(null, true, false).clientsLink, false);
});
