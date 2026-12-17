// Main chart: one ECharts custom series per model. Every bucket lays its
// present models out as compact fixed-width slots (D1), the visible window is
// capped by the readable capacity and the history navigator moves it.
import { state } from './state.js';
import { fmtNum, fmtMoney, escapeHtml, rangeToFromTo, fmtHourRange } from './utils.js';
import { chartColors, getModelColor, mixHex } from './theme.js';
import { loadUsageRows, resetUsageRows } from './api.js';
import { tokenParts } from './token-math.js';
import { beginLatestRequest } from './latest-request.js';
import {
    buildBuckets, modelOrder, perBucket90, visibleCount, windowRange, stepWindow, layoutWindow,
    labelEvery, showLabel, axisLabel, longRange, monthTitle, metricOf,
} from './buckets.js';
import { effectiveGrain, rangeDayCount, LONG_RANGE_DAYS, earliestDate } from './filters.js';
import { renderRanking, syncModelFocus, toggleModelFocus } from './overview.js';
import { renderHistoryNav } from './history-nav.js';

const GRID = { left: 48, right: 12, top: 16, bottom: 28 };
const GRAIN_WORD = { day: 'Per day', week: 'Per week', month: 'Per month' };
const GRAIN_UNIT = { day: ['day', 'days'], week: ['week', 'weeks'], month: ['month', 'months'] };
const METRIC_LABEL = { tokens: 'Tokens', cost: 'Cost', requests: 'Requests' };

let lastWin = { s: 0, e: 0, on: false };
let lastCap = 0;

/** Toggle a model focus from outside the chart (tests, ranking rows). */
export function toggleFocus(model) {
    toggleModelFocus(model);
}

/** Row shape the shared tooltip and tokenParts expect, rebuilt from a bucket aggregate. */
function rawOf(bucket, model, agg) {
    return {
        date: bucket.title,
        model,
        input_tokens: agg.unc,
        cache_read_tokens: agg.read,
        cache_creation_tokens: agg.create,
        output_tokens: agg.out,
        cost_usd: agg.cost,
        request_count: agg.req,
    };
}

/**
 * Shared bar-chart tooltip formatter for daily and hourly charts.
 * Accepts the echarts params object and a color-theme object (from chartColors()).
 */
