import { state } from './state.js';
import { fmtNum, fmtUSD, fmtMoney, escapeHtml, rangeToFromTo } from './utils.js';
import { longRange } from './buckets.js';

/* ── Usage calendar (day heatmap) ──────────────────────────────────────────
   The same day heatmap lives in two places: the Activity card on the
   Overview page (GitHub-style, following the hero metric tab) and the
   Data › Calendar dialog (larger, with its own metric switch). Pure helpers
   first (tested under Node), then the card and the dialog wiring at the end. */

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const CALENDAR_METRICS = ['cost', 'tokens', 'requests'];

export function metricKey(metric) {
    if (metric === 'cost') return 'cost';
    if (metric === 'reqs' || metric === 'requests') return 'reqs';
    return 'tokens';
}

export function fmtMetricValue(metric, v) {
    const n = Number(v);
    const safe = Number.isFinite(n) ? n : 0;
    const key = metricKey(metric);
    if (key === 'cost') return fmtUSD(safe);
    if (key === 'reqs') return String(Math.round(safe));
    return fmtNum(Math.round(safe));
}

export function formatCalendarHeadline(metric, value, activeDays, from, to) {
    const key = metricKey(metric);
    const suffix = key === 'reqs' ? 'requests' : key;
    const days = Math.max(0, Math.round(Number(activeDays) || 0));
    return `Usage Calendar · avg/day ${fmtMetricValue(key, value)} ${suffix} · active days ${days} · ${from} → ${to}`;
}

export function parseYMDLocal(date) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ''));
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0);
}

export function ymdFromLocalDate(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

export function calendarMetricValue(row, metric) {
    if (row == null || typeof row !== 'object') return 0;
    const key = metricKey(metric);
    if (key === 'cost') {
        const n = Number(row.cost_usd ?? row.cost ?? 0);
        return Number.isFinite(n) ? n : 0;
    }
    if (key === 'reqs') {
        const n = Number(row.request_count ?? row.reqs ?? 0);
        return Number.isFinite(n) ? n : 0;
    }
    const reported = Number(row.total_tokens || 0);
    if (Number.isFinite(reported) && reported > 0) return reported;
    const total = Number(row.input_tokens || 0)
        + Number(row.output_tokens || 0)
        + Number(row.cache_read_tokens || 0)
        + Number(row.cache_creation_tokens || 0);
    return Number.isFinite(total) ? total : 0;
}

/**
 * 0 for no usage, else 1–5. Like GitHub's contribution graph, the bands
 * follow rank rather than magnitude: five bands of equal count over the days
 * with usage, so one heavy day does not wash every other day out. Equal
 * values share a band.
 */
export function calendarIntensityLevel(value, values) {
    const v = Number(value);
    if (!Number.isFinite(v) || v <= 0) return 0;
    const positives = (Array.isArray(values) ? values : [])
        .map(Number)
        .filter(n => Number.isFinite(n) && n > 0)
        .sort((a, b) => a - b);
    const n = positives.length;
    if (!n) return 0;
    let lo = 0;
    let hi = n;
    while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (positives[mid] <= v) lo = mid + 1; else hi = mid;
    }
    return Math.max(1, Math.min(5, Math.ceil((lo / n) * 5)));
}

/** Totals the Activity card shows beside its grid. `rows` are the days in range. */
export function activitySummary(metric, rows, spanDays) {
    const list = Array.isArray(rows) ? rows : [];
    const values = list.map(r => calendarMetricValue(r, metric));
    const activeDays = values.filter(v => v > 0).length;
    const total = values.reduce((sum, v) => sum + v, 0);
    let busiest = { date: '', value: 0 };
    list.forEach((r, i) => {
        if (values[i] > busiest.value) busiest = { date: r.date, value: values[i] };
    });
    return {
        activeDays,
        spanDays: Math.max(activeDays, Math.round(Number(spanDays) || 0)),
        avg: activeDays > 0 ? total / activeDays : 0,
        busiest,
    };
}

