import test from 'node:test';
import assert from 'node:assert/strict';
import { state } from '../js/state.js';
import { buildBarTooltip, makeTokenBarColor, loadChart } from '../js/chart-main.js';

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

test('overview runs oldest to newest with values aligned and the latest window on the right', async t => {
    const saved = { ...state };
    const { document, fetch } = globalThis;
    t.after(() => {
        Object.assign(state, saved);
        Object.assign(globalThis, { document, fetch });
    });
    const el = { style: {}, clientWidth: 900 };
    globalThis.document = { getElementById: () => el };
    let dates = Array.from({ length: 20 }, (_, i) => '2026-12-' + String(20 - i).padStart(2, '0'));
    globalThis.fetch = async () => ({
        ok: true,
        json: async () => ({ data: dates.map((date, i) => ({ date, model: 'm', request_count: i + 1 })) }),
    });
    let option;
    state.chartMetric = 'requests';
    state.mainChart = {
        setOption(value) { option = value; },
        getOption() { return option; },
        resize() {}, off() {}, on() {},
    };
    await loadChart();
    assert.deepEqual(option.xAxis.data, [...dates].reverse());
    assert.deepEqual(option.series[0].data.map(point => point.raw.date), option.xAxis.data);
    assert.equal(option.series[0].data.at(-1).value, 1);
    assert.equal(option.xAxis.axisLabel.formatter('2026-12-09'), '12-09');
    for (const window of option.dataZoom) {
        assert.equal(window.end, 100);
        assert.equal(Math.round(window.start * 19 / 100), 6); // last 14 days
    }
    el.clientWidth = 390;
    await loadChart({ resize: true });
    assert.equal(option.dataZoom[0].end, 100);
    assert.equal(Math.round(option.dataZoom[0].start * 19 / 100), 13); // last week
    option.dataZoom[0].end = 65;
    await loadChart({ resize: true });
    assert.equal(option.dataZoom[0].end, 65);

    dates = ['2027-01', '2026-11', '2026-12'];
    state.chartGranularity = 'month';
    await loadChart();
    assert.deepEqual(option.xAxis.data, ['2026-11', '2026-12', '2027-01']);
    assert.equal(option.xAxis.axisLabel.formatter('2027-01'), '2027-01');
    assert.deepEqual(option.dataZoom, []);
});

test('main chart isolates one model, preserves live zoom and resets stale selections', async (t) => {
    const saved = { ...state };
    const { document, fetch, requestAnimationFrame } = globalThis;
    t.after(() => {
        Object.assign(state, saved);
        Object.assign(globalThis, { document, fetch, requestAnimationFrame });
    });
    const chartEl = { style: {}, clientWidth: 900 };
    const reset = { style: {} };
    globalThis.document = { getElementById: id => id === 'main-legend-all-btn' ? reset : chartEl };
    globalThis.requestAnimationFrame = fn => fn();
    let models = ['first', 'second'];
    globalThis.fetch = async () => ({
        ok: true,
        json: async () => ({ data: models.flatMap(model => Array.from({ length: 16 }, (_, i) => ({
            date: '2026-11-' + String(i + 1).padStart(2, '0'), model, request_count: 1,
        }))) }),
    });
    let option;
    state.mainLegendFocus = null;
    state.mainChart = {
        setOption(value) { option = value; },
        getOption() { return { dataZoom: [{ start: 8, end: 90 }] }; },
        resize() {},
        off(event) { delete this[event]; },
        on(event, fn) { this[event] = fn; },
    };
    await loadChart();
    const click = name => state.mainChart.legendselectchanged({ name });
    click('second');
    assert.deepEqual(option.legend.selected, { first: false, second: true });
    await loadChart({ live: true });
    assert.deepEqual(option.legend.selected, { first: false, second: true });
    assert.equal(option.animation, false);
    assert.equal(option.dataZoom[0].start, 8);
    assert.equal(option.dataZoom[0].end, 90);
    click('second');
    assert.deepEqual(option.legend.selected, { first: true, second: true });
    click('first');
    reset.onclick();
    assert.deepEqual(option.legend.selected, { first: true, second: true });
    click('second');
    models = ['first'];
    await loadChart();
    assert.deepEqual(option.legend.selected, { first: true });
    assert.equal(reset.style.display, 'none');
});
