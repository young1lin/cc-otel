import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');

test('dashboard dialogs have distinct accessible titles and a named way out', () => {
    for (const name of ['status', 'database-import', 'insights', 'ranking', 'pricing', 'cost']) {
        const id = name + '-modal';
        const dialog = html.match(new RegExp('<dialog [^>]*id="' + id + '"[^>]*>[\\s\\S]*?</dialog>'))?.[0];
        assert.ok(dialog, id);
        assert.ok(dialog.includes('aria-labelledby="' + name + '-title"'));
        assert.ok(dialog.includes('id="' + name + '-title"'));
        assert.match(dialog, /<button [^>]*class="modal-close"[^>]*aria-label="Close"/);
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

test('breakdown discards old results and treats rates and zero totals as lists', async t => {
    const originalFetch = globalThis.fetch;
    t.after(() => {
        globalThis.fetch = originalFetch;
        delete globalThis.document;
        delete globalThis.localStorage;
    });
    const elements = new Map();
    function element(id) {
        if (!elements.has(id)) elements.set(id, {
            querySelector: element,
            setAttribute(key, value) { this[key] = value; },
            addEventListener(type, listener) { this[type] = listener; },
        });
        return elements.get(id);
    }
    globalThis.document = { getElementById: element };
    globalThis.localStorage = { getItem: () => 'list' };
    const { initBreakdownModal } = await import('../js/breakdown.js');
    initBreakdownModal();
    const open = (metric, data) => {
        globalThis.fetch = async () => ({ ok: true, json: async () => ({ data: await data }) });
        return element('kpi-' + metric).click({ currentTarget: element('kpi-' + metric) });
    };
    const rows = [
        { model: 'm', input_tokens: 10, cache_read_tokens: 20, cache_creation_tokens: 10 },
        { model: 'm', input_tokens: 60 },
    ];
    await open('input', rows);
    assert.equal(element('cost-list-total').textContent, 'Total 100');
    assert.equal(element('breakdown-view-list')['aria-pressed'], 'true');
    assert.equal(element('.breakdown-view').hidden, false);

    let resolve;
    const pending = open('requests', new Promise(done => { resolve = done; }));
    assert.equal(element('breakdown-table').hidden, true);
    element('cost-close').click();
    await open('cache-hit', rows);
    resolve([{ model: 'old result', request_count: 20 }]);
    await pending;
    assert.equal(element('cost-share').hidden, true);
    assert.equal(element('.breakdown-view').hidden, true);
    assert.equal(element('breakdown-pie').hidden, true);
    assert.match(element('cost-tbody').innerHTML, />20(?:\.0+)?%<\/td>/);
    assert.doesNotMatch(element('cost-tbody').innerHTML, /old result/);

    await open('total-cost', rows);
    assert.equal(element('cost-modal')['data-metric'], 'cost');
    assert.match(element('cost-tbody').innerHTML, /class="cost-val"/);
    assert.equal(element('.breakdown-view').hidden, true);
    assert.equal(element('cost-share').hidden, false);
    await open('output', []);
    assert.equal(element('cost-modal')['data-metric'], 'output');
    assert.equal(element('breakdown-table').hidden, true);
    assert.match(element('breakdown-message').textContent, /No data/);
});