export function calendarSpanDays(from, to) {
    const start = parseYMDLocal(from);
    const end = parseYMDLocal(to);
    if (!start || !end || end < start) return 0;
    return Math.round((end - start) / 86400000) + 1;
}

/** Sunday-first columns; leading days before `from` are padding cells. */
export function buildCalendarGrid(days, from, to) {
    const byDate = new Map((days || []).map(d => [d.date, d]));
    const start = parseYMDLocal(from);
    const end = parseYMDLocal(to);
    if (!start || !end || end < start) {
        return { cells: [], weekCount: 0 };
    }

    const gridStart = new Date(start);
    gridStart.setDate(start.getDate() - start.getDay());

    const cells = [];
    const cur = new Date(gridStart);
    let i = 0;
    while (cur <= end) {
        const date = ymdFromLocalDate(cur);
        cells.push({
            date,
            row: cur.getDay(),
            col: Math.floor(i / 7),
            data: byDate.get(date) || null,
            isPadding: cur < start,
        });
        cur.setDate(cur.getDate() + 1);
        i++;
    }
    const weekCount = cells.length ? Math.max(...cells.map(c => c.col)) + 1 : 0;
    return { cells, weekCount };
}

/** One row of cells for windows of ten days or fewer. */
export function buildCalendarStrip(days, from, to) {
    const byDate = new Map((days || []).map(d => [d.date, d]));
    const start = parseYMDLocal(from);
    const end = parseYMDLocal(to);
    if (!start || !end || end < start) return [];

    const cells = [];
    const cur = new Date(start);
    let col = 0;
    while (cur <= end) {
        const date = ymdFromLocalDate(cur);
        cells.push({ date, row: 0, col, data: byDate.get(date) || null, isPadding: false });
        cur.setDate(cur.getDate() + 1);
        col++;
    }
    return cells;
}

export function calendarLayoutMode(weekCount, spanDays = Number.POSITIVE_INFINITY, range = '') {
    // All time is a whole-history overview and always uses the compact,
    // left-aligned grid, however young the history is.
    if (range === 'all') return 'long';
    const span = Number(spanDays);
    if (Number.isFinite(span) && span > 0 && span <= 10) return 'strip';
    const n = Number(weekCount);
    if (!Number.isFinite(n) || n <= 8) return 'short';
    if (n <= 18) return 'medium';
    return 'long';
}

export function calendarMonthLabels(cells, minColGap = 2) {
    // A month label is about two cell tracks wide on compact grids; drop the
    // labels that start closer than minColGap tracks to the last kept one.
    const minGap = Math.max(1, Math.floor(Number(minColGap) || 1));
    const labels = [];
    let lastMonth = '';
    for (const cell of cells || []) {
        if (!cell || cell.isPadding) continue;
        const d = parseYMDLocal(cell.date);
        if (!d) continue;
        const month = d.toLocaleString('en-US', { month: 'short' });
        if (lastMonth === month) continue;
        lastMonth = month;
        if (labels.length && cell.col - labels[labels.length - 1].col < minGap) continue;
        labels.push({ col: cell.col, label: month });
    }
    return labels;
}

export function shortDate(date) {
    const d = parseYMDLocal(date);
    if (!d) return date;
    return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
}

export function weekdayShort(date) {
    const d = parseYMDLocal(date);
    return d ? d.toLocaleString('en-US', { weekday: 'short' }) : '';
}

