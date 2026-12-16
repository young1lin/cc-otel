import { state } from './state.js';
import { fmtUSD, fmtPct, fmtTokens, escapeHtml, metricValueHtml, rangeToFromTo } from './utils.js';
import { chartColors, getModelFamily, getPieSliceColor } from './theme.js';
import { loadDailyData } from './api.js';
import { cacheHitParts, tokenParts } from './token-math.js';

let openPopoverFn = () => {};
let closePopoverFn = () => {};

const costBtn   = document.getElementById('kpi-total-cost');
const inputBtn  = document.getElementById('kpi-input');
const outputBtn = document.getElementById('kpi-output');
const cacheBtn  = document.getElementById('kpi-cache-hit');
const reqBtn    = document.getElementById('kpi-requests');
const costModal = document.getElementById('cost-modal');
const costClose = document.getElementById('cost-close');
const costColValue = document.getElementById('cost-col-value');
const breakdownChartEl = document.getElementById('breakdown-chart');
const breakdownTableEl = document.getElementById('breakdown-table');
const breakdownSelectedEl = document.getElementById('breakdown-selected');
const breakdownViewPieBtn = document.getElementById('breakdown-view-pie');
const breakdownViewListBtn = document.getElementById('breakdown-view-list');

const piePanel = document.getElementById('breakdown-pie');
const legend = document.getElementById('breakdown-legend');
const viewGroup = costModal.querySelector('.breakdown-view');
let requestID = 0;

function closeCostModal() {
    requestID++;
    closePopoverFn(costModal);
}

function showView(view) {
    const data = state.breakdownLast;
    if (!data) return;
    const pie = view === 'pie' && data.kind !== 'cache_hit' && data.total > 0;
    piePanel.hidden = !pie;
    document.getElementById('cost-list-total').hidden = pie;
    breakdownTableEl.hidden = pie;
    breakdownViewPieBtn.setAttribute('aria-pressed', String(pie));
    breakdownViewListBtn.setAttribute('aria-pressed', String(!pie));
    costModal.querySelector('.modal-body').scrollTop = 0;
    if (!pie) return;
    try {
        renderBreakdownPie(data);
    } catch (err) {
        console.error('breakdown pie:', err);
        viewGroup.hidden = true;
        showView('list');
    }
}

function describeSlice(item, pin = false) {
    const data = state.breakdownLast;
    if (!data) return;
    if (pin) data.selected = item;
    const selected = item || data.selected;
    breakdownSelectedEl.innerHTML = selected
        ? `${escapeHtml(selected.name)} · ${metricValueHtml(data.kind, selected.valueText)} · ${escapeHtml(selected.shareText)}`
        : '';
}

function ensureBreakdownChart() {
    if (!state.breakdownChart) {
        const chart = echarts.init(breakdownChartEl, null, { renderer: 'canvas' });
        chart.on('mouseover', 'series.pie', item => describeSlice(item.data));
        chart.on('mouseout', 'series.pie', () => describeSlice(null));
        chart.on('click', 'series.pie', item => describeSlice(item.data, true));
        new ResizeObserver(() => {
            if (breakdownChartEl.clientWidth) chart.resize();
        }).observe(breakdownChartEl);
        state.breakdownChart = chart;
    }
    return state.breakdownChart;
}

/** Pie: group slices by model family (adjacent), then value desc within family; order families by total share. */
function orderPieItemsByFamily(items) {
    const byFam = new Map();
    for (const it of items) {
        const f = getModelFamily(it.model);
        if (!byFam.has(f)) byFam.set(f, []);
        byFam.get(f).push(it);
    }
    for (const arr of byFam.values()) {
        arr.sort((a, b) => b.v - a.v);
    }
    const famKeys = [...byFam.keys()];
    famKeys.sort((a, b) => {
        const sa = byFam.get(a).reduce((s, x) => s + x.v, 0);
        const sb = byFam.get(b).reduce((s, x) => s + x.v, 0);
        return sb - sa;
    });
    return famKeys.flatMap((f) => byFam.get(f));
}

