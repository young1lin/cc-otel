import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildCalendarGrid,
    buildCalendarStrip,
    calendarLayoutMode,
    calendarIntensityLevel,
    activityLayoutMode,
    activitySummary,
    calendarMetricValue,
    calendarMonthLabels,
    calendarRangeRows,
    calendarCellTitle,
    formatCalendarHeadline,
} from '../js/usage-calendar.js';

test('calendarMetricValue reads tokens, cost, and request fields safely', () => {
    const row = {
        total_tokens: 1234,
        input_tokens: 100,
        output_tokens: 20,
        cache_read_tokens: 30,
        cache_creation_tokens: 4,
        cost_usd: 1.25,
        request_count: 9,
    };
    assert.equal(calendarMetricValue(row, 'tokens'), 1234);
    assert.equal(calendarMetricValue(row, 'cost'), 1.25);
    assert.equal(calendarMetricValue(row, 'requests'), 9);
    assert.equal(calendarMetricValue({}, 'tokens'), 0);
});

test('calendarIntensityLevel is zero-safe, monotonic, and caps at 5', () => {
    const values = [0, 10, 100, 1000, 10000];
    assert.equal(calendarIntensityLevel(0, values), 0);
    assert.equal(calendarIntensityLevel(10000, values), 5);
    assert.ok(calendarIntensityLevel(10, values) >= 1);
    assert.ok(calendarIntensityLevel(100, values) >= calendarIntensityLevel(10, values));
    assert.ok(calendarIntensityLevel(1000, values) >= calendarIntensityLevel(100, values));
    assert.equal(calendarIntensityLevel(50000, values), 5);
});

test('buildCalendarGrid aligns dates by weekday and inserts leading padding', () => {
    const grid = buildCalendarGrid(
        [{ date: '2026-05-04', total_tokens: 10 }],
        '2026-05-04',
        '2026-05-10',
    );

    assert.equal(grid.weekCount, 2);
    assert.equal(grid.cells[0].date, '2026-05-03');
    assert.equal(grid.cells[0].isPadding, true);

    const monday = grid.cells.find(c => c.date === '2026-05-04');
    assert.equal(monday.row, 1);
    assert.equal(monday.col, 0);
    assert.equal(monday.isPadding, false);
    assert.equal(monday.data.total_tokens, 10);

    const sunday = grid.cells.find(c => c.date === '2026-05-10');
    assert.equal(sunday.row, 0);
    assert.equal(sunday.col, 1);
});

test('buildCalendarStrip lays the same window out as one row', () => {
    const strip = buildCalendarStrip([{ date: '2026-12-17', total_tokens: 3 }], '2026-12-16', '2026-12-17');
    assert.deepEqual(strip.map(c => [c.date, c.row, c.col, Boolean(c.data)]), [
        ['2026-12-16', 0, 0, false],
        ['2026-12-17', 0, 1, true],
    ]);
});

test('calendarLayoutMode separates strip, short, medium, and long fixed windows', () => {
    assert.equal(calendarLayoutMode(2, 7), 'strip');
    assert.equal(calendarLayoutMode(2, 10), 'strip');
    assert.equal(calendarLayoutMode(5, 30), 'short');
    assert.equal(calendarLayoutMode(8, 60), 'short');
    assert.equal(calendarLayoutMode(9, 70), 'medium');
    assert.equal(calendarLayoutMode(18, 120), 'medium');
    assert.equal(calendarLayoutMode(19, 365), 'long');
    // Fixed windows keep their ladder when the range key is passed.
    assert.equal(calendarLayoutMode(2, 8, 'week'), 'strip');
    assert.equal(calendarLayoutMode(9, 70, 'month'), 'medium');
});

test('All time always uses the compact left-aligned layout regardless of history span', () => {
    assert.equal(calendarLayoutMode(11, 69, 'all'), 'long');
    assert.equal(calendarLayoutMode(2, 7, 'all'), 'long');
    assert.equal(calendarLayoutMode(5, 30, 'all'), 'long');
    assert.equal(calendarLayoutMode(9, 70, 'all'), 'long');
    assert.equal(calendarLayoutMode(18, 120, 'all'), 'long');
    assert.equal(calendarLayoutMode(20, 365, 'all'), 'long');
});

