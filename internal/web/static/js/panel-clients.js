import { modelName } from './overview.js';
// Clients panel: per-client (service_name) token & cost accounting for the
// selected range, backed by /api/clients (claude_pool_requests GROUP BY
// service_name — the view mirrors the FULL unified pool, Codex included,
// all-time, unaffected by retention pruning of the agg). This is the
// "who consumed what" view the KPI row aggregates
// away. Badge rendering mirrors panel-requests.js formatSource so a client
// looks identical in both tables.
//
// Drill-down: clicking a row lazily fetches /api/clients/models for the SAME
// range selector and expands an inline per-model table (total-token DESC,
// share bars relative to the client). Clicking again collapses. Expansion
// survives a refresh. Keep the visible rows mounted while fresh totals and
// model data are in flight, including during a burst of SSE updates.
import { state } from './state.js';
import { fmtNum, fmtMoney, escapeHtml, rangeToFromTo, formatSourceTag } from './utils.js';
import { loadClientsData, loadClientModelsData } from './api.js';
import { beginLatestRequest } from './latest-request.js';

// Client badge rendering is the SHARED formatSourceTag from utils.js: same
// mapping as the Request Log, so 'deepseek-harness-plugin' shows verbatim in
// both places — no per-panel aliases.
const formatClient = formatSourceTag;

const expandedClients = new Set();

const CHEVRON_SVG = '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true" focusable="false">'
    + '<path d="M3 1.5 L6.5 5 L3 8.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';

function shareBar(share) {
    const pct = (share * 100).toFixed(1);
    return pct + '% '
        + '<span style="display:inline-block;width:38px;height:5px;border-radius:3px;background:var(--border);vertical-align:middle;overflow:hidden">'
        + '<span style="display:block;height:100%;width:' + Math.min(100, share * 100).toFixed(1) + '%;background:var(--accent)"></span></span>';
}

function rowHtml(r, totalTokens) {
    const total = Number(r.total_tokens) || 0;
    const share = totalTokens > 0 ? total / totalTokens : 0;
    const days = (r.first_date && r.last_date)
        ? (r.first_date === r.last_date ? r.first_date : r.first_date + ' → ' + r.last_date)
        : '—';
    const name = escapeHtml(r.service_name);
    return [
        '<tr class="client-row" data-service-name="' + name + '">',
        '<td><button type="button" class="client-toggle" aria-expanded="false" aria-label="Toggle model drill-down for ' + name + '">' + CHEVRON_SVG + '</button>' + formatClient(r.service_name) + '</td>',
        '<td class="mono">' + fmtNum(Number(r.request_count) || 0) + '</td>',
        '<td class="mono">' + fmtNum(Number(r.input_tokens) || 0) + '</td>',
        '<td class="mono">' + fmtNum(Number(r.cache_read_tokens) || 0) + '</td>',
        '<td class="mono">' + fmtNum(Number(r.cache_creation_tokens) || 0) + '</td>',
        '<td class="mono">' + fmtNum(Number(r.output_tokens) || 0) + '</td>',
        '<td class="mono"><b>' + fmtNum(total) + '</b></td>',
        '<td class="mono">' + shareBar(share) + '</td>',
        '<td class="mono">' + ((Number(r.cache_hit_rate) || 0) * 100).toFixed(1) + '%</td>',
        '<td class="cost-val num">' + fmtMoney(Number(r.cost_usd) || 0) + '</td>',
        '<td class="mono">' + (Number(r.model_count) || 0) + '</td>',
        '<td class="mono">' + escapeHtml(days).replace(' → ', '<br>') + '</td>',
        '</tr>',
    ].join('');
}

