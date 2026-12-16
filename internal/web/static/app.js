// ── State ──────────────────────────────────────────────────────────────────
import { state, paging, SSE_BACKOFF_MAX } from './js/state.js';
import {
    fmtNum, fmtUSD, fmtPct, fmtTokens, fmtTime,
    escapeHtml, truncate, formatUserCell,
    toYMD, getTodayYMD, isValidYMD, rangeToFromTo,
} from './js/utils.js';
import {
    initTheme, applyTheme, chartColors,
    getModelColor, getModelFamily, hashModelName, mixHex,
} from './js/theme.js';
import {
    loadStatusData, loadDashboardData,
    loadSessionsData, loadRequestsData, loadDurationsData, loadModelsData,
} from './js/api.js';
import { initSSE } from './js/sse.js';
import {
    initFilters, applyStateFromURL, syncURLFromState,
    syncRangeNavUIFromState, buildDayDropdown, resetToToday,
    initCustomRangePicker,
} from './js/filters.js';
import { initBreakdownModal } from './js/breakdown.js';
import { loadInsights, setInsightsVisible, initInsightsModal } from './js/insights.js';
import { initOverview, syncLayout } from './js/overview.js';
import { loadChart, selectMainModel } from './js/chart-main.js';
import {
    refreshDailyPanel,
    setDailyDetailView, updateDailyViewControls, initPanelDaily, initIntradayBucketDropdown,
} from './js/panel-daily.js';
import { loadClients, initPanelClients } from './js/panel-clients.js';
import { loadSessions } from './js/panel-sessions.js';
import {
    loadRequests, loadDurationStats, loadModelFilter, initPanelRequests,
} from './js/panel-requests.js';
import { loadRate, initPanelRate } from './js/panel-rate.js';
import { initPanelPricing } from './js/panel-pricing.js';
import { initDatabaseImport } from './js/import-db.js';
import { initCodexMigrate } from './js/codex-migrate.js';
import { initCursorImport } from './js/cursor-import.js';
import { renderPagination } from './js/pagination.js';
import { beginLatestRequest, invalidateRequestContext } from './js/latest-request.js';
import { activatePanel } from './js/panel-tabs.js';
import { enhanceSelect } from './js/select.js';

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
// One dashboard for every client, Codex included: the generic endpoints read
// the full unified pool and rows are attributed by the Request Log Source
// column / the Clients panel. The ?source= URL parameter no longer selects
// a tab (there is none); old deep links are quietly rewritten to the plain
// URL so bookmarks keep working.
function applySourceFromURL() {
    const sp = new URLSearchParams(location.search);
    if (sp.has('source')) {
        const url = new URL(location.href);
        url.searchParams.delete('source');
        history.replaceState(null, '', url.toString());
    }
    state.source = 'claude';
}

function syncSourceTabsUI() {
    // All views are Claude-shaped (three input columns); nothing to hide.
    document.querySelectorAll('.col-cache-create').forEach(el => {
        el.style.display = '';
    });
    document.querySelectorAll('.th-group').forEach(el => {
        if (el.textContent.trim() === 'Input') {
            el.setAttribute('colspan', '3');
        }
    });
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

// ── KPI breakdown modal owned by js/breakdown.js (initBreakdownModal in boot) ─

// ── Dashboard cards ─────────────────────────────────────────────────────────
async function loadDashboard() {
    const isCurrent = beginLatestRequest('dashboard');
    try {
        const { from, to } = rangeToFromTo(state.currentRange);
        const d = await loadDashboardData(from, to);
        if (!isCurrent()) return;
        document.getElementById('h-cost').textContent   = '$' + (d.total_cost_usd ?? 0).toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 });
        document.getElementById('h-input').textContent  = fmtNum(d.total_input_tokens);
        document.getElementById('h-output').textContent = fmtNum(d.total_output_tokens);
        document.getElementById('h-cache').textContent  = ((d.cache_hit_rate ?? 0) * 100).toFixed(1) + '%';
        document.getElementById('h-reqs').textContent   = (d.request_count ?? 0).toLocaleString('en-US');
        // For multi-day ranges, show quick insights (Avg/day + Top models).
        if (from && to && from !== to) {
            await loadInsights(from, to);
        } else {
            setInsightsVisible(false);
        }
    } catch (e) { if (isCurrent()) console.error('dashboard:', e); }
}



// ── Daily detail table ─────────────────────────────────────────────────────


function resetPages() {
    paging.daily.page = 1;
    paging.sessions.page = 1;
    paging.requests.page = 1;
}
function activePanelName() {
    return document.querySelector('.panel.active')?.id?.replace(/^panel-/, '') || 'daily';
}

