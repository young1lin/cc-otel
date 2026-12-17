// ── Boot and refresh rounds ────────────────────────────────────────────────
import { state, paging, SSE_BACKOFF_MAX } from './js/state.js';
import { toYMD, isValidYMD, rangeToFromTo, fmtTime, fmtNum } from './js/utils.js';
import { initTheme, getModelColor } from './js/theme.js';
import {
    loadDashboardData, loadClientsData, loadRequestsData, loadStatusData, loadHoursData, loadSessionsData,
} from './js/api.js';
import { initSSE } from './js/sse.js';
import {
    initFilters, applyStateFromURL, syncURLFromState, syncRangeNavUIFromState,
    buildDayDropdown, initCustomRangePicker, loadCalendar, rangeDayCount, rangeLabel, earliestDate, selectCalendarDate,
} from './js/filters.js';
import { addDays } from './js/buckets.js';
import { initOverview, renderClientsMini, renderLatestRequests, renderRanking } from './js/overview.js';
import { loadChart, drawChart, stepChartWindow, setChartWindow, resizeChartWindow, sizeChartWindow } from './js/chart-main.js';
import {
    refreshDailyPanel,
    updateDailyViewControls, initPanelDaily, initIntradayBucketDropdown,
} from './js/panel-daily.js';
import { loadClients, initPanelClients } from './js/panel-clients.js';
import { loadSessions } from './js/panel-sessions.js';
import {
    loadRequests, loadDurationStats, loadModelFilter, initPanelRequests,
} from './js/panel-requests.js';
import { loadRate, initPanelRate } from './js/panel-rate.js';
import { initPanelPricing } from './js/panel-pricing.js';
import { initUsageCalendar, initActivity, renderActivity } from './js/usage-calendar.js';
import { initDatabaseImport } from './js/import-db.js';
import { initCodexMigrate } from './js/codex-migrate.js';
import { initCursorImport } from './js/cursor-import.js';
import { beginLatestRequest, invalidateRequestContext } from './js/latest-request.js';
import { activateView, initViews } from './js/panel-tabs.js';
import { enhanceSelect } from './js/select.js';
import { initSidebar } from './js/sidebar.js';
import { initKpiTabs, renderKpis } from './js/kpi-tabs.js';
import { initHistoryNav } from './js/history-nav.js';

// Let the native dialog keep the dashboard inert. Route Escape and outside
// clicks through the same close button so each feature can clean up its job.
function openPopover(dialog, opener = document.activeElement) {
    if (!dialog || dialog.open) return;
    dialog.opener = opener;
    dialog.style.display = '';
    dialog.setAttribute('aria-hidden', 'false');
    dialog.oncancel = event => {
        event.preventDefault();
        dialog.querySelector('.modal-close').click();
    };
    dialog.onclick = event => {
        if (event.target === dialog) dialog.querySelector('.modal-close').click();
    };
    dialog.showModal();
    dialog.querySelector('.modal-body').scrollTop = 0;
}

function closePopover(dialog) {
    if (!dialog?.open) return;
    dialog.close();
    dialog.style.display = 'none';
    dialog.setAttribute('aria-hidden', 'true');
    dialog.opener?.focus({ preventScroll: true });
    dialog.opener = null;
}

// Keep Tab inside the window, including dynamically inserted pricing rows.
document.addEventListener('keydown', event => {
    if (event.key !== 'Tab' || event.defaultPrevented) return;
    const dialog = event.target.closest('dialog[open]');
    if (!dialog) return;
    const controls = [...dialog.querySelectorAll('a[href], button:enabled, input:enabled, select:enabled, summary, [tabindex="0"]')]
        .filter(el => el.tabIndex >= 0 && el.getClientRects().length);
    const first = controls[0];
    const last = controls.at(-1);
    if (!controls.includes(event.target) || event.target === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
    }
});

// ── Unified source (final merge state) ─────────────────────────────────────
// One dashboard for every client. The ?source= URL parameter no longer selects
// anything; old deep links are quietly rewritten to the plain URL.
function applySourceFromURL() {
    const sp = new URLSearchParams(location.search);
    if (sp.has('source')) {
        const url = new URL(location.href);
        url.searchParams.delete('source');
        history.replaceState(null, '', url.toString());
    }
    state.source = 'claude';
}

