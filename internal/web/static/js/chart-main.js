import { state } from './state.js';
import { fmtNum, escapeHtml, rangeToFromTo, fmtHourRange } from './utils.js';
import { chartColors, getModelColor, mixHex } from './theme.js';
import { loadUsageRows, resetUsageRows } from './api.js';
import { tokenParts } from './token-math.js';
import { beginLatestRequest } from './latest-request.js';
import { makeLegendFocus } from './legend-focus.js';

import { metricValue, visibleBuckets, renderRanking, syncModelFocus } from './overview.js';

let currentModels = [];
export function selectMainModel(model) {
    if (state.mainChart) mainLegendFocus.toggle(state.mainChart, currentModels, model);
}

const mainLegendFocus = makeLegendFocus({
    getFocus: () => state.mainLegendFocus,
    setFocus: (v) => { state.mainLegendFocus = v; },
    getAllBtn: () => document.getElementById('main-legend-all-btn'),
    onApplied: syncModelFocus,
});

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
        '">Cache Create</td><td style="font-family:var(--font-mono);text-align:right;padding:2px 0">' +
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
        ? `<span style="display:inline-block;width:8px;height:8px;border-radius:2px;background:${modelColor};margin-right:6px;vertical-align:middle"></span>`
        : '';
    return `<div style="margin-bottom:6px;font-weight:600;color:${c.tooltipText}">${header}</div>` +
        `<div style="color:${c.tooltipText};font-weight:600;margin-bottom:8px">${swatch}<span style="color:${modelColor}">${escapeHtml(modelName)}</span></div>` +
        `<table style="width:100%;font-size:12px;border-collapse:collapse">` +
        `<tr><td style="color:${c.mutedText};padding:2px 0">Total</td><td style="font-family:var(--font-mono);text-align:right;padding:2px 0;font-weight:600">${fmtNum(parts.total)}</td></tr>` +
        `<tr><td colspan="2" style="height:4px"></td></tr>` +
        `<tr><td style="color:${c.tooltipText};padding:2px 0;font-weight:600">Input</td><td style="font-family:var(--font-mono);text-align:right;padding:2px 0;font-weight:600">${fmtNum(parts.inputSide)}</td></tr>` +
        `<tr><td style="color:${c.mutedText};${sub}">Uncached</td><td style="font-family:var(--font-mono);text-align:right;padding:2px 0">${fmtNum(parts.uncachedInput)}</td></tr>` +
        `<tr><td style="color:${c.mutedText};${sub}">Cache Read</td><td style="font-family:var(--font-mono);text-align:right;color:var(--green);padding:2px 0">${fmtNum(parts.cacheRead)}</td></tr>` +
        cacheCreateRow +
        `<tr><td colspan="2" style="height:4px"></td></tr>` +
        `<tr><td style="color:${c.mutedText};padding:2px 0">Output</td><td style="font-family:var(--font-mono);text-align:right;padding:2px 0">${fmtNum(parts.output)}</td></tr>` +
        `<tr><td style="color:${c.mutedText};padding:2px 0">Requests</td><td style="font-family:var(--font-mono);text-align:right;padding:2px 0">${raw.request_count}</td></tr>` +
        `<tr style="border-top:1px solid ${c.axisLine}"><td style="color:${c.mutedText};padding:6px 0 0;font-weight:500">Cost</td><td style="font-family:var(--font-mono);font-weight:600;color:var(--cost);text-align:right;padding:6px 0 0">$${Number(raw.cost_usd || 0).toFixed(4)}</td></tr>` +
        `</table>`;
}

/**
 * Shared itemStyle.color callback for token bars, used by the daily and
 * intraday charts. Cost and Requests are single quantities, so they render
 * flat; only Tokens carries the input/output split worth encoding.
 *
 * Reads state.chartMetric and state.isDark directly so both call sites stay
 * one argument wide, and so the pinned gradient rule lives in exactly one
 * place.
 */
export function makeTokenBarColor(model) {
    return function tokenBarColor(params) {
        const base = getModelColor(model);
        if (state.chartMetric === 'cost' || state.chartMetric === 'requests') return base;
        const raw = params?.data?.raw;
        if (!raw) return base;
        const parts = tokenParts(raw);
        if (!(parts.total > 0)) return base;
        // One bar: bottom = all input-side tokens; top = output (light).
        if (!(parts.output > 0)) return base;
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
    };
}

