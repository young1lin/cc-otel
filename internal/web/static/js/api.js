// Thin wrappers around every /api/* endpoint. The only place fetch() is called.
// All endpoints serve the unified pool — every client, Codex included. The
// /api/codex/* mirrors stay available for external scripts; only the
// one-click history migration UI (/api/codex/migrate) is still dashboard-used.

// All loaders hit the generic endpoints: the unified pool serves every
// client (Codex included). The /api/codex/* mirror endpoints remain for
// external scripts and legacy deep links only — the dashboard never routes
// to them anymore.
function apiPath(name) {
    return '/api/' + name;
}

async function responseError(res) {
    let body = null;
    try { body = await res.json(); } catch {}
    const err = new Error(body?.error?.message || `HTTP ${res.status}`);
    err.code = body?.error?.code || 'http_error';
    err.status = res.status;
    err.details = body?.error?.details || null;
    return err;
}

async function fetchJSON(url) {
    const res = await fetch(url);
    if (!res.ok) {
        throw await responseError(res);
    }
    return res.json();
}

// Body-capable helper for POST/DELETE-with-body endpoints. When `body` is null
// (e.g. DELETE) no Content-Type / body is sent. 204 is treated as "no content".
async function sendJSON(url, method, body) {
    const res = await fetch(url, {
        method,
        headers: body == null ? undefined : { 'Content-Type': 'application/json' },
        body: body == null ? undefined : JSON.stringify(body),
    });
    if (!res.ok) {
        throw await responseError(res);
    }
    return res.status === 204 ? null : res.json();
}

function qs(params) {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
    }
    const s = sp.toString();
    return s ? '?' + s : '';
}

export { fetchJSON, sendJSON };

export const loadStatusData = () => fetchJSON('/api/status');

export const loadDashboardData = (from, to) =>
    fetchJSON(apiPath('dashboard') + qs({ from, to }));

// Per-client (service_name) token accounting and hour-of-day buckets —
// both serve the FULL unified pool (Codex rows included).
export const loadClientsData = ({ from, to }) =>
    fetchJSON('/api/clients' + qs({ from, to }));

// Drill-down for one client's expandable row: per-model aggregates for the
// SAME range as the parent table (qs/URLSearchParams percent-encodes the
// service name). Lazy-loaded on click, never prefetched.
export const loadClientModelsData = ({ serviceName, from, to }) =>
    fetchJSON('/api/clients/models' + qs({ service_name: serviceName, from, to }));

export const loadHoursData = ({ from, to }) =>
    fetchJSON('/api/hours' + qs({ from, to }));

export const loadDailyData = ({ from, to, page = 1, pageSize = 20, granularity = 'day' } = {}) =>
    fetchJSON(apiPath('daily') + qs({ from, to, page, page_size: pageSize, granularity }));

export const loadCalendarData = ({ from, to }) =>
    fetchJSON(apiPath('calendar') + qs({ from, to }));

// No loadHourlyData: /api/hourly never had a /api/codex mirror and the
// export had no callers even on main. Removed in R5 review (A5-F6);
// Hour-of-Day loads through loadHoursData below.

export const loadIntradayData = ({ from, to, bucket = 30, model = '' } = {}) =>
    fetchJSON(apiPath('intraday') + qs({ from, to, bucket, model }));

// Rate-over-time is Claude-only (no Codex mirror), so it always hits /api/rate.
export const loadRateData = ({ from, to, bucket = 30, model = '' } = {}) =>
    fetchJSON('/api/rate' + qs({ from, to, bucket, model }));

// Latest 1-minute throughput for a session's most recent active window (Claude only).
export const loadSessionRateData = (sessionId) =>
    fetchJSON('/api/session/rate' + qs({ session_id: sessionId }));

export const loadSessionsData = ({ from, to, page = 1, pageSize = 20 }) =>
    fetchJSON(apiPath('sessions') + qs({ from, to, page, page_size: pageSize }));

export const loadRequestsData = ({ from, to, page = 1, pageSize = 20, model = '' }) =>
    fetchJSON(apiPath('requests') + qs({ from, to, page, page_size: pageSize, model }));

export const loadDurationsData = ({ from, to, model = '' }) =>
    fetchJSON(apiPath('durations') + qs({ from, to, model }));

export const loadModelsData = () => fetchJSON(apiPath('models'));