export function buildBarTooltip(params, c) {
    // item+axisPointer can pass a single param or an array of series at the tick; normalize.
    const list = Array.isArray(params) ? params : [params];
    const p = list.find((x) => x && x.data && typeof x.data === 'object' && x.data !== null && x.data.raw)
        || list.find((x) => x && x.data && typeof x.data === 'object' && x.data !== null)
        || list[0];
    if (!p) return '';

    const datum = p.data;
    const raw = datum && typeof datum === 'object' && 'raw' in datum ? datum.raw : null;
    if (!raw) return '';

    const parts = tokenParts(raw);
    const sub = 'padding:2px 0 2px 16px;font-size:11px';
    const cacheCreateRow =
        '<tr><td style="color:' + c.mutedText + ';' + sub +
        '">Cache Create</td><td style="text-align:right;padding:2px 0">' +
        fmtNum(parts.cacheCreate) + '</td></tr>';
    const dayLabel = raw.date != null
        ? escapeHtml(String(raw.date))
        : (p.name != null ? escapeHtml(String(p.name)) : '');
    const header = raw.hour != null
        ? fmtHourRange(Number(raw.hour))
        : dayLabel;
    const modelColor = typeof p.color === 'string' ? p.color : getModelColor(raw.model || p.seriesName || 'Unknown');
    const modelName = (raw.model != null && String(raw.model).trim() !== '')
        ? String(raw.model)
        : (p.seriesName != null && String(p.seriesName).trim() !== '')
            ? String(p.seriesName)
            : 'Unknown';
    const swatch = typeof modelColor === 'string'
        ? '<span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:' + modelColor + ';margin-right:6px;vertical-align:middle"></span>'
        : '';
    return '<div style="margin-bottom:6px;font-weight:600;color:' + c.tooltipText + '">' + header + '</div>' +
        '<div style="color:' + c.tooltipText + ';font-weight:600;margin-bottom:8px">' + swatch + '<span style="color:' + modelColor + '">' + escapeHtml(modelName) + '</span></div>' +
        '<table style="width:100%;font-size:12px;border-collapse:collapse">' +
        '<tr><td style="color:' + c.mutedText + ';padding:2px 0">Total</td><td style="text-align:right;padding:2px 0;font-weight:600">' + fmtNum(parts.total) + '</td></tr>' +
        '<tr><td colspan="2" style="height:4px"></td></tr>' +
        '<tr><td style="color:' + c.tooltipText + ';padding:2px 0;font-weight:600">Input</td><td style="text-align:right;padding:2px 0;font-weight:600">' + fmtNum(parts.inputSide) + '</td></tr>' +
        '<tr><td style="color:' + c.mutedText + ';' + sub + '">Uncached</td><td style="text-align:right;padding:2px 0">' + fmtNum(parts.uncachedInput) + '</td></tr>' +
        '<tr><td style="color:' + c.mutedText + ';' + sub + '">Cache Read</td><td style="text-align:right;padding:2px 0;color:' + c.green + '">' + fmtNum(parts.cacheRead) + '</td></tr>' +
        cacheCreateRow +
        '<tr><td colspan="2" style="height:4px"></td></tr>' +
        '<tr><td style="color:' + c.mutedText + ';padding:2px 0">Output</td><td style="text-align:right;padding:2px 0">' + fmtNum(parts.output) + '</td></tr>' +
        '<tr><td style="color:' + c.mutedText + ';padding:2px 0">Requests</td><td style="text-align:right;padding:2px 0">' + Number(raw.request_count || 0).toLocaleString('en-US') + '</td></tr>' +
        '<tr style="border-top:1px solid ' + c.axisLine + '"><td style="color:' + c.mutedText + ';padding:6px 0 0;font-weight:500">Cost</td><td style="font-weight:600;color:' + c.cost + ';text-align:right;padding:6px 0 0">' + fmtMoney(raw.cost_usd) + '</td></tr>' +
        '</table>';
}

/**
 * One bar: the bottom is the whole input side (deep model colour), the top is
 * output (light). Output keeps at least minVis of the height so it stays visible.
 */
export function tokenBarFill(base, raw) {
    const parts = tokenParts(raw);
    if (!(parts.total > 0) || !(parts.output > 0)) return base;
    const light = mixHex(base, '#ffffff', state.isDark ? 0.28 : 0.35);
    if (!(parts.inputSide > 0)) return light;
    const exactRatio = parts.output / parts.total;
    const minVis = 0.06;
    const outputRatio = exactRatio < minVis ? minVis : exactRatio;
    return new echarts.graphic.LinearGradient(0, 0, 0, 1, [
        { offset: 0, color: light },
        { offset: outputRatio, color: light },
        { offset: outputRatio, color: base },
        { offset: 1, color: base },
    ]);
}

/**
 * Shared itemStyle.color callback for token bars, used by the hourly charts.
 * Cost and Requests are single quantities, so they render flat; only Tokens
 * carries the input/output split worth encoding.
 */
export function makeTokenBarColor(model) {
    return function tokenBarColor(params) {
        const base = getModelColor(model);
        if (state.chartMetric === 'cost' || state.chartMetric === 'requests') return base;
        const raw = params?.data?.raw;
        if (!raw) return base;
        return tokenBarFill(base, raw);
    };
}

/** Compact axis ticks: 1.8B, 900M, 12.5K, 250. */
function fmtAxis(v) {
    const a = Math.abs(v);
    const trim = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(1).replace(/\.0$/, ''));
    if (a >= 1e9) return trim(+(v / 1e9).toFixed(1)) + 'B';
    if (a >= 1e6) return trim(+(v / 1e6).toFixed(1)) + 'M';
    if (a >= 1e3) return trim(+(v / 1e3).toFixed(1)) + 'K';
    return String(v);
}

function plotWidthOf(el) {
    return Math.max(0, el.clientWidth - GRID.left - GRID.right);
}

function windowLabel(visible, grain) {
    const first = visible[0];
    const last = visible[visible.length - 1];
    return grain === 'month' ? monthTitle(first.key) + ' – ' + monthTitle(last.key) : longRange(first.lo, last.hi);
}

