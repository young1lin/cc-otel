import test from 'node:test';
import assert from 'node:assert/strict';
import {
    addDays, weekStart, monthEnd, nextMonthKey, weekLabel, longRange,
    buildBuckets, perBucket90, modelOrder, capacity, visibleCount, windowRange, stepWindow,
    layoutWindow, labelEvery, showLabel, axisLabel, silhouette, silhouettePaths, yearMarks, inputOf, totalOf, detailDateLabel,
    resizeWindowEdge,
} from '../js/buckets.js';

test('detail date cells follow the mockup per grain', () => {
    const day = { key: '2026-12-17', lo: '2026-12-17', hi: '2026-12-17' };
    assert.equal(detailDateLabel(day, { shortDays: true }), 'Thu, Dec 17');
    assert.equal(detailDateLabel(day), 'Dec 17');
    const week = { key: '2026-11-09', lo: '2026-11-09', hi: '2026-11-15' };
    assert.equal(detailDateLabel(week), 'Nov 9 – Nov 15');
    const month = { key: '2026-12', lo: '2026-12-01', hi: '2026-12-31' };
    assert.equal(detailDateLabel(month, { today: '2026-12-17' }), 'Dec 2026 (to date)');
    assert.equal(detailDateLabel({ ...month, key: '2026-11', lo: '2026-11-01', hi: '2026-11-30' }, { today: '2026-12-17' }), 'Nov 2026');
});

const row = (date, model, over = {}) => ({
    date, model, cost_usd: 0.5, input_tokens: 100, output_tokens: 20, cache_read_tokens: 30,
    cache_creation_tokens: 5, request_count: 2, ...over,
});

test('weeks start on Monday regardless of the weekday', () => {
    assert.equal(weekStart('2026-12-17'), '2026-12-14'); // Thursday
    assert.equal(weekStart('2026-12-14'), '2026-12-14'); // Monday
    assert.equal(weekStart('2026-12-13'), '2026-12-07'); // Sunday
    assert.equal(addDays('2026-12-31', 1), '2027-01-01');
    assert.equal(monthEnd('2026-02'), '2026-02-28');
    assert.equal(monthEnd('2024-02'), '2024-02-29');
    assert.equal(nextMonthKey('2026-12'), '2027-01');
});

test('week labels use the start date and carry the year around Jan 1', () => {
    assert.equal(weekLabel('2026-12-14', '2026-12-20'), 'Dec 14');
    assert.equal(weekLabel('2025-12-29', '2026-01-04'), 'Dec 29, 2025');
    assert.equal(longRange('2026-12-01', '2026-12-17'), 'Dec 1 – Dec 17, 2026');
    assert.equal(longRange('2026-12-17', '2026-12-17'), 'December 17, 2026');
    assert.equal(longRange('2025-12-01', '2026-01-17'), 'December 1, 2025 – January 17, 2026');
});

test('day buckets are dense and fold rows per model', () => {
    const buckets = buildBuckets('2026-12-15', '2026-12-17', 'day', [
        row('2026-12-15', 'a'), row('2026-12-15', 'b'), row('2026-12-17', 'a', { input_tokens: 7 }),
    ]);
    assert.equal(buckets.length, 3);
    assert.deepEqual(buckets.map((b) => b.key), ['2026-12-15', '2026-12-16', '2026-12-17']);
    assert.equal(buckets[1].items.size, 0, 'empty day keeps its slot');
    assert.equal(inputOf(buckets[0].items.get('a')), 135);
    assert.equal(inputOf(buckets[0].total), 270);
    assert.equal(totalOf(buckets[2].items.get('a')), 62);
    assert.equal(buckets[0].total.req, 4);
    assert.equal(buckets[2].title, 'December 17, 2026');
});

test('week grain folds day rows into Monday-start buckets', () => {
    const dayRows = [
        row('2026-12-13', 'a'), // Sunday -> week of Dec 7
        row('2026-12-14', 'a'), row('2026-12-17', 'a', { cost_usd: 2 }), row('2026-12-17', 'b'),
        row('2026-12-18', 'b', { output_tokens: 50 }),
    ];
    const buckets = buildBuckets('2026-12-13', '2026-12-20', 'week', dayRows);
    assert.deepEqual(buckets.map((b) => b.key), ['2026-12-07', '2026-12-14']);
    assert.equal(buckets[0].hi, '2026-12-13');
    assert.equal(buckets[1].label, 'Dec 14');
    // Weekly totals are the sum of the daily rows.
    const dayBuckets = buildBuckets('2026-12-13', '2026-12-20', 'day', dayRows);
    const sum = (list) => list.reduce((acc, b) => acc + inputOf(b.total), 0);
    assert.equal(sum(buckets), sum(dayBuckets));
    assert.equal(inputOf(buckets[1].items.get('a')), 270);
    assert.equal(buckets[1].items.get('a').cost, 2.5);
    assert.equal(inputOf(buckets[1].items.get('b')), 270);
});