document.querySelectorAll('.endpoint-copy').forEach(btn => {
    btn.addEventListener('click', async () => {
        const from = btn.getAttribute('data-copy-from');
        const el = from ? document.getElementById(from) : null;
        const text = el?.textContent?.trim() || '';
        if (!text || text === '—') return;
        try {
            await navigator.clipboard.writeText(text);
        } catch {
            // Fallback: selection
            const r = document.createRange();
            r.selectNodeContents(el);
            const sel = window.getSelection();
            sel.removeAllRanges();
            sel.addRange(r);
            if (!document.execCommand('copy')) return;
            sel.removeAllRanges();
        }
        btn.textContent = 'Copied';
        setTimeout(() => (btn.textContent = 'Copy'), 900);
    });
});

// ── Hero tabs + scope line ─────────────────────────────────────────────────
let scope = { nDays: 1, hasPrev: false };

function renderNavCounts() {
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('nav-count-requests', state.dash?.request_count ? fmtNum(state.dash.request_count) : '');
    set('nav-count-sessions', state.counts.sessions ? fmtNum(state.counts.sessions) : '');
    set('nav-count-clients', state.clients.length ? String(state.clients.length) : '');
    set('nav-count-rate', state.chartOrder.length ? String(state.chartOrder.length) : '');
}

function renderScopeLine() {
    renderNavCounts();
    const el = document.getElementById('scope-line');
    if (!el) return;
    const parts = [rangeLabel()];
    if (scope.nDays > 1) parts.push(scope.nDays.toLocaleString('en-US') + ' days');
    if (state.chartOrder.length) parts.push(state.chartOrder.length + ' models');
    if (state.clients.length) parts.push(state.clients.length + ' clients');
    if (scope.hasPrev) parts.push('changes vs the previous ' + scope.nDays + ' days');
    el.textContent = parts.join(' · ');
}

async function loadDashboard() {
    const isCurrent = beginLatestRequest('dashboard');
    try {
        const { from, to } = rangeToFromTo(state.currentRange);
        const nDays = Math.max(1, rangeDayCount());
        const d = await loadDashboardData(from, to);
        if (!isCurrent()) return;
        // Deltas compare with the previous window of the same length; Today and
        // All time have no such window.
        let prev = null;
        let hasPrev = false;
        if (state.currentRange !== 'today' && state.currentRange !== 'all' && isValidYMD(from)) {
            const prevTo = addDays(from, -1);
            const prevFrom = addDays(prevTo, -(nDays - 1));
            try { prev = await loadDashboardData(prevFrom, prevTo); hasPrev = true; } catch (_) { /* delta is optional */ }
        }
        if (!isCurrent()) return;
        scope = { nDays, hasPrev };
        renderKpis({ dash: d, prev, nDays, hasPrev });
        renderScopeLine();
    } catch (e) { if (isCurrent()) console.error('dashboard:', e); }
}

// Sidebar footer: version badge and "Updated HH:mm" from /api/status.
async function loadStatusBadge() {
    try {
        const s = await loadStatusData();
        const version = document.getElementById('app-version');
        // "v0.1.9-5-gb208763-dirty" is too long for the rail; keep it to "0.1.9-5".
        const short = String(s.version || '').replace(/^v/, '').replace(/-dirty$/, '').split('-').slice(0, 2).join('-');
        if (version) version.textContent = 'v' + short;
        state.lastUpdateUnix = Number(s?.last_update_unix) || 0;
        renderUpdated();
    } catch (_) { /* the status dialog reports details */ }
}

/** "Updated 4s ago" / "Updated 12 min ago" / "Updated 14:05"; re-rendered by a cheap timer. */
export function updatedText(unix, now = Date.now()) {
    if (!unix) return 'No data yet';
    const diff = Math.max(0, now / 1000 - unix);
    if (diff < 60) return 'Updated ' + Math.round(diff) + 's ago';
    if (diff < 3600) return 'Updated ' + Math.round(diff / 60) + ' min ago';
    return 'Updated ' + fmtTime(unix).slice(11, 16);
}

function renderUpdated() {
    const updated = document.getElementById('status-updated');
    if (updated) updated.textContent = updatedText(state.lastUpdateUnix);
}