// AllClient migration: GET polls the job snapshot (per-table preview and
// progress); POST starts the idempotent one-click Codex history migration.
export const loadCodexMigrateStatus = () => fetchJSON('/api/codex/migrate');
export const startCodexMigrate = () => sendJSON('/api/codex/migrate', 'POST', {});

export const loadCursorImportStatus = () => fetchJSON('/api/cursor/import');

// Multipart POST: the browser sets the Content-Type boundary itself, so the
// fetch init deliberately carries no headers.
export async function startCursorImport(formData) {
    const res = await fetch('/api/cursor/import', { method: 'POST', body: formData });
    if (!res.ok) {
        throw await responseError(res);
    }
    return res.status === 204 ? null : res.json();
}

// Read-only preview of the same parse (what an import would add vs fold).
// Same multipart shape as the real start, so the card reuses one FormData.
export async function dryRunCursorImport(formData) {
    const res = await fetch('/api/cursor/import/dry-run', { method: 'POST', body: formData });
    if (!res.ok) {
        throw await responseError(res);
    }
    return res.json();
}

// Pricing Table admin (manual entry CRUD + OpenRouter suggest + recompute).
// The wire unit is USD/Mtok; the backend converts to/from USD/token.
export const loadPricingPage = ({ q = '', source = '', page = 1, pageSize = 50 } = {}) =>
    fetchJSON('/api/pricing' + qs({ q, source, page, page_size: pageSize }));
export const upsertPricing = (entry) => sendJSON('/api/pricing', 'POST', entry);
export const deletePricing = (model) =>
    sendJSON('/api/pricing?model=' + encodeURIComponent(model), 'DELETE', null);
export const suggestPricing = (model) =>
    fetchJSON('/api/pricing/suggest' + qs({ model }));
export const startRecompute = () => sendJSON('/api/pricing/recompute', 'POST', {});
export const recomputeStatus = () => fetchJSON('/api/pricing/recompute');

export function uploadDatabase(file, { onProgress = () => {}, signal } = {}) {
    return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        const form = new FormData();
        form.append('file', file, file.name);
        xhr.open('POST', '/api/import/inspect');
        xhr.responseType = 'json';
        xhr.upload.onprogress = (event) => {
            if (event.lengthComputable) onProgress(event.loaded, event.total);
        };
        xhr.onerror = () => reject(Object.assign(new Error('Upload failed'), { code: 'network_error' }));
        xhr.onabort = () => reject(Object.assign(new Error('Upload cancelled'), { code: 'upload_cancelled' }));
        xhr.onload = () => {
            const body = xhr.response || {};
            if (xhr.status >= 200 && xhr.status < 300) {
                resolve(body);
                return;
            }
            reject(Object.assign(
                new Error(body?.error?.message || `HTTP ${xhr.status}`),
                { code: body?.error?.code || 'http_error', status: xhr.status },
            ));
        };
        const abort = () => xhr.abort();
        signal?.addEventListener('abort', abort, { once: true });
        xhr.onloadend = () => signal?.removeEventListener('abort', abort);
        xhr.send(form);
    });
}

export const loadDatabaseImportStatus = (jobID = '') =>
    fetchJSON('/api/import/status' + qs({ job_id: jobID }));

export const startDatabaseImport = (jobID) =>
    sendJSON('/api/import/start', 'POST', { job_id: jobID });

export const deleteDatabaseImport = (jobID) =>
    sendJSON('/api/import' + qs({ job_id: jobID }), 'DELETE', null);

// The overview, day table and calendar share the same grouped rows. Keep
// only this refresh round, so live updates and explicit refreshes see new data.
const usageRequests = new Map();

export function resetUsageRows() {
    usageRequests.clear();
}

export function loadUsageRows(from, to, granularity = 'day') {
    const key = [from, to, granularity].join('/');
    if (!usageRequests.has(key)) {
        const task = readUsagePages(from, to, granularity);
        usageRequests.set(key, task);
        task.catch(() => {
            if (usageRequests.get(key) === task) usageRequests.delete(key);
        });
    }
    return usageRequests.get(key);
}

async function readUsagePages(from, to, granularity) {
    const rows = [];
    for (let page = 1; ; page++) {
        const result = await loadDailyData({ from, to, page, pageSize: 2000, granularity });
        const batch = Array.isArray(result) ? result : result.data || [];
        rows.push(...batch);
        if (!batch.length || !(rows.length < result.total)) return rows;
    }
}
