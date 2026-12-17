import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('dashboard dialogs have distinct accessible titles and a named way out', () => {
    for (const name of ['status', 'database-import', 'pricing']) {
        const id = name + '-modal';
        const dialog = html.match(new RegExp('<dialog [^>]*id="' + id + '"[^>]*>[\\s\\S]*?</dialog>'))?.[0];
        assert.ok(dialog, id);
        assert.ok(dialog.includes('aria-labelledby="' + name + '-title"'));
        assert.ok(dialog.includes('id="' + name + '-title"'));
        assert.match(dialog, /<button [^>]*class="modal-close"[^>]*aria-label="Close[^"]*"/);
    }
    assert.match(html, /<button [^>]*value="cancel" autofocus>Cancel/);
});

test('Cursor CSV export opens Usage outside the import dialog', () => {
    const pane = html.split('id="dbi-pane-cursor"')[1].split('</dialog>')[0];
    const link = pane.match(/<a href="https:\/\/cursor\.com\/dashboard\/usage"[^>]*>/)?.[0];
    assert.match(link, /target="_blank"/);
    assert.match(link, /rel="noopener noreferrer"/);
    assert.doesNotMatch(pane, /Settings → Usage/);
});

test('every copy button references a real endpoint and starts disabled', () => {
    for (const key of ['otel', 'http', 'web']) {
        const id = 'st-' + key + '-endpoint';
        assert.ok(html.includes('id="' + id + '"'));
        const button = html.match(new RegExp('<button [^>]*data-copy-from="' + id + '"[^>]*>'))?.[0];
        assert.match(button, /aria-label="Copy .+ endpoint" disabled/);
    }
});

test('the retired insights, ranking and cost dialogs are gone', () => {
    for (const id of ['insights-modal', 'ranking-modal', 'cost-modal']) {
        assert.ok(!html.includes('id="' + id + '"'), id + ' must be removed');
    }
});
