import { state, SSE_BACKOFF_MAX } from './state.js';
import { fmtTime } from './utils.js';
import { loadStatusData } from './api.js';

let onUpdate    = () => {};
let refreshDelay = () => 500;
let openPopover = () => {};
let closePopover = () => {};

// In-flight guard: without it, a ≥2 events/s stream fires onUpdate every
// 500ms regardless of whether the previous round finished — slow endpoints
// (durations over the full table: ~700ms) then pile up server-side (R4
// review A5-F2). A round still running coalesces later triggers into one
// deferred re-run.
let refreshInFlight = false;
let refreshPending = false;

function scheduleRefresh() {
    if (state.sseRefreshTimer) return;
    state.sseRefreshTimer = setTimeout(runScheduledRefresh, refreshDelay());
}

async function runScheduledRefresh() {
    state.sseRefreshTimer = null;
    if (refreshInFlight) {
        refreshPending = true; // coalesce: one re-run after the current round
        return;
    }
    refreshInFlight = true;
    try {
        await onUpdate();
    } finally {
        refreshInFlight = false;
        if (refreshPending) {
            refreshPending = false;
            scheduleRefresh();
        }
    }
}

export function shouldRefreshForSSE(incomingSource, currentSource) {
    // One unified view renders every source, so any event — claude, codex
    // or pool-wide — can move visible numbers. Signature kept for the test
    // suite; both parameters are intentionally ignored now.
    return true;
}

function connectSSE() {
    const es = new EventSource('/api/events');

    es.onopen = () => {
        setStatus(true);
        state.sseBackoff = 1000;
    };

    es.onmessage = e => {
        const incomingSource = e.data || 'claude';
        if (!shouldRefreshForSSE(incomingSource, state.source)) return;
        scheduleRefresh();
    };

    es.onerror = () => {
        setStatus(false);
        es.close();
        clearTimeout(state.sseReconnectTimer);
        state.sseReconnectTimer = setTimeout(connectSSE, state.sseBackoff);
        state.sseBackoff = Math.min(state.sseBackoff * 2, SSE_BACKOFF_MAX);
    };
}

export function setStatus(ok) {
    state.sseConnected = !!ok;
    for (const id of ['status-dot', 'status-dot-m']) {
        const dot = document.getElementById(id);
        if (dot) dot.dataset.state = ok ? 'ok' : 'off';
    }
    const label = document.getElementById('status-label');
    if (label) label.textContent = ok ? 'Live' : 'Offline';
}

function renderStatus(s) {
    const setHealth = (id, ok, good, bad) => {
        const el = document.getElementById(id);
        el.dataset.health = ok == null ? 'unknown' : ok ? 'ok' : 'error';
        el.textContent = ok == null ? 'Unavailable' : ok ? good : bad;
    };
    const count = s?.sse_clients;
    const clients = count == null ? '' : ` · ${count} ${count === 1 ? 'client' : 'clients'}`;
    setHealth('st-sse', state.sseConnected, 'Connected' + clients, 'Disconnected');
    setHealth('st-db', s?.db_ok, 'Connected', 'Error');
    setHealth('st-otel', s?.otel_receiver_listening, 'Listening', 'Not responding');
    setHealth('st-http', s?.otlp_http_receiver_listening, 'Listening', 'Not responding');
    document.getElementById('st-last').textContent = s?.last_update_unix ? fmtTime(s.last_update_unix) : '—';
    for (const [key, port] of [['otel', s?.otel_port], ['http', s?.otlp_http_port], ['web', s?.web_port]]) {
        const id = `st-${key}-endpoint`;
        const el = document.getElementById(id);
        const address = port ? `http://localhost:${port}` : '—';
        if (el.textContent !== address) el.textContent = address;
        document.querySelector(`[data-copy-from="${id}"]`).disabled = !port;
    }
}

async function loadStatus() {
    try {
        renderStatus(await loadStatusData());
    } catch (e) {
        console.error('status:', e);
        renderStatus(null);
    }
}

function openStatusModal(opener) {
    const statusModal = document.getElementById('status-modal');
    openPopover(statusModal, opener);
    loadStatus();
    clearInterval(state.statusTimer);
    state.statusTimer = setInterval(loadStatus, 4000);
}

function closeStatusModal() {
    const statusModal = document.getElementById('status-modal');
    closePopover(statusModal);
    clearInterval(state.statusTimer);
    state.statusTimer = null;
}

function bindStatusModal() {
    for (const id of ['status-btn', 'status-btn-m']) {
        const btn = document.getElementById(id);
        btn?.addEventListener('click', () => openStatusModal(btn));
    }
    document.getElementById('status-close')?.addEventListener('click', closeStatusModal);
}

export function initSSE(opts = {}) {
    onUpdate     = opts.onUpdate || (() => {});
    refreshDelay = opts.refreshDelay || (() => 500);
    openPopover  = opts.openPopover || (() => {});
    closePopover = opts.closePopover || (() => {});

    bindStatusModal();
    connectSSE();
}