function refreshPanel(panel = activePanelName()) {
    if (panel === 'daily') return refreshDailyPanel();
    else if (panel === 'sessions') return loadSessions();
    else if (panel === 'requests') return loadRequests();
    else if (panel === 'rate') return loadRate() ?? Promise.resolve();
    else if (panel === 'clients') return loadClients();
    return Promise.resolve();
}

function loadAll({ live = false } = {}) {
    // A push updates the current context. Only navigation/manual reload should
    // invalidate other requests, such as a newly expanded client detail.
    if (!live) {
        invalidateRequestContext();
        state.insightsReqId++;
        updateDailyViewControls();
    }
    // Awaiting the full round lets the SSE refresh guard (sse.js) coalesce
    // overlapping rounds instead of piling slow queries server-side
    // (R4 review A5-F2).
    return Promise.allSettled([loadChart({ live }), loadDashboard(), refreshPanel()]);
}

function selectCalendarDate(date) {
    if (!isValidYMD(date)) return;
    state.currentRange = 'single-day';
    state.customFrom = date;
    state.customTo = date;
    state.selectedDayDate = date === getTodayYMD() ? '' : date;
    state.chartGranularity = 'day';
    if (state.customRangeFlatpickr) {
        try { state.customRangeFlatpickr.setDate([date, date], false); } catch (_) {}
    }
    const crw = document.getElementById('custom-range-wrap');
    if (crw) crw.classList.remove('is-active');
    syncRangeNavUIFromState();
    buildDayDropdown();
    syncURLFromState();
    resetPages();
    loadAll();
}

// ── Local day rollover auto-refresh ─────────────────────────────────────────
let lastSeenTodayYMD = null;
function startDayRolloverWatcher() {
    lastSeenTodayYMD = toYMD(new Date());
    setInterval(() => {
        const nowYMD = toYMD(new Date());
        if (nowYMD === lastSeenTodayYMD) return;
        lastSeenTodayYMD = nowYMD;

        // Update Flatpickr maxDate (otherwise the range picker may still cap at yesterday).
        try { state.customRangeFlatpickr?.set?.('maxDate', 'today'); } catch {}

        // Refresh dropdown labels/active highlights.
        try { buildDayDropdown(); } catch {}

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
        if (state.mainChart) loadChart({ resize: true });
        if (state.rateChart && document.querySelector('.panel.active')?.id === 'panel-rate') loadRate();
        if (activePanelName() === 'daily' && state.dailyDetailView !== 'day') refreshDailyPanel();
        if (state.customRangeFlatpickr && typeof state.customRangeFlatpickr.redraw === 'function') {
            state.customRangeFlatpickr.redraw();
        }
    },
});
initFilters({
    onChange: () => loadAll(),
    onMetricChange: () => {
        loadChart({ resize: true });
        loadDashboard();
        if (activePanelName() === 'daily') refreshDailyPanel();
    },
    onResetPages: () => resetPages(),
    onPanelChange: (panel) => refreshPanel(panel),
});
initBreakdownModal({ openPopover, closePopover });
initInsightsModal({ openPopover, closePopover, onSelectDate: selectCalendarDate });
initPanelDaily();
initIntradayBucketDropdown();
initPanelRequests();
initPanelRate();
initPanelClients();
initPanelPricing({ openPopover, closePopover });
initDatabaseImport({
    openPopover,
    closePopover,
    onImported: () => loadAll(),
});
initCustomRangePicker();
initCodexMigrate({ onMigrated: () => loadAll() });
initCursorImport({ onImported: () => loadAll() });
applySourceFromURL();
syncSourceTabsUI();
applyStateFromURL();
initOverview({
    openPopover, closePopover,
    onModel: selectMainModel,
    onLayout: () => {
        syncURLFromState({ replace: true });
        loadChart({ resize: true });
    },
});
document.getElementById('sessions-refresh-btn').addEventListener('click', loadSessions);
loadModelFilter();
loadAll();
initSSE({
    onUpdate: () => loadAll({ live: true }),
    // Coalesce expensive all-history client summaries during sustained traffic.
    refreshDelay: () => state.currentRange === 'all' && activePanelName() === 'clients' ? 5000 : 500,
    openPopover, closePopover,
});
startDayRolloverWatcher();
window.addEventListener('popstate', () => {
    applySourceFromURL(); // rewrites any legacy ?source= link
    syncSourceTabsUI();
    applyStateFromURL();
    syncLayout();
    loadAll();
});

// Panel-level event listeners are wired by initPanelDaily() / initPanelRequests().
