import test from 'node:test';
import assert from 'node:assert/strict';
import { modelName, modelTotals } from '../js/overview.js';
import { buildBuckets } from '../js/buckets.js';
import { dailyPage, detailRows } from '../js/panel-daily.js';
import { loadUsageRows, resetUsageRows } from '../js/api.js';

const rows = [
    { date: '2026-11-02', model: 'a', input_tokens: 1, cache_read_tokens: 2, cache_creation_tokens: 3, output_tokens: 4, cost_usd: 1, request_count: 1 },
    { date: '2026-11-03', model: 'b', total_tokens: 105, input_tokens: 100, output_tokens: 5, cost_usd: 3, request_count: 2 },
    { date: '2026-11-09', model: 'a', total_tokens: 5, input_tokens: 5, cost_usd: 1, request_count: 1 },
];

test('ranking sums the chart buckets per metric with shares and the last active date', () => {
    const buckets = buildBuckets('2026-11-01', '2026-11-14', 'day', rows);
    const tokens = modelTotals(buckets, 'tokens');
    assert.deepEqual(tokens.map(r => r.name), ['b', 'a']);
    assert.deepEqual(tokens.map(r => r.value), [105, 15]);
    assert.deepEqual(tokens.map(r => Math.round(r.percent)), [88, 13]);
    assert.equal(tokens[1].lastActive, '2026-11-09');
    assert.equal(modelTotals(buckets, 'cost')[0].name, 'b');
    assert.deepEqual(modelTotals(buckets, 'requests').map(r => r.name), ['a', 'b']);
    assert.deepEqual(modelTotals([], 'tokens'), []);
});

test('detail rows follow the chart buckets, newest first, with readable week titles', () => {
    const buckets = buildBuckets('2026-11-01', '2026-11-14', 'week', rows);
    const detail = detailRows(buckets);
    assert.equal(detail.length, 3);
    assert.deepEqual(detail.map(r => r.model), ['a', 'a', 'b']);
    assert.equal(detail[0].date, '2026-11-09', 'the newest week comes first');
    assert.match(detail[0].title, /Nov/);
    assert.deepEqual([detail[1].input_tokens, detail[1].cache_read_tokens, detail[1].cache_creation_tokens, detail[1].output_tokens], [1, 2, 3, 4]);
    assert.equal(detail[2].input_tokens, 100);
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
