import test from 'node:test';
import assert from 'node:assert/strict';
import { kpiModel, delta, kpiContext, summaryLine, compositionShares } from '../js/kpi-tabs.js';
import { fmtNum } from '../js/utils.js';

test('composition shares keep every segment visible and sum to 100', () => {
    const shares = compositionShares({ input: 1_000_000_000, output: 2_000_000, read: 990_000_000, unc: 8_000_000, create: 2_000_000 });
    assert.equal(shares.length, 4);
    assert.ok(shares.every((s) => s >= 1.4), 'no segment below the minimum');
    assert.ok(Math.abs(shares.reduce((a, b) => a + b, 0) - 100) < 0.05, 'shares renormalize to 100');
    const even = compositionShares({ input: 10, output: 10, read: 5, unc: 3, create: 2 });
    assert.deepEqual(even, [25, 15, 10, 50]);
    assert.deepEqual(compositionShares({ input: 0, output: 0, read: 0, unc: 0, create: 0 }), [25, 25, 25, 25]);
});

const dash = {
    total_cost_usd: 5471.65,
    total_input_tokens: 15_100_000_000,   // folded: includes cache read and creation
    total_cache_read_tokens: 14_500_000_000,
    total_cache_creation_tokens: 200_000_000,
    total_output_tokens: 400_000_000,
    request_count: 140_184,
};

test('the Tokens tab counts Input + Output and reports cache hit against the input side', () => {
    const model = kpiModel(dash);
    assert.equal(model.tokens.value, 15_500_000_000);
    assert.equal(model.tokens.input, 15_100_000_000);
    assert.equal(model.tokens.unc, 400_000_000);
    assert.equal(model.tokens.hit, 14_500_000_000 / 15_100_000_000);
    assert.equal(model.cost.value, 5471.65);
    assert.equal(model.requests.value, 140_184);
});

test('deltas are signed percentages with one decimal and need a positive baseline', () => {
    assert.deepEqual(delta(103.4, 100), { text: '↑ 3.4%', dir: 'up' });
    assert.deepEqual(delta(99, 100), { text: '↓ 1.0%', dir: 'dn' });
    assert.deepEqual(delta(100, 100), { text: '0.0%', dir: 'flat' });
    assert.equal(delta(5, 0), null);
    assert.equal(delta(5, null), null);
});

test('context lines show the daily rate and a per-request figure only for multi-day ranges', () => {
    const model = kpiModel(dash);
    assert.equal(kpiContext('cost', model, 30), '$182.39/day · $0.039/request');
    assert.equal(kpiContext('cost', model, 1), '$0.039/request');
    assert.equal(kpiContext('requests', model, 30), '4,673 / day · ' + fmtNum(15_500_000_000 / 140184) + ' tokens / request');
    assert.equal(summaryLine(model), '$5,471.65 · ' + fmtNum(15_500_000_000) + ' tokens · 140,184 requests');
});