/** model → the service that used it most in the range (the ranking's client tag). */
export function modelClientsFromHours(rows) {
    const tally = new Map();
    // /api/hours answers {data: null} for a range without usage.
    for (const r of Array.isArray(rows) ? rows : []) {
        const key = r.model + '|' + r.service_name;
        const t = tally.get(key) || { model: r.model, service: r.service_name, tokens: 0 };
        t.tokens += Number(r.total_tokens) || 0;
        tally.set(key, t);
    }
    const best = new Map();
    for (const t of tally.values()) {
        const cur = best.get(t.model);
        if (!cur || t.tokens > cur.tokens) best.set(t.model, t.service);
    }
    return best;
}

async function loadOverviewCards() {
    const { from, to } = rangeToFromTo(state.currentRange);
    const isCurrent = beginLatestRequest('overview-cards');
    const [clients, latest] = await Promise.allSettled([
        loadClientsData({ from, to }),
        loadRequestsData({ from, to, page: 1, pageSize: 5 }),
    ]);
    if (!isCurrent()) return;
    state.clients = clients.status === 'fulfilled' ? (clients.value?.data || clients.value || []) : [];
    renderClientsMini(state.clients, state.chartMetric);
    const cap = document.getElementById('latest-cap');
    if (cap) cap.textContent = state.currentRange === 'today' ? 'today' : 'latest in range';
    renderLatestRequests(latest.status === 'fulfilled' ? (latest.value?.data || []) : []);
    renderScopeLine();
    loadRangeExtras();
}

/** Slow decorations that must not delay the cards: the ranking's client tags (/api/hours) and the Sessions count. */
async function loadRangeExtras() {
    const { from, to } = rangeToFromTo(state.currentRange);
    const isCurrent = beginLatestRequest('range-extras');
    const [hours, sessions] = await Promise.allSettled([
        loadHoursData({ from, to }),
        loadSessionsData({ from, to, page: 1, pageSize: 1 }),
    ]);
    if (!isCurrent()) return;
    if (hours.status === 'fulfilled') state.modelClients = modelClientsFromHours(hours.value?.data || hours.value);
    if (sessions.status === 'fulfilled') state.counts.sessions = Number(sessions.value?.total) || 0;
    renderRanking(state.chartBuckets, state.chartMetric, { long: state.chartLong });
    renderScopeLine();
}

// ── Views ──────────────────────────────────────────────────────────────────

function resetPages() {
    paging.daily.page = 1;
    paging.sessions.page = 1;
    paging.requests.page = 1;
}

function refreshPanel(view = state.view) {
    if (view === 'overview') return Promise.allSettled([refreshDailyPanel(), loadOverviewCards()]);
    if (view === 'sessions') return loadSessions();
    if (view === 'requests') return loadRequests();
    if (view === 'rate') return loadRate() ?? Promise.resolve();
    if (view === 'clients') return loadClients();
    return Promise.resolve();
}

let inflightRound = null;

async function loadAll({ live = false } = {}) {
    // A push that lands while a round is still loading adds nothing: the browser
    // allows six connections per host, and a second round would only queue behind
    // the first one's slow queries. Navigation and reloads always start a new round.
    if (live && inflightRound) return inflightRound;
    const round = runRound({ live });
    inflightRound = round;
    round.finally(() => { if (inflightRound === round) inflightRound = null; });
    return round;
}

async function runRound({ live = false } = {}) {
    // A push updates the current context. Only navigation/manual reload should
    // invalidate other requests, such as a newly expanded client detail.
    if (!live) {
        invalidateRequestContext();
        updateDailyViewControls();
    }
    // Awaiting the full round lets the SSE refresh guard (sse.js) coalesce
    // overlapping rounds instead of piling slow queries server-side
    // (R4 review A5-F2).
    const jobs = [];
    if (live) jobs.push(loadDashboard(), loadChart({ live }), refreshPanel());
    // The whole-history calendar only moves on imports and day rollovers. All time
    // starts at its first day, so on a cold start the calendar must land first.
    if (!live) {
        jobs.push(loadStatusBadge());
        const calendar = loadCalendar();
        if (state.currentRange === 'all' && !earliestDate()) { await calendar; } else { jobs.push(calendar); }
        syncRangeNavUIFromState();
        updateDailyViewControls();
        jobs.push(loadDashboard(), loadChart({ live }), refreshPanel());
    }
    return Promise.allSettled(jobs).then(() => { updateDailyViewControls(); renderScopeLine(); });
}

function goToView(view) {
    state.view = view;
    syncURLFromState();
    activateView(view, { notify: false });
    resetPages();
    refreshPanel(view);
}