/** Calendar rows inside [from, to], sorted by date. */
export function calendarRangeRows(rows, from, to) {
    return (Array.isArray(rows) ? rows : [])
        .filter(r => r && r.date >= from && r.date <= to)
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** The card shows one row for ten days or fewer and the 7-row grid beyond. */
export function activityLayoutMode(spanDays) {
    const span = Number(spanDays);
    return Number.isFinite(span) && span > 0 && span <= 10 ? 'strip' : 'grid';
}

/** Native tooltip text for one day: the three metrics and the top model. */
export function calendarCellTitle(row, date) {
    const r = row || {};
    return [
        date,
        `Tokens ${fmtMetricValue('tokens', calendarMetricValue(r, 'tokens'))}`,
        `Cost ${fmtMetricValue('cost', calendarMetricValue(r, 'cost'))}`,
        `Requests ${fmtMetricValue('requests', calendarMetricValue(r, 'requests'))}`,
        `Top ${r.top_model || '—'}`,
    ].join('\n');
}

/** Cell buttons shared by the card and the dialog: level, tooltip, click-to-open. */
function calendarCellsHtml(cells, values, metric) {
    return cells.map(cell => {
        const row = cell.data || { date: cell.date };
        const value = calendarMetricValue(row, metric);
        const level = cell.isPadding ? 0 : calendarIntensityLevel(value, values);
        const cls = 'usage-calendar-cell level-' + level + (cell.data ? ' has-data' : '') + (cell.isPadding ? ' is-padding' : '');
        const label = calendarCellTitle(row, cell.date);
        return `<button type="button" class="${cls}" style="grid-column:${cell.col + 1};grid-row:${cell.row + 1}" data-date="${escapeHtml(cell.date)}" title="${escapeHtml(label)}" aria-label="${escapeHtml(label)}"${cell.isPadding || !cell.data ? ' disabled' : ''}></button>`;
    }).join('');
}

/* ── Activity card (the day heatmap on the Overview page) ───────────────── */

let activity = null;
let activityEarliest = () => '';
let activitySelectDate = () => {};

export function initActivity({ selectDate, earliestDate, openCalendar } = {}) {
    const card = document.getElementById('activity-card');
    if (!card) return null;
    activity = {
        card,
        sub: card.querySelector('#activity-sub'),
        body: card.querySelector('#activity-body'),
        scroll: card.querySelector('#activity-scroll'),
        months: card.querySelector('#activity-months'),
        grid: card.querySelector('#activity-grid'),
        dates: card.querySelector('#activity-dates'),
        stats: card.querySelector('#activity-stats'),
    };
    activitySelectDate = selectDate || (() => {});
    activityEarliest = earliestDate || (() => '');
    card.querySelector('#activity-calendar-btn')?.addEventListener('click', () => (openCalendar || (() => {}))());
    activity.grid.addEventListener('click', (event) => {
        const cell = event.target.closest('.usage-calendar-cell');
        const date = cell?.dataset.date;
        if (!date || !cell.classList.contains('has-data')) return;
        activitySelectDate(date);
    });
    return { render: renderActivity };
}

function activityStatsHtml(metric, summary) {
    const money = metricKey(metric) === 'cost';
    // Summary amounts show cents; the request log keeps fmtUSD's four decimals.
    const amount = (v) => (money ? '<span class="cost-val">' + fmtMoney(v) + '</span>' : fmtMetricValue(metric, v));
    const d = summary.busiest.date ? parseYMDLocal(summary.busiest.date) : null;
    const busiest = d
        ? d.toLocaleString('en-US', { month: 'short', day: 'numeric' }) + ' · ' + amount(summary.busiest.value)
        : '—';
    return '<div><span class="al">Active days</span><span class="av">' + summary.activeDays + ' / ' + summary.spanDays + '</span></div>'
        + '<div><span class="al">Avg / active day</span><span class="av">' + amount(summary.avg) + '</span></div>'
        + '<div><span class="al">Busiest day</span><span class="av">' + busiest + '</span></div>';
}

/** Redraw the Activity card from `state.calendar` for the current range and metric. */
export function renderActivity() {
    if (!activity) return;
    const rows = state.calendar;
    if (!Array.isArray(rows)) {
        activity.card.hidden = true;
        return;
    }
    activity.card.hidden = false;
    const { from, to } = rangeToFromTo(state.currentRange);
    const gridFrom = state.currentRange === 'all' ? (activityEarliest() || from) : from;
    const metric = CALENDAR_METRICS.includes(state.chartMetric) ? state.chartMetric : 'tokens';
    const inRange = calendarRangeRows(rows, gridFrom, to);
    const values = inRange.map(r => calendarMetricValue(r, metric));
    const spanDays = calendarSpanDays(gridFrom, to);
    const mode = activityLayoutMode(spanDays);
    const cells = mode === 'strip' ? buildCalendarStrip(rows, gridFrom, to) : buildCalendarGrid(rows, gridFrom, to).cells;
    const cols = mode === 'strip' ? cells.length : Math.max(1, Math.ceil(cells.length / 7));

    activity.body.classList.toggle('usage-calendar-body-strip', mode === 'strip');
    activity.grid.classList.toggle('usage-calendar-grid-strip', mode === 'strip');
    activity.card.dataset.metric = metric;
    activity.sub.textContent = longRange(gridFrom, to) + ' · by day · click a day to open it';
    const columns = `repeat(${Math.max(cols, 1)}, var(--usage-cell-size))`;
    activity.months.style.gridTemplateColumns = columns;
    activity.months.innerHTML = mode === 'strip'
        ? cells.map(cell => `<span style="grid-column:${cell.col + 1}">${escapeHtml(weekdayShort(cell.date))}</span>`).join('')
        : calendarMonthLabels(cells, 2).map(m => `<span style="grid-column:${m.col + 1}">${escapeHtml(m.label)}</span>`).join('');
    activity.dates.classList.toggle('usage-calendar-dates-strip', mode === 'strip');
    if (mode === 'strip') {
        activity.dates.style.gridTemplateColumns = columns;
        activity.dates.innerHTML = cells
            .map(cell => `<span style="grid-column:${cell.col + 1}">${escapeHtml(shortDate(cell.date))}</span>`)
            .join('');
    } else {
        activity.dates.style.gridTemplateColumns = '';
        activity.dates.innerHTML = '';
    }
    activity.grid.innerHTML = calendarCellsHtml(cells, values, metric);
    activity.stats.innerHTML = activityStatsHtml(metric, activitySummary(metric, inRange, spanDays));
    // A long history scrolls sideways; keep the latest weeks in view.
    activity.scroll.scrollLeft = activity.scroll.scrollWidth;
}

/* ── Dialog ──────────────────────────────────────────────────────────────── */

export function initUsageCalendar({ openPopover, closePopover, selectDate, loadCalendar, earliestDate }) {
    const btn = document.getElementById('calendar-btn');
    const dialog = document.getElementById('calendar-modal');
    if (!btn || !dialog) return;

    const gridEl = dialog.querySelector('#usage-calendar-grid');
    const monthEl = dialog.querySelector('#usage-calendar-months');
    const datesEl = dialog.querySelector('#usage-calendar-dates');
    const headlineEl = dialog.querySelector('#usage-calendar-headline');
    const bodyEl = dialog.querySelector('.usage-calendar-body');
    const scrollEl = dialog.querySelector('.usage-calendar-scroll');
    const metricBar = dialog.querySelector('#calendar-metric');
    let metric = 'tokens';

    const activeMetricBtn = () => metricBar?.querySelector('[aria-pressed="true"]');

    function render() {
        const rows = state.calendar || [];
        const { from, to } = rangeToFromTo(state.currentRange);
        const gridFrom = state.currentRange === 'all' ? (earliestDate() || from) : from;
        const inRange = calendarRangeRows(rows, gridFrom, to);
        const values = inRange.map(r => calendarMetricValue(r, metric));
        const total = values.reduce((sum, v) => sum + v, 0);
        const activeDays = values.filter(v => v > 0).length;
        const avg = activeDays > 0 ? total / activeDays : 0;

        const grid = buildCalendarGrid(rows, gridFrom, to);
        const mode = calendarLayoutMode(grid.weekCount, calendarSpanDays(gridFrom, to), state.currentRange);
        const renderCells = mode === 'strip' ? buildCalendarStrip(rows, gridFrom, to) : grid.cells;
        const renderCols = mode === 'strip' ? renderCells.length : grid.weekCount;

        for (const m of ['strip', 'short', 'medium', 'long']) {
            bodyEl?.classList.toggle('usage-calendar-body-' + m, mode === m);
            gridEl.classList.toggle('usage-calendar-grid-' + m, mode === m);
        }
        // Long grids take the cell size that fills the dialog (13–26 px); the
        // shorter modes keep their fixed tracks.
        bodyEl?.style.removeProperty('--usage-cell-size');
        if (mode === 'long' && bodyEl && scrollEl) {
            const gap = 3;
            const avail = scrollEl.clientWidth || 0;
            const size = Math.max(13, Math.min(26, Math.floor((avail - (renderCols - 1) * gap) / Math.max(renderCols, 1))));
            bodyEl.style.setProperty('--usage-cell-size', size + 'px');
        }
        const columns = `repeat(${Math.max(renderCols, 1)}, var(--usage-cell-size, 12px))`;
        gridEl.style.gridTemplateColumns = columns;
        gridEl.dataset.metric = metric;
        dialog.dataset.metric = metric;

        headlineEl.textContent = formatCalendarHeadline(metric, avg, activeDays, gridFrom, to);

        monthEl.style.gridTemplateColumns = columns;
        monthEl.innerHTML = mode === 'strip'
            ? renderCells.map(cell => `<span style="grid-column:${cell.col + 1}">${escapeHtml(weekdayShort(cell.date))}</span>`).join('')
            // 'short' grids have 30px tracks and fit adjacent month labels;
            // 'medium' (22px) and 'long' (13px) tracks need one spare column.
            : calendarMonthLabels(grid.cells, mode === 'short' ? 1 : 2)
                .map(m => `<span style="grid-column:${m.col + 1}">${escapeHtml(m.label)}</span>`).join('');

        datesEl.classList.toggle('usage-calendar-dates-strip', mode === 'strip');
        if (mode === 'strip') {
            datesEl.style.gridTemplateColumns = columns;
            datesEl.innerHTML = renderCells
                .map(cell => `<span style="grid-column:${cell.col + 1}">${escapeHtml(shortDate(cell.date))}</span>`)
                .join('');
        } else {
            datesEl.style.gridTemplateColumns = '';
            datesEl.innerHTML = `<span>${escapeHtml(gridFrom)}</span><span>${escapeHtml(to)}</span>`;
        }

        gridEl.innerHTML = calendarCellsHtml(renderCells, values, metric);
    }

    async function open() {
        metric = CALENDAR_METRICS.includes(state.chartMetric) ? state.chartMetric : 'tokens';
        activeMetricBtn()?.setAttribute('aria-pressed', 'false');
        metricBar?.querySelector(`[data-metric="${metric}"]`)?.setAttribute('aria-pressed', 'true');
        openPopover(dialog, btn);
        if (!(state.calendar || []).length && loadCalendar) await loadCalendar();
        render();
    }

    btn.addEventListener('click', open);
    dialog.querySelector('#calendar-close')?.addEventListener('click', () => closePopover(dialog));
    dialog.querySelector('#calendar-done')?.addEventListener('click', () => closePopover(dialog));
    metricBar?.addEventListener('click', (event) => {
        const button = event.target.closest('[data-metric]');
        if (!button || button.dataset.metric === metric) return;
        metric = button.dataset.metric;
        metricBar.querySelectorAll('[data-metric]').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
        render();
    });
    gridEl.addEventListener('click', (event) => {
        const cell = event.target.closest('.usage-calendar-cell:not(.is-padding)');
        const date = cell?.dataset.date;
        if (!date || !cell.classList.contains('has-data')) return;
        closePopover(dialog);
        selectDate(date);
    });
    return { render };
}