// One model row inside the drill-down. Column set mirrors the parent table
// (minus Client/Models/Active) so the pinned token definitions read the same
// in both tables. Share is relative to the SUM OF FETCHED MODEL TOTALS, not
// the (possibly half-stale) parent row, so the bars always add up to 100%.
function modelRowHtml(m, clientTotal) {
    const total = Number(m.total_tokens) || 0;
    const share = clientTotal > 0 ? total / clientTotal : 0;
    return [
        '<tr>',
        '<td>' + modelName(m.model) + '</td>',
        '<td class="mono">' + fmtNum(Number(m.request_count) || 0) + '</td>',
        '<td class="mono">' + fmtNum(Number(m.input_tokens) || 0) + '</td>',
        '<td class="mono">' + fmtNum(Number(m.cache_read_tokens) || 0) + '</td>',
        '<td class="mono">' + fmtNum(Number(m.cache_creation_tokens) || 0) + '</td>',
        '<td class="mono">' + fmtNum(Number(m.output_tokens) || 0) + '</td>',
        '<td class="mono"><b>' + fmtNum(total) + '</b></td>',
        '<td class="mono">' + shareBar(share) + '</td>',
        '<td class="mono">' + ((Number(m.cache_hit_rate) || 0) * 100).toFixed(1) + '%</td>',
        '<td class="cost-val num">' + fmtMoney(Number(m.cost_usd) || 0) + '</td>',
        '</tr>',
    ].join('');
}

function modelRowsHtml(models) {
    const total = models.reduce((sum, m) => sum + (Number(m.total_tokens) || 0), 0);
    return models.map(m => modelRowHtml(m, total)).join('');
}

export function detailTableHtml(models) {
    return '<div class="table-wrap client-models-wrap"><table class="client-models-table"><thead><tr>'
        + '<th>Model</th><th>Requests</th><th>Input (Uncached)</th><th>Cache Read</th><th>Cache Create</th>'
        + '<th>Output</th><th>Total Tokens</th><th>Share</th><th>Cache Hit</th><th>Cost</th>'
        + '</tr></thead><tbody>'
        + modelRowsHtml(models)
        + '</tbody></table></div>';
}

function clientRowByName(tbody, serviceName) {
    for (const tr of tbody.querySelectorAll('tr.client-row')) {
        if (tr.dataset.serviceName === serviceName) return tr;
    }
    return null;
}

function removeDetailRows(tbody, serviceName) {
    for (const tr of [...tbody.querySelectorAll('tr.client-detail-row')]) {
        if (tr.dataset.detailFor === serviceName) tr.remove();
    }
}

function setExpandedUi(tbody, serviceName, expanded) {
    const tr = clientRowByName(tbody, serviceName);
    if (!tr) return;
    tr.classList.toggle('client-expanded', expanded);
    const btn = tr.querySelector('button.client-toggle');
    if (btn) btn.setAttribute('aria-expanded', String(expanded));
}

function collapseClient(serviceName) {
    expandedClients.delete(serviceName);
    const tbody = document.getElementById('clients-tbody');
    if (!tbody) return;
    removeDetailRows(tbody, serviceName);
    setExpandedUi(tbody, serviceName, false);
}

// Refresh existing detail content without replacing the scroller. Only the
// initial expand (or a different date range) needs the loading placeholder.
async function expandClient(serviceName, rowEl) {
    const tbody = document.getElementById('clients-tbody');
    if (!tbody || !rowEl) return;
    let detail = rowEl.nextElementSibling;
    if (detail?.dataset.detailFor !== serviceName) {
        expandedClients.add(serviceName);
        setExpandedUi(tbody, serviceName, true);
        detail = document.createElement('tr');
        detail.className = 'client-detail-row';
        detail.dataset.detailFor = serviceName;
        detail.innerHTML = '<td colspan="12"><div class="client-detail-cell client-detail-loading">Loading models…</div></td>';
        rowEl.after(detail);
    }

    const isCurrent = beginLatestRequest('clients-models:' + serviceName);
    try {
        const { from, to } = rangeToFromTo(state.currentRange);
        const json = await loadClientModelsData({ serviceName, from, to });
        if (!isCurrent() || !expandedClients.has(serviceName)) return;
        const models = Array.isArray(json.data) ? json.data : [];
        const existing = detail.querySelector('.client-models-table tbody');
        if (existing && models.length) {
            const html = modelRowsHtml(models);
            if (existing.innerHTML !== html) existing.innerHTML = html;
            return;
        }
        const html = '<td colspan="12"><div class="client-detail-cell">'
            + (models.length
                ? detailTableHtml(models)
                : '<span class="client-detail-empty">No model data for this client in the current range</span>')
            + '</div></td>';
        if (detail.innerHTML !== html) detail.innerHTML = html;
    } catch (e) {
        if (!isCurrent() || !expandedClients.has(serviceName)) return;
        detail.innerHTML = '<td colspan="12"><div class="client-detail-cell client-detail-error">Failed to load models — collapse and expand again to retry</div></td>';
        console.error('client models:', e);
    }
}