function renderBreakdownPie({ kind, cfg, items, total }) {
    const chart = ensureBreakdownChart();

    const c = chartColors();
    const ordered = orderPieItemsByFamily(items);
    const famIndex = new Map();
    const data = ordered.map((it) => {
        const f = getModelFamily(it.model);
        const idx = famIndex.get(f) || 0;
        famIndex.set(f, idx + 1);
        const valueText = cfg.fmt(it.v);
        const shareText = `${(it.v / total * 100).toFixed(1)}%`;
        return {
            name: it.model,
            value: it.v,
            valueText,
            shareText,
            itemStyle: { color: getPieSliceColor(it.model, idx) },
        };
    });

    document.getElementById('breakdown-total').textContent = cfg.fmt(total);
    chart.resize();
    chart.setOption({
        backgroundColor: 'transparent',
        tooltip: {
            trigger: 'item', confine: true,
            backgroundColor: c.tooltipBg, borderColor: c.tooltipBorder, borderWidth: 1,
            textStyle: { color: c.tooltipText, fontSize: 12 },
            formatter({ data: d }) {
                return `${escapeHtml(d.name)}<br>${metricValueHtml(kind, d.valueText)} · ${escapeHtml(d.shareText)}`;
            },
        },
        series: [{
            name: cfg.title, type: 'pie', radius: ['62%', '89%'],
            label: { show: false }, labelLine: { show: false },
            emphasis: { scaleSize: 4 }, sort: 'none', data,
        }],
    }, { notMerge: true });

    // Long and small slices keep a readable, keyboard-accessible counterpart.
    legend.replaceChildren(...data.map((item, dataIndex) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.style.setProperty('--slice', item.itemStyle.color);
        button.innerHTML = `<span>${escapeHtml(item.name)}</span><span>${item.shareText}</span>`;
        button.setAttribute('aria-label', `${item.name}, ${item.valueText}, ${item.shareText}`);
        const highlight = active => {
            chart.dispatchAction({ type: active ? 'highlight' : 'downplay', seriesIndex: 0, dataIndex });
            describeSlice(active ? item : null);
        };
        button.onmouseenter = button.onfocus = () => highlight(true);
        button.onmouseleave = button.onblur = () => highlight(false);
        button.onclick = () => describeSlice(item, true);
        return button;
    }));
    legend.scrollTop = 0;
    // On first open show the largest model, even when family ordering puts
    // a different slice first. Clicking a slice pins it across view changes.
    if (!state.breakdownLast.selected) describeSlice(data.find(item => item.name === items[0].model), true);
    else describeSlice(null);
}