function renderSlot(model, visible, metric, layout) {
    return (params, api) => {
        const i = params.dataIndex;
        const x0 = layout.slots[i]?.get(model);
        if (x0 == null) return null;
        const value = api.value(1);
        if (!(value > 0)) return null;
        const base = api.coord([i, 0]);
        const yTop = api.coord([i, value])[1];
        const agg = visible[i].items.get(model);
        const color = getModelColor(model);
        return {
            type: 'rect',
            shape: { x: base[0] - layout.colW / 2 + x0, y: yTop, width: layout.barW, height: Math.max(1, base[1] - yTop) },
            style: { fill: metric === 'tokens' ? tokenBarFill(color, rawOf(visible[i], model, agg)) : color },
            emphasis: { style: { opacity: 0.8 } },
            onclick: () => toggleModelFocus(model),
        };
    };
}

/** Paint the chart from state.chartBuckets. Pure redraw: no requests. */
export function drawChart() {
    const chartEl = document.getElementById('main-chart');
    if (!chartEl) return;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
    // Nothing loaded yet (theme toggle before the first round): keep the canvas blank.
    if (!state.chartBuckets?.length) {
        if (state.mainChart) state.mainChart.clear();
        document.getElementById('chart-empty').hidden = false;
        return;
    }
    const grain = effectiveGrain();
    const metric = state.chartMetric;
    const buckets = state.chartBuckets;
    const c = chartColors();
    const plotW = plotWidthOf(chartEl);
    const order = modelOrder(buckets, metric);
    state.chartOrder = order;
    if (state.mainLegendFocus && !order.includes(state.mainLegendFocus)) state.mainLegendFocus = null;
    const focus = state.mainLegendFocus;

    let cap = visibleCount(buckets.length, plotW, perBucket90(buckets), grain, { long: state.chartLong, vw });
    // A window the user sized by hand (an edge pull or + / -) wins over the computed capacity.
    if (state.chartLong && state.chartCap) cap = Math.max(2, Math.min(state.chartCap, buckets.length));
    const win = windowRange(buckets.length, cap, state.chartWin);
    if (!win.on) state.chartWin = null;
    lastWin = win;
    lastCap = cap;
    const visible = buckets.slice(win.s, win.e + 1);
    const layout = layoutWindow(buckets, win, order, plotW);
    const every = labelEvery(layout.n, grain, layout.colW);
    const multiYear = grain === 'month' && buckets.length > 1 && buckets[0].lo.slice(0, 4) !== buckets[buckets.length - 1].hi.slice(0, 4);

    document.getElementById('chart-title').textContent = METRIC_LABEL[metric] + ' by model';
    const [one, many] = GRAIN_UNIT[grain];
    document.getElementById('chart-sub').textContent = GRAIN_WORD[grain] + ' · ' + windowLabel(visible, grain)
        + (win.on ? ' · ' + layout.n + ' of ' + buckets.length + ' ' + (buckets.length === 1 ? one : many) : '');
    document.getElementById('chart-empty').hidden = buckets.some((b) => b.items.size > 0);
    document.getElementById('win-nav').hidden = !win.on;

    const series = order.map((model) => ({
        type: 'custom',
        name: model,
        clip: true,
        animation: false,
        encode: { x: 0, y: 1 },
        renderItem: renderSlot(model, visible, metric, layout),
        data: visible.map((b, i) => {
            const agg = b.items.get(model);
            if (!agg || (focus && model !== focus)) return null;
            return { value: [i, metricOf(agg, metric)], raw: rawOf(b, model, agg) };
        }),
    }));

    const option = {
        animation: false,
        backgroundColor: c.bg,
        tooltip: {
            trigger: 'item',
            confine: false,
            appendToBody: true,
            backgroundColor: c.tooltipBg,
            borderColor: c.tooltipBorder,
            borderWidth: 1,
            borderRadius: 10,
            padding: [12, 14],
            textStyle: { color: c.tooltipText, fontSize: 12 },
            extraCssText: 'box-shadow: ' + c.shadow + ';',
            formatter(params) {
                return buildBarTooltip(params, c);
            },
        },
        grid: { ...GRID },
        xAxis: {
            type: 'category',
            data: visible.map((b) => b.key),
            boundaryGap: true,
            axisLabel: {
                color: c.axisLabel,
                fontSize: 11,
                interval: 0,
                align: 'center',
                formatter: (_value, index) => (showLabel(visible[index], grain, every) ? axisLabel(visible[index], grain, multiYear) : ''),
            },
            axisTick: { show: false },
            axisLine: { lineStyle: { color: c.axisLine } },
            splitLine: { show: false },
        },
        yAxis: {
            type: 'value',
            splitNumber: 4,
            minInterval: metric === 'requests' ? 1 : undefined,
            axisLabel: { color: c.axisLabel, fontSize: 11, formatter: (v) => (metric === 'cost' ? '$' : '') + fmtAxis(v) },
            axisLine: { show: false },
            axisTick: { show: false },
            splitLine: { lineStyle: { color: c.splitLine } },
        },
        series,
    };

    if (!state.mainChart) {
        if (typeof echarts === 'undefined') return;
        state.mainChart = echarts.init(chartEl, null, { renderer: 'canvas' });
        // One bar per model: clicking a bar isolates that model in place.
        state.mainChart.on('click', (p) => { if (p.seriesType === 'custom' && p.seriesName) toggleModelFocus(p.seriesName); });
        new ResizeObserver(() => {
            if (chartEl.clientWidth && (state.mainChart.getWidth() !== chartEl.clientWidth ||
                state.mainChart.getHeight() !== chartEl.clientHeight)) {
                state.mainChart.resize();
                drawChart();
            }
        }).observe(chartEl);
    }
    state.mainChart.resize();
    state.mainChart.setOption(option, true);
    renderHistoryNav({ buckets, win, metric, grain, long: state.chartLong, series: grain === 'day' ? state.chartWeekBuckets : null });
    renderRanking(buckets, metric, { long: state.chartLong });
    syncModelFocus();
}

