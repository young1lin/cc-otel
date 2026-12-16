import { state } from './state.js';
import { getModelColor } from './theme.js';
import { fmtNum, escapeHtml, metricValueHtml } from './utils.js';
import { tokenParts } from './token-math.js';

const metricLabels = { tokens: 'Tokens', cost: 'Cost', requests: 'Requests' };
const byId = id => document.getElementById(id);

export function layoutMode(value) {
    return value === 'wide' || value === 'table' ? value : 'split';
}

export function metricValue(row, metric) {
    if (metric === 'cost') return Number(row.cost_usd || 0);
    if (metric === 'requests') return Number(row.request_count || 0);
    return tokenParts(row).total;
}

// The ranking describes the whole selected period, even after zooming or
// isolating one series. Use the same rows as the bar chart.
export function modelRanking(rows, metric) {
    const totals = new Map();
    let sum = 0;
    for (const row of rows) {
        const value = metricValue(row, metric);
        totals.set(row.model, (totals.get(row.model) || 0) + value);
        sum += value;
    }
    return [...totals].map(([name, value]) => ({ name, value, percent: sum ? 100 * value / sum : 0 }))
        .sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));
}

export function visibleBuckets(width, count, models) {
    if (count <= 7) return count;
    const narrow = width < 580;
    const capacity = Math.floor((width - 70) * 0.7 / (Math.max(1, models) * (narrow ? 2.6 : 4)));
    return Math.min(count, narrow ? 7 : 14, Math.max(2, capacity));
}

export function modelName(value) {
    const name = value || 'Unknown';
    return '<span class="model-name" style="--model:' + getModelColor(name) + '">' + escapeHtml(name) + '</span>';
}

function rankRow({ name, value, percent }, metric) {
    const amount = metric === 'cost' ? '$' + value.toFixed(value > 0 && value < 0.01 ? 4 : 2)
        : metric === 'requests' ? value.toLocaleString('en-US') : fmtNum(value);
    const share = (percent > 0 && percent < 0.1 ? '&lt;0.1' : percent.toFixed(1)) + '%';
    const label = escapeHtml(name);
    return `<button type="button" class="rank-item" data-model="${label}" style="--model:${getModelColor(name)}"
        title="${label} · ${amount} · ${share}">
        <span class="rank-name">${label}</span><span>${metricValueHtml(metric, amount)}</span><span class="rank-share">${share}</span>
        <span class="rank-track" aria-hidden="true"><i style="width:${percent}%"></i></span>
    </button>`;
}

let ranking;
let legend;
let dialog;
let previous = '';

export function syncModelFocus() {
    if (!ranking) return;
    const focus = state.mainLegendFocus;
    for (const root of [ranking, legend, dialog]) {
        root.querySelectorAll('[data-model]').forEach(btn => {
            btn.setAttribute('aria-pressed', String(btn.dataset.model === focus));
        });
    }
    const reset = byId('main-legend-all-btn');
    reset.textContent = focus ? focus + ' ×' : 'All models';
    reset.title = focus ? 'Show all models · ' + focus : 'Show all models';
}

// Measure actual labels, including long provider names, and always leave
// enough space for the overflow action.
export function fitLegend() {
    if (!legend?.clientWidth) return;
    const more = byId('more-models');
    if (!more) return;
    const buttons = [...legend.querySelectorAll('[data-model]')];
    for (const button of buttons) button.hidden = false;
    more.hidden = true;
    if (legend.scrollWidth <= legend.clientWidth) return;
    more.hidden = false;
    let hidden = 0;
    for (const button of buttons.reverse()) {
        button.hidden = true;
        more.textContent = '+' + (++hidden) + ' models';
        if (legend.scrollWidth <= legend.clientWidth) break;
    }
}

function updateRows(root, html) {
    const model = root.contains(document.activeElement) ? document.activeElement.dataset.model : null;
    const pos = root.scrollTop;
    root.innerHTML = html;
    root.scrollTop = pos;
    if (model) {
        const current = [...root.querySelectorAll('[data-model]')].find(b => b.dataset.model === model);
        current?.focus({ preventScroll: true });
    }
}

export function renderRanking(rows, metric) {
    if (!ranking) return;
    const ranked = modelRanking(rows, metric);
    const count = ranked.length;
    byId('chart-empty').hidden = count > 0;
    byId('rank-count').textContent = count;
    byId('rank-metric').textContent = metricLabels[metric] + ' · Share';
    byId('ranking-title').textContent = 'Models · ' + metricLabels[metric];
    byId('mobile-models').textContent = count + (count === 1 ? ' model' : ' models') + ' ▾';
    const html = ranked.map(item => rankRow(item, metric)).join('') ||
        '<p class="rank-empty">No models in this period</p>';
    if (html !== previous) {
        previous = html;
        updateRows(ranking, html);
        if (dialog.open) updateRows(byId('ranking-list'), html);
        const keys = ranked.map(({ name }) =>
            `<button type="button" data-model="${escapeHtml(name)}" style="--model:${getModelColor(name)}">${escapeHtml(name)}</button>`);
        updateRows(legend, keys.join('') +
            '<button type="button" id="more-models" aria-haspopup="dialog" hidden></button>');
        fitLegend();
    }
    syncModelFocus();
}

export function syncLayout() {
    document.querySelector('.layout').dataset.view = state.layout;
    document.querySelectorAll('.layout-switch button').forEach(b => {
        b.setAttribute('aria-pressed', String(b.dataset.layout === state.layout));
    });
    fitLegend();
}

export function initOverview({ openPopover, closePopover, onLayout, onModel }) {
    ranking = byId('ranking');
    legend = byId('wide-legend');
    dialog = byId('ranking-modal');
    document.querySelectorAll('.layout-switch button').forEach(btn => {
        btn.addEventListener('click', () => {
            if (state.layout === btn.dataset.layout) return;
            state.layout = layoutMode(btn.dataset.layout);
            syncLayout();
            onLayout();
        });
    });
    function showModels(opener) {
        byId('ranking-list').innerHTML = ranking.innerHTML;
        openPopover(dialog, opener);
    }
    for (const id of ['show-ranking', 'mobile-models']) {
        byId(id).addEventListener('click', event => showModels(event.currentTarget));
    }
    dialog.querySelector('.modal-close').addEventListener('click', () => closePopover(dialog));
    for (const root of [ranking, legend, byId('ranking-list')]) {
        root.addEventListener('click', event => {
            const btn = event.target.closest('button');
            if (btn?.id === 'more-models') return showModels(btn);
            if (!btn?.hasAttribute('data-model')) return;
            if (dialog.open) closePopover(dialog);
            onModel(btn.dataset.model);
        });
    }
    new ResizeObserver(fitLegend).observe(legend);
    syncLayout();
}