// ── Local day rollover auto-refresh ─────────────────────────────────────────
function startDayRolloverWatcher() {
    state.lastSeenTodayYMD = toYMD(new Date());
    setInterval(() => {
        const nowYMD = toYMD(new Date());
        if (nowYMD === state.lastSeenTodayYMD) return;
        state.lastSeenTodayYMD = nowYMD;

        // Update Flatpickr maxDate (otherwise the range picker may still cap at yesterday).
        try { state.customRangeFlatpickr?.set?.('maxDate', 'today'); } catch {}

        // Refresh dropdown labels/active highlights.
        try { buildDayDropdown(); syncRangeNavUIFromState(); } catch {}

        // Auto-refresh only when the current view is "today" (or single-day pointing at today).
        const isTodayView =
            state.currentRange === 'today' ||
            (state.currentRange === 'single-day' && !state.selectedDayDate);
        if (isTodayView) {
            // A single-day view pinned to "today" stores the old date in customFrom/customTo;
            // bump it forward so the URL (?range=day&date=...) and the data fetch follow the new day.
            if (state.currentRange === 'single-day') {
                state.customFrom = nowYMD;
                state.customTo = nowYMD;
            }
            // Replace, not push: rollover isn't a user navigation.
            syncURLFromState({ replace: true });
            resetPages();
            loadAll();
        }
    }, 45 * 1000);
}

// ── Boot ───────────────────────────────────────────────────────────────────
const filters = Array.from(document.querySelectorAll('select[data-picker]'), enhanceSelect);
initTheme({
    onThemeChange: () => {
        filters.forEach(picker => picker?.sync());
        document.querySelectorAll('.model-name').forEach(el => {
            el.style.setProperty('--model', getModelColor(el.textContent));
        });
        drawChart();
        if (state.rateChart && state.view === 'rate') loadRate();
        if (state.view === 'overview' && state.dailyDetailView !== 'day') refreshDailyPanel();
        if (state.customRangeFlatpickr && typeof state.customRangeFlatpickr.redraw === 'function') {
            state.customRangeFlatpickr.redraw();
        }
    },
});
initSidebar({
    onChange: () => {
        // The chart re-measures once the 160ms width transition has settled.
        if (state.view === 'overview') setTimeout(() => drawChart(), 170);
    },
});
initFilters({
    onChange: () => loadAll(),
    onResetPages: () => resetPages(),
    onViewChange: (view) => goToView(view),
});
initViews({ onActivate: (view) => goToView(view) });
initKpiTabs({ onChange: () => { drawChart(); renderActivity(); } });
initHistoryNav({ onWindow: (endIdx) => setChartWindow(endIdx), onResize: (s, e) => resizeChartWindow(s, e), onSize: (delta) => sizeChartWindow(delta) });
document.getElementById('win-prev').addEventListener('click', () => stepChartWindow(-1));
document.getElementById('win-next').addEventListener('click', () => stepChartWindow(1));
initOverview({ onRedraw: () => drawChart(), onOpenClients: () => goToView('clients') });
initPanelDaily();
initIntradayBucketDropdown();
initPanelRequests();
initPanelRate();
initPanelClients();
initPanelPricing({ openPopover, closePopover });
initUsageCalendar({ openPopover, closePopover, selectDate: selectCalendarDate, loadCalendar, earliestDate });
initActivity({ selectDate: selectCalendarDate, earliestDate, openCalendar: () => document.getElementById('calendar-btn')?.click() });
initDatabaseImport({
    openPopover,
    closePopover,
    onImported: () => loadAll(),
});
initCustomRangePicker();
initCodexMigrate({ onMigrated: () => loadAll() });
initCursorImport({ onImported: () => loadAll() });
applySourceFromURL();
applyStateFromURL();
activateView(state.view, { notify: false });
document.getElementById('sessions-refresh-btn').addEventListener('click', loadSessions);
loadModelFilter();
loadAll();
initSSE({
    onUpdate: () => loadAll({ live: true }),
    // Coalesce expensive all-history client summaries during sustained traffic.
    refreshDelay: () => state.currentRange === 'all' && state.view === 'clients' ? 5000 : 500,
    openPopover, closePopover,
});
startDayRolloverWatcher();
setInterval(renderUpdated, 30 * 1000);
window.addEventListener('popstate', () => {
    applySourceFromURL(); // rewrites any legacy ?source= link
    applyStateFromURL();
    activateView(state.view, { notify: false });
    resetPages();
    loadAll();
});