export function setChartWindow(endIdx) {
    state.chartWin = endIdx;
    drawChart();
}

/** Resize the window to [s, e] (inclusive bucket indices) after an edge pull on the navigator. */
export function resizeChartWindow(s, e) {
    const n = state.chartBuckets.length;
    if (!n) return;
    const cap = Math.max(2, Math.min(e - s + 1, n));
    state.chartCap = cap;
    state.chartWin = Math.min(n - 1, Math.max(e, cap - 1));
    drawChart();
}

/** + / - on the navigator: about a tenth of the window more or fewer (at least one bucket), keeping the right end. */
export function sizeChartWindow(delta) {
    const n = state.chartBuckets.length;
    if (!n || !lastWin.on) return;
    const step = Math.max(1, Math.round(lastCap / 10));
    resizeChartWindow(lastWin.s, lastWin.e + (delta > 0 ? step : -step));
}

/** ‹ › beside the grain switch: one page of buckets. */
export function stepChartWindow(dir) {
    if (!lastWin.on) return;
    state.chartWin = stepWindow(state.chartBuckets.length, lastCap, lastWin, dir).e;
    drawChart();
}

export async function loadChart({ live = false, resize = false } = {}) {
    // A real chart load starts a new data round. Layout-only redraws share
    // the current round, including any request that is still in flight.
    if (resize) { drawChart(); return; }
    resetUsageRows();
    const isCurrent = beginLatestRequest('main-chart');
    const { from, to } = rangeToFromTo(state.currentRange);
    try {
        const grain = effectiveGrain();
        // Weeks fold from day rows in the browser; months come grouped from the API.
        const rows = await loadUsageRows(from, to, grain === 'month' ? 'month' : 'day');
        if (!isCurrent()) return;
        state.chartLong = rangeDayCount() >= LONG_RANGE_DAYS;
        if (!live) state.chartCap = null;
        const lo = from === '1970-01-01' ? (earliestDate() || rows[0]?.date || to) : from;
        state.chartBuckets = buildBuckets(lo, to, grain, rows);
        state.chartWeekBuckets = grain === 'day' ? buildBuckets(lo, to, 'week', rows) : null;
        drawChart();
    } catch (e) { if (isCurrent()) console.error('chart:', e); }
}