test('month grain folds backend month rows into full-month buckets', () => {
    const buckets = buildBuckets('2026-10-15', '2026-12-03', 'month', [
        row('2026-11', 'a', { input_tokens: 1000 }), row('2026-11', 'b'), row('2026-10', 'a'),
    ]);
    assert.deepEqual(buckets.map((b) => b.key), ['2026-10', '2026-11', '2026-12']);
    assert.equal(buckets[0].lo, '2026-10-01');
    assert.equal(buckets[0].hi, '2026-10-31');
    assert.equal(buckets[1].title, 'November 2026');
    assert.equal(buckets[1].label, 'Nov');
    assert.equal(inputOf(buckets[1].items.get('a')), 1035);
    assert.equal(buckets[2].items.size, 0);
});

test('per-bucket 90th percentile and model order follow the metric', () => {
    const counts = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    const buckets = counts.map((n, i) => ({ items: new Map(Array.from({ length: n }, (_, k) => ['m' + k, {}])) , key: String(i) }));
    assert.equal(perBucket90(buckets), 9);
    const flat = Array.from({ length: 10 }, () => ({ items: new Map([['a', {}], ['a2', {}], ['b', {}]]) }));
    assert.equal(perBucket90(flat), 3);
    assert.equal(perBucket90([]), 0);

    const order = buildBuckets('2026-12-01', '2026-12-03', 'day', [
        row('2026-12-01', 'small', { input_tokens: 1, cache_read_tokens: 0, cache_creation_tokens: 0, output_tokens: 0 }),
        row('2026-12-01', 'big', { input_tokens: 500, cache_read_tokens: 0, cache_creation_tokens: 0, output_tokens: 0 }),
        row('2026-12-02', 'big', { cost_usd: 9 }),
        row('2026-12-02', 'small', { cost_usd: 1 }),
    ]);
    assert.deepEqual(modelOrder(order, 'tokens'), ['big', 'small']);
    assert.deepEqual(modelOrder(order, 'cost'), ['big', 'small']);
    assert.deepEqual(modelOrder(order, 'requests'), ['big', 'small']);
});

test('capacity keeps every bar at least 4px (day) or 5px (week/month)', () => {
    assert.equal(capacity(900, 1, 'day'), 60, 'single model hits the day cap');
    assert.equal(capacity(900, 8, 'day'), 19);
    assert.equal(capacity(900, 8, 'week'), 16);
    assert.equal(capacity(900, 0, 'day'), 60, 'no models is treated as one slot');
    assert.equal(capacity(0, 8, 'day'), 6, 'floor of six buckets');
    // The returned count really fits: bars never drop below the minimum width.
    for (const grain of ['day', 'week']) {
        const p = 8, plotW = 900;
        const n = capacity(plotW, p, grain);
        const colW = plotW / n;
        const inner = n <= 18 ? 0.86 : 0.92;
        const gap = n <= 31 && p < 6 ? 2 : 1;
        assert.ok(Math.floor((colW * inner - (p - 1) * gap) / p) >= (grain === 'day' ? 4 : 5), grain);
    }
});

test('short ranges show every bucket on desktop and window on phones', () => {
    assert.equal(visibleCount(30, 900, 8, 'day', { long: false, vw: 1200 }), 30);
    const phone = visibleCount(30, 300, 8, 'day', { long: false, vw: 390 });
    assert.ok(phone >= 4 && phone <= capacity(300, 8, 'day'));
    assert.equal(visibleCount(30, 300, 1, 'day', { long: false, vw: 390 }), 30, 'one model fits a month on a phone');
    assert.equal(visibleCount(1100, 900, 8, 'day', { long: true, vw: 1200 }), capacity(900, 8, 'day'));
    assert.equal(visibleCount(3, 300, 8, 'day', { long: true, vw: 390 }), 3, 'never more windows than buckets');
});

test('window navigation pages through the history and clamps at both ends', () => {
    const n = 30, cap = 10;
    assert.deepEqual(windowRange(n, cap), { s: 20, e: 29, on: true });
    let w = stepWindow(n, cap, null, -1);
    assert.deepEqual([w.s, w.e], [10, 19]);
    w = stepWindow(n, cap, w, -1);
    assert.deepEqual([w.s, w.e], [0, 9]);
    w = stepWindow(n, cap, w, -1);
    assert.deepEqual([w.s, w.e], [0, 9], 'cannot scroll before the first bucket');
    w = stepWindow(n, cap, w, 1);
    assert.deepEqual([w.s, w.e], [10, 19]);
    w = stepWindow(n, cap, { s: 20, e: 29 }, 1);
    assert.deepEqual([w.s, w.e], [20, 29], 'cannot scroll past the latest bucket');
    assert.deepEqual(windowRange(5, 10), { s: 0, e: 4, on: false });
    assert.deepEqual(windowRange(n, cap, 4), { s: 0, e: 9, on: true }, 'end index is clamped up to a full window');
});

