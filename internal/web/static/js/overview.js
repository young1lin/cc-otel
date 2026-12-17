// Overview page below the chart: model ranking, clients mini card, latest
// requests and the model focus chip. Everything renders from data the chart
// and dashboard loaders already fetched.
import { state } from './state.js';
import { getModelColor } from './theme.js';
import { fmtNum, fmtMoney, fmtUSD, escapeHtml, sourceLabel } from './utils.js';
import { metricOf } from './buckets.js';

const byId = (id) => document.getElementById(id);
const METRIC_LABEL = { tokens: 'Tokens', cost: 'Cost', requests: 'Requests' };
const TOP_N = 8;
let showAll = false;
let onRedraw = () => {};
let onOpenClients = () => {};

/** Metric of an API usage row (table rows, intraday rows). */
export function metricValue(row, metric) {
    return metric === 'cost' ? Number(row.cost_usd) || 0
        : metric === 'requests' ? Number(row.request_count) || 0
            : metricOf({ unc: Number(row.input_tokens) || 0, read: Number(row.cache_read_tokens) || 0, create: Number(row.cache_creation_tokens) || 0, out: Number(row.output_tokens) || 0 }, 'tokens');
}

export function modelName(value) {
    const name = value || 'Unknown';
    return '<span class="model-name" style="--model:' + getModelColor(name) + '">' + escapeHtml(name) + '</span>';
}


/**
 * Per-model totals over the chart buckets in ranking order. lastActive is the
 * end of the latest bucket that has the model.
 */
export function modelTotals(buckets, metric) {
    const totals = new Map();
    for (const b of buckets) {
        for (const [name, agg] of b.items) {
            const t = totals.get(name) || { name, tokens: 0, input: 0, read: 0, cost: 0, requests: 0, firstActive: b.lo, lastActive: b.hi };
            t.tokens += agg.unc + agg.read + agg.create + agg.out;
            t.input += agg.unc + agg.read + agg.create;
            t.read += agg.read;
            t.cost += agg.cost;
            t.requests += agg.req;
            t.lastActive = b.hi;
            totals.set(name, t);
        }
    }
    const rows = [...totals.values()].map((r) => ({ ...r, value: metricOf({ cost: r.cost, req: r.requests, unc: r.tokens, read: 0, create: 0, out: 0 }, metric) }));
    const sum = rows.reduce((acc, r) => acc + r.value, 0);
    return rows
        .map((r) => ({ ...r, percent: sum ? (100 * r.value) / sum : 0 }))
        .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
}

const fmtMetric = (metric, r) => metric === 'cost' ? fmtMoney(r.cost) : metric === 'requests' ? r.requests.toLocaleString('en-US') : fmtNum(r.tokens);
const fmtBy = (metric, v) => metric === 'cost' ? fmtMoney(v) : metric === 'requests' ? v.toLocaleString('en-US') : fmtNum(v);
const monthOf = (iso) => { const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, 1)); return d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' }) + ' ' + iso.slice(0, 4); };
/** "since Apr 2026" while the model is still active at the end of the range, else "May 2025 – May 2026". */
export function activeLabel(r, rangeEnd) {
    return r.lastActive >= rangeEnd ? 'since ' + monthOf(r.firstActive) : monthOf(r.firstActive) + ' – ' + monthOf(r.lastActive);
}

function rankHeader(long, metric) {
    return '<div class="mh" aria-hidden="true"><span>#</span><span>Model</span><span><span class="hint-narrow">Share</span><span class="hint-wide">Share of ' + METRIC_LABEL[metric].toLowerCase() + '</span></span>'
        + '<span class="r c-tokens">Tokens</span><span class="r c-hit">Hit</span><span class="r c-req">Requests</span><span class="r c-cost">Cost</span>'
        + (long ? '<span class="r c-ac">Active</span>' : '') + '</div>';
}

function rankRow(r, index, metric, long, rangeEnd) {
    const label = escapeHtml(r.name);
    const share = (r.percent > 0 && r.percent < 0.1 ? '&lt;0.1' : r.percent.toFixed(1)) + '%';
    const col = (m, cls) => '<span class="r ' + cls + (m === metric ? ' em' : ' mu') + '">' + fmtMetric(m, r) + '</span>';
    // The client tag names the service that used the model most in this range (from /api/hours).
    const client = state.modelClients.get(r.name);
    return '<button type="button" class="mr" data-model="' + label + '" aria-pressed="false" title="' + label + ' · ' + fmtBy(metric, r.value) + ' ' + METRIC_LABEL[metric].toLowerCase() + ' · ' + share + '">'
        + '<span class="mn">' + (index + 1) + '</span>'
        + '<span class="nm"><i class="sw" style="background:' + getModelColor(r.name) + '"></i><b>' + label + '</b>'
        + (long || !client ? '' : '<span class="tag">' + escapeHtml(client) + '</span>') + '</span>'
        + '<span class="shr"><span><i style="width:' + Math.min(100, r.percent).toFixed(1) + '%"></i></span><em>' + share + '</em></span>'
        + col('tokens', 'c-tokens')
        + '<span class="r c-hit mu">' + (r.input ? Math.round((100 * r.read) / r.input) + '%' : '—') + '</span>'
        + col('requests', 'c-req') + col('cost', 'c-cost')
        + (long ? '<span class="ac c-ac">' + activeLabel(r, rangeEnd) + '</span>' : '')
        + '</button>';
}

