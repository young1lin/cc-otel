import test from 'node:test';
import assert from 'node:assert/strict';
import { state } from '../js/state.js';
import { buildBarTooltip, makeTokenBarColor, loadChart, drawChart, setChartWindow, stepChartWindow, resizeChartWindow, sizeChartWindow, toggleFocus } from '../js/chart-main.js';

test('Codex chart tooltip renders Cache Create', () => {
    state.source = 'codex';
    const html = buildBarTooltip({
        color: '#666666',
        seriesName: 'gpt-5.1',
        data: {
            raw: {
                date: '2026-07-17',
                model: 'gpt-5.1',
                input_tokens: 100,
                cache_read_tokens: 40,
                cache_creation_tokens: 20,
                output_tokens: 10,
                total_tokens: 110,
                request_count: 1,
                cost_usd: 0.0123,
            },
        },
    }, {
        mutedText: '#777777',
        tooltipText: '#222222',
        axisLine: '#dddddd',
    });
    assert.match(html, /Cache Create/);
    assert.match(html, />20<\/td>/);
    state.source = 'claude';
});

// echarts is a global in the browser; the gradient branch constructs
// echarts.graphic.LinearGradient. Stub it so the pure logic is testable.
function withEchartsStub(fn) {
    const prev = globalThis.echarts;
    globalThis.echarts = {
        graphic: {
            LinearGradient: class {
                constructor(x0, y0, x1, y1, stops) {
                    Object.assign(this, { x0, y0, x1, y1, stops, __gradient: true });
                }
            },
        },
    };
    try { return fn(); } finally { globalThis.echarts = prev; }
}

const tokenRow = {
    raw: {
        model: 'm',
        input_tokens: 100,
        cache_read_tokens: 0,
        cache_creation_tokens: 0,
        output_tokens: 100,
        request_count: 1,
        cost_usd: 1,
    },
};

test('makeTokenBarColor returns a flat color for cost and requests', () => {
    const prevMetric = state.chartMetric;
    try {
        for (const m of ['cost', 'requests']) {
            state.chartMetric = m;
            const color = makeTokenBarColor('m')({ data: tokenRow });
            assert.equal(typeof color, 'string', `${m} must not use a gradient`);
        }
    } finally { state.chartMetric = prevMetric; }
});

test('makeTokenBarColor returns a two-stop gradient for tokens', () => {
    const prevMetric = state.chartMetric;
    state.chartMetric = 'tokens';
    try {
        withEchartsStub(() => {
            const color = makeTokenBarColor('m')({ data: tokenRow });
            assert.ok(color.__gradient, 'tokens must use the gradient');
            // 50% output → the split sits at 0.5, well above minVis.
            assert.equal(color.stops[1].offset, 0.5);
            assert.equal(color.stops[2].offset, 0.5);
        });
    } finally { state.chartMetric = prevMetric; }
});

test('makeTokenBarColor floors a tiny output segment at minVis so it stays visible', () => {
    const prevMetric = state.chartMetric;
    state.chartMetric = 'tokens';
    try {
        withEchartsStub(() => {
            const tiny = { raw: { ...tokenRow.raw, input_tokens: 100000, output_tokens: 1 } };
            const color = makeTokenBarColor('m')({ data: tiny });
            assert.equal(color.stops[1].offset, 0.06);
        });
    } finally { state.chartMetric = prevMetric; }
});

test('makeTokenBarColor falls back to a flat color when the datum carries no raw', () => {
    const prevMetric = state.chartMetric;
    state.chartMetric = 'tokens';
    try {
        assert.equal(typeof makeTokenBarColor('m')({ data: 0 }), 'string');
        assert.equal(typeof makeTokenBarColor('m')({}), 'string');
    } finally { state.chartMetric = prevMetric; }
});


function chartHarness(t, dates, models, width = 900) {
    const saved = { ...state };
    const { document, fetch } = globalThis;
    t.after(() => {
        Object.assign(state, saved);
        Object.assign(globalThis, { document, fetch });
    });
    const el = { style: {}, clientWidth: width, clientHeight: 328 };
    const ids = new Map();
    const any = () => {
        const node = { style: {}, dataset: {}, classList: { toggle() {} }, setAttribute() {}, hidden: false };
        return node;
    };
    globalThis.document = {
        getElementById(id) {
            if (id === 'main-chart') return el;
            if (!ids.has(id)) ids.set(id, any());
            return ids.get(id);
        },
        querySelectorAll: () => [],
    };
    let option;
    state.mainChart = { setOption(value) { option = value; }, resize() {}, getWidth: () => width, getHeight: () => 328 };
    state.currentRange = 'custom';
    state.customFrom = dates[0];
    state.customTo = dates[dates.length - 1];
    state.chartGranularity = '';
    state.chartWin = null;
    state.chartMetric = 'requests';
    state.mainLegendFocus = null;
    globalThis.fetch = async () => ({
        ok: true,
        json: async () => ({ data: dates.flatMap((date, di) => models.map((model) => ({ date, model, request_count: di + 1 }))) }),
    });
    return { option: () => option, ids };
}

const iso = (n) => { const d = new Date(Date.UTC(2026, 0, 1 + n)); return d.toISOString().slice(0, 10); };