export async function loadChart({ live = false, resize = false } = {}) {
    // A real chart load starts a new data round. Layout-only redraws share
    // the current round, including any request that is still in flight.
    if (!resize) resetUsageRows();
    const isCurrent = beginLatestRequest('main-chart');
    if (state.layout === 'table') return;
    const { from, to } = rangeToFromTo(state.currentRange);
    try {
        const rows = await loadUsageRows(from, to, state.chartGranularity);
        if (!isCurrent() || state.layout === 'table') return;
        // ISO day and month keys sort chronologically, just like Rate and Timeline.
        const dates = [...new Set(rows.map(r => r.date))].sort();
        const models = [...new Set(rows.map(r => r.model))].sort();

        // Build O(1) lookup map: "date|model" → row  (replaces O(n²) rows.find)
        const rowIndex = new Map();
        for (const r of rows) rowIndex.set(r.date + '|' + r.model, r);

        const c = chartColors();

        const isCost = state.chartMetric === 'cost';
        currentModels = models;
        const getVal = r => metricValue(r, state.chartMetric);
        const fmtVal = v => (isCost ? '$' : '') + fmtNum(v);
        const chartEl = document.getElementById('main-chart');
        const compact = chartEl.clientWidth < 580;
        const dataCount = dates.length;
        const barMaxW = dataCount === 1 ? 72 : dataCount <= 3 ? 52 : 44;

        const series = models.map(model => ({
            name: model,
            type: 'bar',
            barMaxWidth: barMaxW,
            itemStyle: { color: makeTokenBarColor(model) },
            data: dates.map(d => {
                const r = rowIndex.get(d + '|' + model);
                return r ? { value: getVal(r), raw: r } : 0;
            }),
        }));

        const visibleDates = visibleBuckets(chartEl.clientWidth, dataCount, models.length);
        const hasZoom = dataCount > visibleDates;
        // N categories span N - 1 intervals. Open at the latest date on the
        // right, keep the viewed end on resize, and preserve both edges on SSE.
        const winPct = hasZoom ? (visibleDates - 1) / (dataCount - 1) * 100 : 100;
        const zoom = (live || resize) && hasZoom ? state.mainChart?.getOption().dataZoom?.[0] : null;
        const dZoomEnd = live && zoom ? zoom.end : Math.max(zoom?.end ?? 100, winPct);
        const dZoomStart = live && zoom ? zoom.start : dZoomEnd - winPct;

        const option = {
            animation: !live && !resize,
            backgroundColor: c.bg,
            tooltip: {
                trigger: 'item',
                confine: false,
                appendToBody: true,
                // Avoid axisPointer+shadow: some echarts versions batch params / break item formatter + model line
                backgroundColor: c.tooltipBg,
                borderColor: c.tooltipBorder,
                borderWidth: 1,
                borderRadius: 10,
                padding: [12, 14],
                textStyle: { color: c.tooltipText, fontSize: 12 },
                extraCssText: `box-shadow: ${c.shadow};`,
                formatter(params) {
                    return buildBarTooltip(params, c);
                },
            },
            // Keep ECharts selection state, with an accessible HTML legend in either layout.
            legend: { ...mainLegendFocus.option(models, c), show: false },
            grid: {
                left: compact ? 8 : 12,
                right: 10,
                top: 20,
                bottom: hasZoom ? 32 : 6,
                containLabel: true,
            },
            dataZoom: hasZoom ? [
                {
                    type: 'inside',
                    xAxisIndex: 0,
                    start: dZoomStart,
                    end: dZoomEnd,
                    zoomLock: true,
                },
                {
                    type: 'slider',
                    xAxisIndex: 0,
                    start: dZoomStart,
                    end: dZoomEnd,
                    height: 14,
                    bottom: 4,
                    borderColor: c.dzBorder,
                    backgroundColor: c.dzBg,
                    fillerColor: c.dzFill,
                    handleStyle: { color: c.dzHandle, borderColor: c.dzHandle },
                    moveHandleStyle: { color: c.dzHandle },
                    textStyle: { color: c.legendText, fontSize: 10 },
                    dataBackground: {
                        lineStyle: { color: c.dzBgLine },
                        areaStyle: { color: c.dzBgArea },
                    },
                    selectedDataBackground: {
                        lineStyle: { color: c.dzSelLine },
                        areaStyle: { color: c.dzSelArea },
                    },
                },
            ] : [],
            xAxis: {
                type: 'category',
                data: dates,
                // few categories: default boundaryGap leaves huge side margins → paper-thin bar groups
                boundaryGap: dataCount === 1 ? [0.2, 0.2] : dataCount <= 3 ? [0.08, 0.08] : true,
                axisLabel: {
                    color: c.axisLabel,
                    fontSize: 11,
                    align: 'center',
                    formatter: d => d.length === 10 ? d.slice(5) : d,
                },
                axisTick: { alignWithLabel: true },
                axisLine: { lineStyle: { color: c.axisLine } },
                splitLine: { show: false },
            },
            yAxis: {
                axisLabel: { color: c.axisLabel, fontSize: 11, formatter: v => fmtVal(v) },
                axisLine: { show: false },
                splitLine: { lineStyle: { color: c.splitLine } },
            },
            series,
        };

        if (!state.mainChart) {
            state.mainChart = echarts.init(chartEl, null, { renderer: 'canvas' });
            new ResizeObserver(() => {
                if (chartEl.clientWidth && (state.mainChart.getWidth() !== chartEl.clientWidth ||
                    state.mainChart.getHeight() !== chartEl.clientHeight)) loadChart({ resize: true });
            }).observe(chartEl);
        }
        state.mainChart.resize();
        state.mainChart.setOption(option, true);
        mainLegendFocus.bind(state.mainChart, models);
        renderRanking(rows, state.chartMetric);
    } catch (e) { if (isCurrent()) console.error('chart:', e); }
}