function toggleClient(serviceName, rowEl) {
    if (expandedClients.has(serviceName)) collapseClient(serviceName);
    else expandClient(serviceName, rowEl);
}

// Match by service name, since a change in token totals can reorder clients.
// Move each detail with its parent, keeping the button, focus and scroll area.
function renderClients(tbody, rows, range) {
    const total = rows.reduce((sum, r) => sum + (Number(r.total_tokens) || 0), 0);
    const markup = rows.length
        ? rows.map(r => rowHtml(r, total)).join('')
        : '<tr><td colspan="12" style="text-align:center;color:var(--text-muted);padding:32px">No client data in this range</td></tr>';
    if (tbody.dataset.range !== range || !rows.length) {
        tbody.dataset.range = range;
        if (rows.length || tbody.innerHTML !== markup) tbody.innerHTML = markup;
        return;
    }

    const existing = new Map([...tbody.querySelectorAll('tr.client-row')].map(tr => [tr.dataset.serviceName, tr]));
    const next = document.createElement('tbody');
    next.innerHTML = markup;
    let cursor = tbody.firstElementChild;
    for (const fresh of [...next.rows]) {
        const name = fresh.dataset.serviceName;
        const row = existing.get(name);
        if (!row) {
            tbody.insertBefore(fresh, cursor);
            continue;
        }
        // The first cell is the stable toggle and client badge.
        for (let i = 1; i < row.cells.length; i++) {
            const html = fresh.cells[i].innerHTML;
            if (row.cells[i].innerHTML !== html) row.cells[i].innerHTML = html;
        }
        const sibling = row.nextElementSibling;
        const detail = sibling?.dataset.detailFor === name ? sibling : null;
        if (row === cursor) {
            cursor = (detail || row).nextElementSibling;
        } else {
            const move = tbody.moveBefore || tbody.insertBefore;
            move.call(tbody, row, cursor);
            if (detail) move.call(tbody, detail, cursor);
        }
    }
    while (cursor) {
        const nextRow = cursor.nextElementSibling;
        cursor.remove();
        cursor = nextRow;
    }
}

function filterClients(tbody) {
    const field = document.getElementById('clients-search');
    if (!field) return;
    const needle = field.value.trim().toLowerCase();
    let any = false;
    for (const row of tbody.querySelectorAll('tr.client-row')) {
        const service = row.dataset.serviceName;
        const visible = !needle || (service + ' ' + row.cells[0].textContent).toLowerCase().includes(needle);
        row.hidden = !visible;
        const detail = row.nextElementSibling;
        if (detail?.dataset.detailFor === service) detail.hidden = !visible;
        any ||= visible;
    }
    document.getElementById('clients-no-match').hidden = any || !needle || !tbody.querySelector('tr.client-row');
}

export async function loadClients() {
    const tbody = document.getElementById('clients-tbody');
    if (!tbody) return;
    const isCurrent = beginLatestRequest('clients');
    try {
        const { from, to } = rangeToFromTo(state.currentRange);
        const json = await loadClientsData({ from, to });
        if (!isCurrent()) return;
        const rows = Array.isArray(json.data) ? json.data : [];
        renderClients(tbody, rows, from + '/' + to);
        filterClients(tbody);
        const countEl = document.getElementById('clients-count');
        if (countEl && countEl.textContent !== String(rows.length)) countEl.textContent = String(rows.length);
        // Include expanded requests in the SSE guard's in-flight round.
        await Promise.all([...expandedClients].map(name => {
            const tr = clientRowByName(tbody, name);
            if (tr) return expandClient(name, tr);
            expandedClients.delete(name);
        }));
    } catch (e) {
        if (isCurrent()) console.error('clients:', e);
    }
}

export function initPanelClients() {
    document.getElementById('clients-refresh-btn')?.addEventListener('click', () => loadClients());
    const tbody = document.getElementById('clients-tbody');
    document.getElementById('clients-search')?.addEventListener('input', () => filterClients(tbody));
    // Enter/Space on the chevron bubbles to the same toggle as a row click.
    tbody?.addEventListener('click', (ev) => {
        const tr = ev.target.closest('tr.client-row');
        if (!tr) return;
        const name = tr.dataset.serviceName;
        if (!name) return;
        toggleClient(name, tr);
    });
}
