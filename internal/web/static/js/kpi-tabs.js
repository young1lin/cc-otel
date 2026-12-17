// Hero metric tabs. kpiModel turns the dashboard payload into display values;
// the deltas compare against the previous window of equal length (All time has
// none). initKpiTabs wires the tablist, renderKpis paints it.
import { state } from './state.js';
import { fmtNum, fmtMoney } from './utils.js';

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);

const METRIC_LABEL = { tokens: 'Tokens', cost: 'Cost', requests: 'Requests' };

/** Dashboard payload → the three tabs' values. Input includes cache (the API's total_input_tokens). */
export function kpiModel(dash) {
    const d = dash || {};
    const input = num(d.total_input_tokens);
    const output = num(d.total_output_tokens);
    const read = num(d.total_cache_read_tokens);
    const create = num(d.total_cache_creation_tokens);
    const cost = num(d.total_cost_usd);
    const requests = num(d.request_count);
    return {
        tokens: { value: input + output, input, output, unc: Math.max(0, input - read - create), read, create, hit: input > 0 ? read / input : null },
        cost: { value: cost, requests },
        requests: { value: requests, cost },
    };
}

/** Percentage change against the previous window; null when there is nothing to compare. */
export function delta(cur, prev) {
    if (prev == null || !(prev > 0)) return null;
    const pct = ((cur - prev) / prev) * 100;
    const rounded = Math.round(pct * 10) / 10;
    return { text: (rounded > 0 ? '↑ ' : rounded < 0 ? '↓ ' : '') + Math.abs(rounded).toFixed(1) + '%', dir: rounded > 0 ? 'up' : rounded < 0 ? 'dn' : 'flat' };
}

const perRequest = (v) => '$' + (v >= 0.01 ? v.toFixed(3) : v.toFixed(4));

/** The context facts of one tab: ["$39.92/day", "$0.057/request"] or ["701 / day", "71.2K tokens / request"]. A single day drops the rate. */
export function kpiContextParts(metric, model, nDays) {
    const days = Math.max(1, nDays);
    const requests = Math.max(1, model.cost.requests);
    if (metric === 'tokens') {
        const hit = model.tokens.hit == null ? '' : (model.tokens.hit * 100).toFixed(1) + '% cache hit';
        return ['Input ' + fmtNum(model.tokens.input), 'Output ' + fmtNum(model.tokens.output), hit].filter(Boolean);
    }
    if (metric === 'cost') {
        return [days > 1 ? fmtMoney(model.cost.value / days) + '/day' : '', perRequest(model.cost.value / requests) + '/request'].filter(Boolean);
    }
    return [days > 1 ? Math.round(model.requests.value / days).toLocaleString('en-US') + ' / day' : '', fmtNum(model.tokens.value / requests) + ' tokens / request'].filter(Boolean);
}

export function kpiContext(metric, model, nDays) {
    return kpiContextParts(metric, model, nDays).join(' · ');
}

/** Widths of the four composition segments (cache read / uncached / cache create / output) in
 *  percent. Every segment keeps at least MIN_SHARE so a tiny part stays visible; the shares then
 *  renormalize to 100. */
export function compositionShares(t, minShare = 1.5) {
    const total = t.input + t.output || 1;
    const raw = [t.read, t.unc, t.create, t.output].map((v) => Math.max(minShare, ((v || 0) / total) * 100));
    const sum = raw.reduce((a, b) => a + b, 0);
    return raw.map((v) => Math.round((v / sum) * 10000) / 100);
}

/** The narrow-screen line under the tabs: "↑ 21.8% · Input 342M · Output 7.56M · 90.8% cache hit". */
export function kpiMobileLine(metric, model, nDays, deltaText) {
    return [deltaText, ...kpiContextParts(metric, model, nDays)].filter(Boolean).join(' · ');
}

export function summaryLine(model) {
    return fmtMoney(model.cost.value) + ' · ' + fmtNum(model.tokens.value) + ' tokens · ' + model.requests.value.toLocaleString('en-US') + ' requests';
}

/** Previous window of the same length, or null for Today / All time. */
export function previousWindow(range, nDays) {
    if (range === 'today' || range === 'all') return null;
    return nDays;
}

let onChange = () => {};

export function initKpiTabs({ onChange: cb } = {}) {
    onChange = cb || (() => {});
    const tabs = [...document.querySelectorAll('#kpi-cost, #kpi-tokens, #kpi-requests')];
    const select = (metric, focusTab) => {
        if (!METRIC_LABEL[metric]) return;
        state.chartMetric = metric;
        tabs.forEach((tab) => {
            const on = tab.dataset.metric === metric;
            tab.setAttribute('aria-selected', String(on));
            tab.tabIndex = on ? 0 : -1;
            if (on && focusTab) tab.focus();
        });
        document.getElementById('chart-zone')?.setAttribute('aria-labelledby', 'kpi-' + metric);
        onChange(metric);
    };
    tabs.forEach((tab) => {
        tab.addEventListener('click', () => select(tab.dataset.metric, false));
        tab.addEventListener('keydown', (e) => {
            const index = tabs.indexOf(tab);
            let next = null;
            if (e.key === 'ArrowRight') next = (index + 1) % tabs.length;
            else if (e.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
            else if (e.key === 'Home') next = 0;
            else if (e.key === 'End') next = tabs.length - 1;
            if (next == null) return;
            e.preventDefault();
            select(tabs[next].dataset.metric, true);
        });
    });
    select(state.chartMetric, false);
}

function setText(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
}

function setDelta(id, cur, prev) {
    const el = document.getElementById(id);
    if (!el) return;
    const d = delta(cur, prev);
    el.textContent = d ? d.text : '';
    el.className = 'dl ' + (d ? d.dir : '');
    el.hidden = !d;
}

export function renderKpis({ dash, prev, nDays, hasPrev }) {
    const model = kpiModel(dash);
    const before = hasPrev ? kpiModel(prev) : null;
    state.dash = dash;
    state.prevDash = hasPrev ? prev : null;

    setText('kpi-cost-value', fmtMoney(model.cost.value));
    setDelta('kpi-cost-delta', model.cost.value, before?.cost.value);
    setText('kpi-cost-ctx', kpiContext('cost', model, nDays));

    setText('kpi-tokens-value', fmtNum(model.tokens.value));
    setDelta('kpi-tokens-delta', model.tokens.value, before?.tokens.value);
    setText('kpi-tokens-input', fmtNum(model.tokens.input));
    setText('kpi-tokens-output', fmtNum(model.tokens.output));
    setText('kpi-tokens-hit', model.tokens.hit == null ? '' : (model.tokens.hit * 100).toFixed(1) + '% cache hit');
    const ring = document.getElementById('kpi-tokens-ring');
    if (ring) ring.style.strokeDashoffset = String(37.7 * (1 - (model.tokens.hit || 0)));
    const bar = document.getElementById('kpi-tokens-bar');
    if (bar) {
        const widths = compositionShares(model.tokens);
        [...bar.children].forEach((span, i) => { span.style.width = widths[i] + '%'; });
    }

    setText('kpi-requests-value', model.requests.value.toLocaleString('en-US'));
    setDelta('kpi-requests-delta', model.requests.value, before?.requests.value);
    setText('kpi-requests-ctx', kpiContext('requests', model, nDays));

    // Narrow screens fold the selected tab's delta and context into one line.
    const sel = state.chartMetric || 'tokens';
    const selDelta = document.getElementById('kpi-' + sel + '-delta')?.textContent || '';
    setText('kpi-summary', kpiMobileLine(sel, model, nDays, selDelta));
}