async function openBreakdownModal(kind, anchorEl) {
    const id = ++requestID;
    const cfg = {
        cost:      { title: 'Cost by model',          col: 'Cost',      fmt: fmtUSD },
        input:     { title: 'Input by model',         col: 'Input',     fmt: fmtTokens },
        output:    { title: 'Output tokens by model', col: 'Output',    fmt: fmtTokens },
        requests:  { title: 'Requests by model',      col: 'Requests',  fmt: v => String(Math.round(v)) },
        cache_hit: { title: 'Cache hit by model',     col: 'Cache hit', fmt: v => fmtPct(v * 100) },
    }[kind] || { title: 'Breakdown by model', col: 'Value', fmt: v => String(v) };
    const metaEl = document.getElementById('cost-meta');
    const tbody = document.getElementById('cost-tbody');
    const message = document.getElementById('breakdown-message');
    document.getElementById('cost-title').textContent = cfg.title;
    costModal.setAttribute('data-metric', kind);
    costColValue.textContent = cfg.col;
    state.breakdownLast = null;
    viewGroup.hidden = piePanel.hidden = breakdownTableEl.hidden = true;
    metaEl.textContent = '';
    document.getElementById('cost-list-total').textContent = '';
    message.textContent = 'Loading model data…';
    openPopoverFn(costModal, anchorEl);

    const { from, to } = rangeToFromTo(state.currentRange);
    try {
        const json = await loadDailyData({
            from, to, page: 1, pageSize: 2000,
            granularity: state.chartGranularity || 'day',
        });
        if (id !== requestID) return;
        const raw = json.data != null ? json.data : json;
        const rows = Array.isArray(raw) ? raw : [];

        const byModel = new Map();
        const cacheByModel = new Map();
        let total = 0;
        for (const r of rows) {
            const model = r.model || 'unknown';
            let val = 0;
            if (kind === 'cost') val = Number(r.cost_usd || 0);
            else if (kind === 'input') {
                val = tokenParts(r).inputSide;
            }
            else if (kind === 'output') val = Number(r.output_tokens || 0);
            else if (kind === 'requests') val = Number(r.request_count || 0);
            else if (kind === 'cache_hit') {
                const parts = cacheHitParts(r);
                const acc = cacheByModel.get(model) || { numerator: 0, denominator: 0 };
                acc.numerator += parts.numerator;
                acc.denominator += parts.denominator;
                cacheByModel.set(model, acc);
                continue;
            }
            total += val;
            byModel.set(model, (byModel.get(model) || 0) + val);
        }

        if (kind === 'cache_hit') {
            for (const [model, acc] of cacheByModel.entries()) {
                byModel.set(model, acc.denominator > 0 ? acc.numerator / acc.denominator : 0);
            }
        }

        const items = [...byModel.entries()]
            .map(([model, v]) => ({ model, v }))
            .sort((a, b) => b.v - a.v);

        metaEl.textContent = `${from === to ? from : from + ' → ' + to} · ${items.length} ${items.length === 1 ? 'model' : 'models'}`;
        message.textContent = items.length ? '' : 'No data for this period.';
        if (!items.length) return;

        const additive = kind !== 'cache_hit';
        document.getElementById('cost-share').hidden = !additive;
        document.getElementById('cost-list-total').textContent = additive ? `Total ${cfg.fmt(total)}` : '';
        tbody.innerHTML = items.map(it => {
            const share = total > 0 ? (it.v / total * 100).toFixed(1) + '%' : '—';
            return `<tr>
                <td>${escapeHtml(it.model)}</td>
                <td>${metricValueHtml(kind, cfg.fmt(it.v))}</td>
                ${additive ? `<td>${share}</td>` : ''}
            </tr>`;
        }).join('');

        state.breakdownLast = { kind, cfg, items, total, from, to };
        // A rate or a zero total has no meaningful pie. Preserve the user's
        // chosen view for the next additive metric.
        viewGroup.hidden = !additive || total <= 0;
        showView(localStorage.getItem('cc-otel-breakdown-view') || 'pie');
    } catch (e) {
        if (id !== requestID) return;
        console.error('cost breakdown:', e);
        message.textContent = 'Could not load model data. Close and reopen to retry.';
    }
}

export function initBreakdownModal(opts = {}) {
    openPopoverFn  = opts.openPopover  || (() => {});
    closePopoverFn = opts.closePopover || (() => {});

    costBtn?.addEventListener('click', (e) => openBreakdownModal('cost', e.currentTarget));
    inputBtn?.addEventListener('click', (e) => openBreakdownModal('input', e.currentTarget));
    outputBtn?.addEventListener('click', (e) => openBreakdownModal('output', e.currentTarget));
    cacheBtn?.addEventListener('click', (e) => openBreakdownModal('cache_hit', e.currentTarget));
    reqBtn?.addEventListener('click', (e) => openBreakdownModal('requests', e.currentTarget));
    costClose?.addEventListener('click', closeCostModal);
    for (const [button, view] of [[breakdownViewPieBtn, 'pie'], [breakdownViewListBtn, 'list']]) {
        button.addEventListener('click', () => {
            localStorage.setItem('cc-otel-breakdown-view', view);
            showView(view);
        });
    }
}