test('calendarMonthLabels marks the first visible month and month changes', () => {
    const grid = buildCalendarGrid([], '2026-04-12', '2026-05-11');
    const labels = calendarMonthLabels(grid.cells);

    assert.deepEqual(labels, [
        { col: 0, label: 'Apr' },
        { col: 2, label: 'May' },
    ]);
});

test('calendarMonthLabels drops labels that would overlap in compact grids', () => {
    const monthEnd = buildCalendarGrid([], '2026-08-28', '2026-09-30');
    assert.deepEqual(calendarMonthLabels(monthEnd.cells), [
        { col: 0, label: 'Aug' },
    ]);
    assert.deepEqual(calendarMonthLabels(monthEnd.cells, 1), [
        { col: 0, label: 'Aug' },
        { col: 1, label: 'Sep' },
    ]);

    const prodShape = buildCalendarGrid([], '2026-08-28', '2026-11-04');
    assert.deepEqual(calendarMonthLabels(prodShape.cells), [
        { col: 0, label: 'Aug' },
        { col: 5, label: 'Oct' },
        { col: 10, label: 'Nov' },
    ]);
});

test('formatCalendarHeadline labels the calendar value as an average', () => {
    assert.equal(
        formatCalendarHeadline('tokens', 16055432, 8, '2026-04-12', '2026-05-11'),
        'Usage Calendar · avg/day 16.1M tokens · active days 8 · 2026-04-12 → 2026-05-11',
    );
});

test('calendarRangeRows keeps and sorts the rows inside the window', () => {
    const rows = [{ date: '2026-12-17' }, { date: '2026-12-15' }, { date: '2026-12-01' }, { date: '2026-12-20' }];
    assert.deepEqual(calendarRangeRows(rows, '2026-12-14', '2026-12-17').map(r => r.date), ['2026-12-15', '2026-12-17']);
    assert.deepEqual(calendarRangeRows(null, '2026-12-14', '2026-12-17'), []);
});

test('calendarCellTitle lists every metric plus the top model, empty days included', () => {
    const title = calendarCellTitle(
        { total_tokens: 1500000, cost_usd: 2.5, request_count: 12, top_model: 'glm-5.3' },
        '2026-12-17',
    );
    assert.equal(title, '2026-12-17' + String.fromCharCode(10) + 'Tokens 1.5M' + String.fromCharCode(10) + 'Cost $2.5000' + String.fromCharCode(10) + 'Requests 12' + String.fromCharCode(10) + 'Top glm-5.3');
    assert.ok(calendarCellTitle(null, '2026-12-17').endsWith('Top —'));
});

test('intensity bands follow rank like GitHub, not magnitude', () => {
    const values = [10, 20, 30, 40, 50];
    assert.deepEqual(values.map(v => calendarIntensityLevel(v, values)), [1, 2, 3, 4, 5], 'five active days spread over the five bands');
    assert.equal(calendarIntensityLevel(1000, values), 5, 'above the busiest day is still the top band');
    assert.deepEqual([10, 10, 20, 30].map(v => calendarIntensityLevel(v, [10, 10, 20, 30])), [3, 3, 4, 5], 'equal days share a band');
    assert.equal(calendarIntensityLevel(5, [50, 5000, 500000]), 1, 'a heavy tail does not wash the light days out');
});

test('the Activity card lays out ten days or fewer as a strip', () => {
    assert.equal(activityLayoutMode(1), 'strip');
    assert.equal(activityLayoutMode(10), 'strip');
    assert.equal(activityLayoutMode(11), 'grid');
    assert.equal(activityLayoutMode(0), 'grid');
    assert.equal(activityLayoutMode(NaN), 'grid');
});

test('activity summary totals the days in range per metric', () => {
    const rows = [
        { date: '2026-12-01', total_tokens: 300, cost_usd: 1, request_count: 2 },
        { date: '2026-12-02', total_tokens: 0 },
        { date: '2026-12-03', total_tokens: 900, cost_usd: 5, request_count: 1 },
    ];
    assert.deepEqual(activitySummary('tokens', rows, 5), { activeDays: 2, spanDays: 5, avg: 600, busiest: { date: '2026-12-03', value: 900 } });
    assert.equal(activitySummary('cost', rows, 5).busiest.value, 5);
    assert.equal(activitySummary('requests', rows, 5).avg, 1.5);
    assert.deepEqual(activitySummary('tokens', [], 3), { activeDays: 0, spanDays: 3, avg: 0, busiest: { date: '', value: 0 } });
});