test('chart runs oldest to newest with compact slot data aligned to the axis', async t => {
    const dates = Array.from({ length: 20 }, (_, i) => '2026-12-' + String(i + 1).padStart(2, '0'));
    const h = chartHarness(t, dates, ['m']);
    await loadChart();
    const option = h.option();
    assert.deepEqual(option.xAxis.data, dates);
    const points = option.series[0].data;
    assert.deepEqual(points.map(point => point.raw.date), state.chartBuckets.map(b => b.title), 'tooltips title the bucket');
    assert.deepEqual(points[0].value, [0, 1]);
    assert.equal(option.series[0].type, 'custom');
    assert.equal(option.series[0].encode.y, 1);
    assert.equal(option.xAxis.axisLabel.formatter(dates[0], 0), 'Dec 1');
    assert.equal(option.dataZoom, undefined, 'the history navigator replaces the ECharts zoom');
    assert.match(option.tooltip.formatter({ data: points[0], seriesName: 'm' }), /Requests/);
});

test('a long range opens on the newest readable window and the controls page it', async t => {
    const dates = Array.from({ length: 120 }, (_, i) => iso(i));
    const h = chartHarness(t, dates, ['a', 'b', 'c', 'd']);
    await loadChart();
    let option = h.option();
    assert.equal(state.chartLong, true);
    assert.deepEqual(option.xAxis.data, ['2026-01', '2026-02', '2026-03', '2026-04'], 'all four months fit');
    assert.match(h.ids.get('chart-sub').textContent, /^Per month · January 2026 – April 2026$/);

    // Force the day grain: 120 days cannot fit, so the window lands on the newest days.
    state.chartGranularity = 'day';
    await loadChart();
    option = h.option();
    const shown = option.xAxis.data.length;
    assert.ok(shown >= 6 && shown <= 60, 'a readable window: ' + shown);
    assert.equal(option.xAxis.data.at(-1), dates.at(-1), 'the latest window is on the right');
    assert.equal(h.ids.get('win-nav').hidden, false);
    assert.match(h.ids.get('chart-sub').textContent, /^Per day · .+ – .+ · \d+ of 120 days$/);

    const before = h.ids.get('chart-sub').textContent;
    setChartWindow(0);
    option = h.option();
    assert.equal(option.xAxis.data[0], dates[0]);
    assert.equal(option.xAxis.data.at(-1), dates[shown - 1]);
    stepChartWindow(1);
    assert.equal(h.option().xAxis.data.at(-1), dates[Math.min(119, shown * 2 - 1)]);
    stepChartWindow(-1);
    stepChartWindow(-1);
    assert.equal(h.option().xAxis.data[0], dates[0], 'paging past the start clamps');
    assert.notEqual(h.ids.get('chart-sub').textContent, before);

    // An edge pull on the navigator sizes the window by hand; it survives a live
    // refresh, stretches to the whole range and resets on a new load.
    resizeChartWindow(100, 119);
    option = h.option();
    assert.equal(option.xAxis.data.length, 20);
    assert.equal(state.chartCap, 20);
    assert.match(h.ids.get('chart-sub').textContent, /20 of 120 days$/);
    sizeChartWindow(-1);
    assert.equal(h.option().xAxis.data.length, 18, 'a tenth of the window, at least one bucket');
    sizeChartWindow(1);
    assert.equal(state.chartCap, 20);
    await loadChart({ live: true });
    assert.equal(state.chartCap, 20, 'a live refresh keeps the hand-sized window');
    resizeChartWindow(0, 119);
    option = h.option();
    assert.equal(option.xAxis.data.length, 120, 'stretched to the whole range');
    assert.equal(h.ids.get('win-nav').hidden, true);
    await loadChart();
    assert.equal(state.chartCap, null, 'a new range recomputes the capacity');
    assert.ok(h.option().xAxis.data.length < 120);

    // A short range shows every bucket and hides the pager.
    state.customFrom = dates[0];
    state.customTo = dates[9];
    await loadChart();
    assert.equal(h.option().xAxis.data.length, 10);
    assert.equal(h.ids.get('win-nav').hidden, true);
});

test('clicking a bar isolates its model and a vanished model clears the focus', async t => {
    const dates = Array.from({ length: 5 }, (_, i) => '2026-11-' + String(10 + i));
    const h = chartHarness(t, dates, ['first', 'second']);
    await loadChart();
    const option = h.option();
    assert.equal(option.series.length, 2);
    toggleFocus('second');
    drawChart();
    const isolated = h.option();
    assert.equal(state.mainLegendFocus, 'second');
    assert.equal(isolated.series[0].data.every(point => point === null), true, 'first is hidden');
    assert.equal(isolated.series[1].data.length, 5);
    await loadChart({ live: true });
    assert.equal(h.option().series[0].data[0], null, 'live refresh keeps the focus');
    globalThis.fetch = async () => ({
        ok: true,
        json: async () => ({ data: dates.map((date) => ({ date, model: 'first', request_count: 1 })) }),
    });
    await loadChart();
    assert.equal(state.mainLegendFocus, null, 'a model that left the range clears the focus');
    assert.notEqual(h.option().series[0].data[0], null);
});