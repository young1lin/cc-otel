import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutMode, modelName, modelRanking, visibleBuckets } from '../js/overview.js';
import { dailyPage } from '../js/panel-daily.js';
import { loadUsageRows, resetUsageRows } from '../js/api.js';

test('Split is the default, including for invalid or absent layout parameters', () => {
    for (const value of ['split', '', undefined, null, 'unknown']) assert.equal(layoutMode(value), 'split');
    for (const value of ['wide', 'table']) assert.equal(layoutMode(value), value);
});

test('ranking sums the full period, respects reported totals and includes cache in fallback totals', () => {
    const rows = [
        { model: 'a', input_tokens: 1, cache_read_tokens: 2, cache_creation_tokens: 3, output_tokens: 4, cost_usd: 1, request_count: 1 },
        { model: 'b', total_tokens: 5, input_tokens: 100, cost_usd: 3, request_count: 2 },
        { model: 'a', total_tokens: 5, cost_usd: 1, request_count: 1 },
    ];
    assert.deepEqual(modelRanking(rows, 'tokens'), [
        { name: 'a', value: 15, percent: 75 },
        { name: 'b', value: 5, percent: 25 },
    ]);
    assert.deepEqual(modelRanking(rows, 'cost')[0], { name: 'b', value: 3, percent: 60 });
    assert.deepEqual(modelRanking(rows, 'requests').map(r => r.name), ['a', 'b']);
    assert.deepEqual(modelRanking([{ model: 'x' }], 'tokens'), [{ name: 'x', value: 0, percent: 0 }]);
    assert.deepEqual(modelRanking([], 'tokens'), []);
});

test('chart keeps a whole week and reduces the initial window for dense ranges', () => {
    assert.equal(visibleBuckets(300, 7, 30), 7);
    assert.equal(visibleBuckets(300, 30, 1), 7);
    assert.equal(visibleBuckets(900, 30, 1), 14);
    assert.ok(visibleBuckets(900, 30, 28) < visibleBuckets(900, 30, 3));
    assert.equal(visibleBuckets(0, 0, 0), 0);
});

test('model names in the table escape markup', () => {
    assert.match(modelName('<img> & "test"'), /&lt;img&gt; &amp; &quot;test&quot;/);
});

test('daily search runs before paging and clamps out-of-range pages', () => {
    const rows = ['One', 'Two', 'other', 'Two-Large'].map(model => ({ model }));
    const paging = { page: 2, pageSize: 2 };
    assert.deepEqual(dailyPage(rows, '', paging), { page: 2, total: 4, data: rows.slice(2) });
    assert.deepEqual(dailyPage(rows, ' TWO ', paging), { page: 1, total: 2, data: [rows[1], rows[3]] });
    assert.deepEqual(dailyPage(rows, 'none', paging), { page: 1, total: 0, data: [] });
});

test('panels share all daily pages per refresh and granularity, without caching failures', async t => {
    const original = globalThis.fetch;
    t.after(() => { globalThis.fetch = original; resetUsageRows(); });
    const calls = [];
    globalThis.fetch = async url => {
        const query = new URL(url, 'http://localhost').searchParams;
        const page = Number(query.get('page'));
        calls.push([query.get('granularity'), page]);
        if (calls.length === 1) throw new Error('offline');
        return { ok: true, json: async () => ({ total: 2, data: [{ page }] }) };
    };
    const read = granularity => loadUsageRows('2026-01-01', '2026-03-01', granularity);
    await assert.rejects(read(), /offline/);
    const [chart, table] = await Promise.all([read(), read('day')]);
    assert.equal(chart, table);
    assert.deepEqual(chart, [{ page: 1 }, { page: 2 }]);
    await read('month');
    assert.deepEqual(calls, [['day', 1], ['day', 1], ['day', 2], ['month', 1], ['month', 2]]);
    resetUsageRows();
    assert.notEqual(await read(), table);
    assert.equal(calls.length, 7);
});