/** Top 8 by the current metric, the rest behind "Show all N models". */
export function renderRanking(buckets, metric, { long = false } = {}) {
    const list = byId('ranking');
    if (!list) return;
    const rows = modelTotals(buckets, metric);
    const rangeEnd = buckets.length ? buckets[buckets.length - 1].hi : '';
    list.dataset.metric = metric;
    list.classList.toggle('wa', long);
    const count = byId('rank-count');
    if (count) count.textContent = String(rows.length);
    const metricEl = byId('rank-metric');
    if (metricEl) metricEl.innerHTML = '<span class="hint-wide">Ranked by ' + METRIC_LABEL[metric].toLowerCase() + ' · click a row to isolate it in the chart</span><span class="hint-narrow">Tap a row to isolate</span>';
    if (!rows.length) { list.innerHTML = ''; byId('more-models')?.setAttribute('hidden', ''); return; }
    const shown = showAll ? rows : rows.slice(0, TOP_N);
    list.innerHTML = rankHeader(long, metric) + shown.map((r, i) => rankRow(r, i, metric, long, rangeEnd)).join('');
    const more = byId('more-models');
    if (more) {
        more.hidden = rows.length <= TOP_N;
        more.textContent = showAll ? 'Show top ' + TOP_N : 'Show all ' + rows.length + ' models';
        more.setAttribute('aria-expanded', String(showAll));
    }
    syncModelFocus();
}

export function renderClientsMini(clients, metric) {
    const list = byId('clients-mini');
    if (!list) return;
    const key = metric === 'cost' ? 'cost_usd' : metric === 'requests' ? 'request_count' : 'total_tokens';
    const rows = [...(clients || [])].sort((a, b) => (Number(b[key]) || 0) - (Number(a[key]) || 0));
    const cap = byId('clients-mini-metric');
    if (cap) cap.textContent = rows.length ? Math.min(4, rows.length) + ' of ' + rows.length + ' clients · by ' + METRIC_LABEL[metric].toLowerCase() : '';
    // Bars and percentages are each client's share of the range total.
    const total = rows.reduce((sum, r) => sum + (Number(r[key]) || 0), 0);
    const fmt = (v) => metric === 'cost' ? fmtMoney(v) : metric === 'requests' ? Number(v).toLocaleString('en-US') : fmtNum(v);
    list.innerHTML = rows.slice(0, 4).map((r) => {
        const v = Number(r[key]) || 0;
        const pct = total ? (v / total) * 100 : 0;
        return '<button type="button" class="cl-row" data-client="' + escapeHtml(r.service_name) + '" title="' + escapeHtml(sourceLabel(r.service_name)) + '">'
            + '<b>' + escapeHtml(sourceLabel(r.service_name)) + '</b>'
            + '<span class="cl-bar" aria-hidden="true"><i style="width:' + pct.toFixed(1) + '%"></i></span>'
            + '<span class="cl-pct">' + (pct > 0 && pct < 0.1 ? '&lt;0.1' : pct.toFixed(1)) + '%</span><span class="cl-val' + (metric === 'cost' ? ' cost-val' : '') + '">' + fmt(v) + '</span></button>';
    }).join('');
}

export function renderLatestRequests(rows) {
    const list = byId('latest-requests');
    if (!list) return;
    list.innerHTML = (rows || []).slice(0, 5).map((r) => {
        const ts = String(r.timestamp || '');
        const time = ts.length >= 16 ? ts.slice(11, 16) : '—';
        const model = r.actual_model || r.model || 'unknown';
        return '<div class="lr-row"><span class="lt2">' + escapeHtml(time) + '</span>'
            + '<span class="nm"><i class="sw" style="background:' + getModelColor(model) + '"></i><b>' + escapeHtml(model) + '</b></span>'
            + '<span class="lc">' + fmtUSD(r.cost_usd) + '</span></div>';
    }).join('');
}

/** Focus chip + ranking pressed state, all from state.mainLegendFocus. */
export function syncModelFocus() {
    const focus = state.mainLegendFocus;
    const chip = byId('focus-chip');
    if (chip) {
        chip.hidden = !focus;
        const name = byId('focus-chip-name');
        if (name) name.textContent = focus || '';
        const dot = chip.querySelector?.('.dot');
        if (dot) dot.style.background = focus ? getModelColor(focus) : '';
    }
    document.querySelectorAll('#ranking [data-model]').forEach((btn) => {
        btn.setAttribute('aria-pressed', String(btn.dataset.model === focus));
    });
}

export function toggleModelFocus(model) {
    state.mainLegendFocus = state.mainLegendFocus === model ? null : model;
    syncModelFocus();
    onRedraw();
}

export function initOverview({ onRedraw: redraw = () => {}, onOpenClients: open = () => {} } = {}) {
    onRedraw = redraw;
    onOpenClients = open;
    byId('ranking')?.addEventListener('click', (e) => {
        const row = e.target.closest('[data-model]');
        if (row) toggleModelFocus(row.dataset.model);
    });
    byId('focus-chip')?.addEventListener('click', () => {
        state.mainLegendFocus = null;
        syncModelFocus();
        onRedraw();
    });
    byId('more-models')?.addEventListener('click', () => {
        showAll = !showAll;
        renderRanking(state.chartBuckets, state.chartMetric, { long: state.chartLong });
    });
    byId('clients-mini')?.addEventListener('click', (e) => {
        if (e.target.closest('[data-client]')) onOpenClients();
    });
}