test('slot layout centres compact groups of equal-width bars', () => {
    const buckets = buildBuckets('2026-12-01', '2026-12-03', 'day', [
        row('2026-12-01', 'a'), row('2026-12-01', 'b'), row('2026-12-01', 'c'),
        row('2026-12-02', 'c'), row('2026-12-03', 'b'),
    ]);
    const order = modelOrder(buckets, 'tokens');
    const g = layoutWindow(buckets, { s: 0, e: 2, on: false }, order, 300);
    assert.equal(g.colW, 100);
    assert.equal(g.pmax, 3);
    assert.ok(g.barW >= 4 && g.barW <= 22, 'bar width ' + g.barW);
    assert.equal(g.slots[0].size, 3);
    assert.equal(g.slots[1].size, 1, 'absent models take no slot');
    assert.equal(g.slots[1].has('a'), false);
    // The lone bar in bucket 2 sits in the middle of its column.
    assert.ok(Math.abs(g.slots[1].get('c') + g.barW / 2 - 50) < 0.51);
    // Every bar stays inside its own column.
    g.slots.forEach((map) => map.forEach((x) => assert.ok(x >= 0 && x + g.barW <= 100)));
    // Order inside a bucket follows the global model order.
    assert.deepEqual([...g.slots[0].keys()], order);
});

test('axis labels are anchored to the calendar', () => {
    const buckets = buildBuckets('2026-11-30', '2026-12-27', 'day', []);
    const every = labelEvery(buckets.length, 'day', 300 / buckets.length);
    assert.equal(every, 7);
    const shown = buckets.filter((b) => showLabel(b, 'day', every)).map((b) => b.key);
    assert.deepEqual(shown, ['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21']);
    assert.equal(showLabel(buckets[1], 'day', 1), true);

    const months = buildBuckets('2025-11-01', '2026-02-28', 'month', []);
    assert.deepEqual(months.filter((b) => showLabel(b, 'month', 2)).map((b) => b.key), ['2025-11', '2026-01']);
    assert.equal(axisLabel(months[2], 'month', true), "Jan '26");
    assert.equal(axisLabel(months[2], 'month', false), 'Jan');
    assert.equal(axisLabel(months[0], 'month', true), 'Nov');
});

test('navigator area and line paths', () => {
    const buckets = buildBuckets('2026-12-01', '2026-12-03', 'day', [row('2026-12-02', 'a', { input_tokens: 40 })]);
    assert.deepEqual(silhouettePaths(buckets, 'tokens', 300, 46), {
        area: 'M50.0 42L50.0 42.0L150.0 4.0L250.0 42.0L250.0 42Z',
        line: 'M50.0 42.0L150.0 4.0L250.0 42.0',
    });
    assert.deepEqual(silhouettePaths([], 'tokens', 300, 46), { area: '', line: '' });
});

test('navigator silhouette and year marks', () => {
    const buckets = buildBuckets('2025-12-30', '2026-01-02', 'day', [
        row('2025-12-30', 'a'), row('2026-01-01', 'a', { input_tokens: 300, cache_read_tokens: 0, cache_creation_tokens: 0 }),
    ]);
    assert.deepEqual(silhouette(buckets, 'tokens').map((v) => Math.round(v * 100) / 100), [0.48, 0, 1, 0]);
    assert.deepEqual(yearMarks(buckets), [{ year: '2025', at: 0 }, { year: '2026', at: 0.5 }]);
});

test('pulling a window edge keeps the other edge and a two-bucket floor', () => {
    assert.deepEqual(resizeWindowEdge(30, { s: 20, e: 29 }, 'l', 5), { s: 5, e: 29 });
    assert.deepEqual(resizeWindowEdge(30, { s: 20, e: 29 }, 'r', 12), { s: 20, e: 21 }, 'two buckets always remain');
    assert.deepEqual(resizeWindowEdge(30, { s: 20, e: 29 }, 'l', 40), { s: 28, e: 29 }, 'clamped to the span');
    assert.deepEqual(resizeWindowEdge(30, { s: 20, e: 29 }, 'r', -3), { s: 20, e: 21 });
    assert.deepEqual(resizeWindowEdge(30, { s: 4, e: 9 }, 'l', 4.4), { s: 4, e: 9 }, 'rounds to the nearest boundary');
});
