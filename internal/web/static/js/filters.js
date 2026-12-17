// Scope controls: the Today menu, the preset segment, the Flatpickr custom
// range (with cost heat marks and a months overview) and the chart grain.
// URL state (?range=, ?from=&to=, ?date=, ?granularity=, ?view=) lives here too.
import { state } from './state.js';
import { toYMD, getTodayYMD, isValidYMD, fmtMoney, rangeToFromTo } from './utils.js';
import { renderActivity } from './usage-calendar.js';
import { dayCount, shortDate, monthKey, nextMonthKey, monthIndex, monthLabel, monthTitle, monthEnd, addDays } from './buckets.js';
import { syncGranularityButtons } from './granularity.js';
import { loadCalendarData } from './api.js';

const GRAINS = new Set(['day', 'week', 'month']);
const VIEWS = new Set(['overview', 'sessions', 'requests', 'clients', 'rate']);
// Ranges shorter than this only have a Day grain.
export const LONG_RANGE_DAYS = 60;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

let onChange = () => {};
let onResetPages = () => {};
let onViewChange = () => {};

const dayDropdownBtn = () => document.getElementById('day-dropdown-btn');
const dayDropdown = () => document.getElementById('day-dropdown');

/* ── Calendar data (one request, whole history) ──────────────────────────── */

let calendarRows = [];
let calendarByDate = new Map();
let monthCosts = new Map();
let heatThresholds = [0, 0, 0];

/** Cost quartiles among days with spend: under q1 → level 1 … above q3 → level 4. */
export function heatLevels(costs) {
    const sorted = costs.filter((c) => c > 0).sort((a, b) => a - b);
    if (!sorted.length) return { thresholds: [0, 0, 0], max: 0 };
    const q = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
    return { thresholds: [q(0.25), q(0.5), q(0.75)], max: sorted[sorted.length - 1] };
}

export function setCalendarData(rows) {
    calendarRows = Array.isArray(rows) ? rows : [];
    calendarByDate = new Map(calendarRows.map((r) => [r.date, r]));
    monthCosts = new Map();
    for (const r of calendarRows) {
        const k = monthKey(r.date);
        monthCosts.set(k, (monthCosts.get(k) || 0) + (Number(r.cost_usd) || 0));
    }
    const levels = heatLevels(calendarRows.map((r) => Number(r.cost_usd) || 0));
    heatThresholds = levels.thresholds;
    state.calendar = calendarRows;
    buildDayDropdown();
    redrawCalendar();
    // All time only has a length once the calendar is here: the grain switch and the
    // grain itself depend on it, so re-sync the range controls wherever the data lands.
    syncRangeNavUIFromState();
    renderActivity();
}

export function earliestDate() {
    return calendarRows.length ? calendarRows[0].date : '';
}

/* ── Range helpers ───────────────────────────────────────────────────────── */

/** Calendar days the current range spans (approximate for All time until data arrives). */
export function rangeDayCount() {
    const { from, to } = rangeToFromTo(state.currentRange);
    if (state.currentRange === 'all') {
        const first = earliestDate();
        return first ? dayCount(first, to) : 0;
    }
    return isValidYMD(from) && isValidYMD(to) ? dayCount(from, to) : 1;
}

export function rangeLabel() {
    const { from, to } = rangeToFromTo(state.currentRange);
    const sameYear = from.slice(0, 4) === to.slice(0, 4);
    if (state.currentRange === 'all') {
        const first = earliestDate();
        if (!first) return 'No data yet';
        return (first.slice(0, 4) === to.slice(0, 4) ? shortDate(first) : shortDate(first) + ', ' + first.slice(0, 4)) + ' – ' + shortDate(to) + ', ' + to.slice(0, 4);
    }
    if (from === to) return shortDate(from) + ', ' + from.slice(0, 4);
    return (sameYear ? shortDate(from) : shortDate(from) + ', ' + from.slice(0, 4)) + ' – ' + shortDate(to) + ', ' + to.slice(0, 4);
}

/** Grain actually used by the chart: Day under LONG_RANGE_DAYS, else the chosen one or Month. */
export function effectiveGrain() {
    if (rangeDayCount() < LONG_RANGE_DAYS) return 'day';
    return GRAINS.has(state.chartGranularity) ? state.chartGranularity : 'month';
}

/* ── Today menu ──────────────────────────────────────────────────────────── */

export function dayMenuLabel(dateStr) {
    const today = getTodayYMD();
    if (dateStr === today) return 'Today';
    const yesterday = toYMD(new Date(Date.now() - 86400000));
    if (dateStr === yesterday) return 'Yesterday';
    return WEEKDAYS[new Date(dateStr + 'T12:00:00').getDay()];
}

export function buildDayDropdown() {
    const menu = dayDropdown();
    if (!menu) return;
    const selected = state.currentRange === 'single-day' ? state.customFrom : state.currentRange === 'today' ? getTodayYMD() : '';
    menu.innerHTML = '';
    const today = new Date();
    for (let i = 0; i < 7; i++) {
        const d = new Date(today);
        d.setDate(d.getDate() - i);
        const dateStr = toYMD(d);
        const cost = Number(calendarByDate.get(dateStr)?.cost_usd) || 0;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'mi';
        btn.setAttribute('role', 'menuitem');
        btn.setAttribute('aria-current', String(dateStr === selected));
        btn.innerHTML = '<span class="ck" aria-hidden="true">✓</span>'
            + '<span>' + dayMenuLabel(dateStr) + '</span>'
            + '<span class="md">' + shortDate(dateStr) + (dateStr.slice(0, 4) !== getTodayYMD().slice(0, 4) ? ', ' + dateStr.slice(0, 4) : '') + '</span>'
            + '<span class="mc">' + (calendarByDate.has(dateStr) ? fmtMoney(cost) : '') + '</span>';
        btn.dataset.date = dateStr;
        btn.addEventListener('click', () => {
            closeDayMenu();
            selectCalendarDate(dateStr);
        });
        menu.appendChild(btn);
    }
}

function menuItems() {
    return [...dayDropdown().querySelectorAll('.mi')];
}

export function openDayMenu() {
    const btn = dayDropdownBtn();
    const menu = dayDropdown();
    if (!btn || !menu) return;
    buildDayDropdown();
    menu.hidden = false;
    btn.setAttribute('aria-expanded', 'true');
    (menu.querySelector('[aria-current="true"]') || menu.querySelector('.mi'))?.focus();
}

export function closeDayMenu({ focusBtn = true } = {}) {
    const btn = dayDropdownBtn();
    const menu = dayDropdown();
    if (!btn || !menu || menu.hidden) return;
    menu.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    if (focusBtn) btn.focus();
}

function initDayMenu() {
    const btn = dayDropdownBtn();
    const menu = dayDropdown();
    if (!btn || !menu) return;
    btn.addEventListener('click', () => (menu.hidden ? openDayMenu() : closeDayMenu({ focusBtn: false })));
    document.addEventListener('click', (e) => {
        if (!menu.hidden && !e.target.closest('#day-pop-wrap')) closeDayMenu({ focusBtn: false });
    });
    menu.addEventListener('keydown', (e) => {
        const items = menuItems();
        const index = items.indexOf(document.activeElement);
        if (e.key === 'Escape') {
            e.preventDefault();
            closeDayMenu();
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const next = e.key === 'ArrowDown' ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
            items[next]?.focus();
        } else if (e.key === 'Home' || e.key === 'End') {
            e.preventDefault();
            (e.key === 'Home' ? items[0] : items.at(-1))?.focus();
        } else if (e.key === 'Tab') {
            closeDayMenu({ focusBtn: false });
        }
    });
}

export function selectCalendarDate(date) {
    if (!isValidYMD(date)) return;
    state.currentRange = 'single-day';
    state.customFrom = date;
    state.customTo = date;
    state.selectedDayDate = date === getTodayYMD() ? '' : date;
    state.chartGranularity = '';
    state.chartWin = null;
    if (state.customRangeFlatpickr) {
        try { state.customRangeFlatpickr.setDate([date, date], false); } catch (_) {}
    }
    syncRangeNavUIFromState();
    buildDayDropdown();
    syncURLFromState();
    onResetPages();
    onChange();
}

export function resetToToday() {
    state.currentRange = 'today';
    state.customFrom = '';
    state.customTo = '';
    state.selectedDayDate = '';
    state.chartGranularity = '';
    state.chartWin = null;
    if (state.customRangeFlatpickr) state.customRangeFlatpickr.clear();
    closeDayMenu({ focusBtn: false });
    syncRangeNavUIFromState();
    onResetPages();
    onChange();
    syncURLFromState();
}

/* ── Nav + grain UI sync ─────────────────────────────────────────────────── */

function formatDayDropdownBtnLabel(dateStr) {
    const t = getTodayYMD();
    if (dateStr === t) return 'Today';
    return dayMenuLabel(dateStr) === 'Yesterday' ? 'Yesterday' : shortDate(dateStr) + (dateStr.slice(0, 4) !== t.slice(0, 4) ? ', ' + dateStr.slice(0, 4) : '');
}

export function syncRangeNavUIFromState() {
    const { currentRange } = state;
    const single = currentRange === 'single-day';
    const btn = dayDropdownBtn();
    if (btn) btn.innerHTML = formatDayDropdownBtnLabel(single ? state.customFrom : getTodayYMD())
        + ' <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 4l2.5 2.5L7.5 4"></path></svg>';
    btn?.setAttribute('aria-pressed', String(single || currentRange === 'today'));
    document.querySelectorAll('.range-btn').forEach((button) => {
        const active = button.dataset.range === currentRange;
        button.setAttribute('aria-pressed', String(active));
    });
    document.getElementById('custom-range-wrap')?.classList.toggle('is-active', currentRange === 'custom');

    // Week / Month only exist for ranges of LONG_RANGE_DAYS or more.
    // All time has no length until the calendar lands; keep a URL grain until then.
    const days = rangeDayCount();
    const long = days >= LONG_RANGE_DAYS;
    if (!long && days > 0) state.chartGranularity = '';
    const gran = effectiveGrain();
    const buttons = document.querySelectorAll('#grain-switch .gran-btn');
    // Day / Week / Month only exist from LONG_RANGE_DAYS on; shorter ranges stay daily.
    const switchEl = document.getElementById('grain-switch');
    if (switchEl) switchEl.hidden = !long;
    buttons.forEach((b) => { b.hidden = false; });
    syncGranularityButtons(buttons, gran);
}

/* ── URL state ───────────────────────────────────────────────────────────── */

// Default = pushState so range/day clicks create back-able history entries.
// Pass { replace: true } when canonicalizing the URL after a popstate or on boot.
export function syncURLFromState({ replace = false } = {}) {
    const p = new URLSearchParams();
    if (state.currentRange === 'custom' && state.customFrom && state.customTo) {
        p.set('from', state.customFrom);
        p.set('to', state.customTo);
    } else if (state.currentRange === 'single-day' && state.customFrom) {
        p.set('range', 'day');
        p.set('date', state.customFrom);
    } else {
        p.set('range', state.currentRange);
    }
    if (state.chartGranularity && rangeDayCount() >= LONG_RANGE_DAYS) p.set('granularity', state.chartGranularity);
    if (state.view !== 'overview') p.set('view', state.view);
    const qs = p.toString();
    const next = window.location.pathname + (qs ? '?' + qs : '') + window.location.hash;
    const cur = window.location.pathname + window.location.search + window.location.hash;
    if (next === cur) return;
    if (replace) history.replaceState(null, '', next);
    else history.pushState(null, '', next);
}

export function applyStateFromURL() {
    const params = new URLSearchParams(location.search);
    const from = params.get('from') || '';
    const to = params.get('to') || '';
    const rangeParam = (params.get('range') || '').trim().toLowerCase();
    const date = (params.get('date') || '').trim();
    const gran = (params.get('granularity') || '').trim().toLowerCase();
    state.view = VIEWS.has(params.get('view')) ? params.get('view') : 'overview';

    const finish = () => {
        // A cold All time start has no length until the calendar lands; keep a URL grain until then.
        if (rangeDayCount() > 0 && rangeDayCount() < LONG_RANGE_DAYS) state.chartGranularity = '';
        syncRangeNavUIFromState();
        buildDayDropdown();
        // Canonicalize URL without creating a new history entry — this runs on
        // boot and on every popstate, neither of which should push.
        syncURLFromState({ replace: true });
    };

    if (isValidYMD(from) && isValidYMD(to) && from <= to) {
        state.currentRange = 'custom';
        state.customFrom = from;
        state.customTo = to;
        state.selectedDayDate = '';
        state.chartGranularity = GRAINS.has(gran) ? gran : '';
        if (state.customRangeFlatpickr) {
            try { state.customRangeFlatpickr.setDate([from, to], false); } catch (_) {}
        }
        finish();
        return;
    }

    if (rangeParam === 'day' && isValidYMD(date)) {
        state.currentRange = 'single-day';
        state.customFrom = date;
        state.customTo = date;
        state.selectedDayDate = date === getTodayYMD() ? '' : date;
        state.chartGranularity = '';
        if (state.customRangeFlatpickr) {
            try { state.customRangeFlatpickr.setDate([date, date], false); } catch (_) {}
        }
        finish();
        return;
    }

    const allowed = new Set(['today', 'week', 'month', 'all']);
    state.currentRange = allowed.has(rangeParam) ? rangeParam : 'today';
    state.customFrom = '';
    state.customTo = '';
    state.selectedDayDate = '';
    state.customRangeFlatpickr?.clear();
    state.chartGranularity = state.currentRange === 'all' && GRAINS.has(gran) ? gran : '';
    finish();
}

/* ── Flatpickr custom range ──────────────────────────────────────────────── */

let fp = null;
let monthsBtn = null;
let monthsPanel = null;

function heatLevelFor(dateStr) {
    const row = calendarByDate.get(dateStr);
    if (!row) return 0;
    const c = Number(row.cost_usd) || 0;
    if (c <= 0) return 1;
    if (heatThresholds[2] <= 0) return 2;
    if (c <= heatThresholds[0]) return 1;
    if (c <= heatThresholds[1]) return 2;
    if (c <= heatThresholds[2]) return 3;
    return 4;
}

function titleText(calendar) {
    return MONTHS[calendar.currentMonth] + ' ' + calendar.currentYear;
}

function syncTitle(calendar) {
    if (monthsBtn) monthsBtn.textContent = titleText(calendar);
}

export function renderMonthsOverview() {
    if (!monthsPanel) return;
    const max = Math.max(0, ...monthCosts.values());
    const today = getTodayYMD();
    const cur = fp ? fp.currentYear + '-' + String(fp.currentMonth + 1).padStart(2, '0') : '';
    const keys = [...monthCosts.keys()].sort();
    const first = keys.length ? keys[0] : today.slice(0, 7);
    const last = today.slice(0, 7);
    const byYear = new Map();
    for (let k = first; monthIndex(k) <= monthIndex(last); k = nextMonthKey(k)) {
        const y = k.slice(0, 4);
        if (!byYear.has(y)) byYear.set(y, []);
        byYear.get(y).push(k);
    }
    monthsPanel.innerHTML = '';
    for (const [year, months] of byYear) {
        const label = document.createElement('div');
        label.className = 'cy';
        label.textContent = year;
        monthsPanel.appendChild(label);
        const grid = document.createElement('div');
        grid.className = 'cmg';
        for (const k of months) {
            const cost = monthCosts.get(k) || 0;
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'cm' + (k === cur ? ' cur' : '');
            btn.textContent = monthLabel(k);
            btn.dataset.month = k;
            btn.setAttribute('aria-label', monthTitle(k) + (cost > 0 ? ', ' + fmtMoney(cost) : ', no data'));
            if (cost > 0) btn.style.setProperty('--t', (8 + (cost / max) * 62).toFixed(0) + '%');
            else btn.disabled = monthEnd(k) < today;
            btn.addEventListener('click', () => pickMonth(k));
            grid.appendChild(btn);
        }
        monthsPanel.appendChild(grid);
    }
    const foot = document.createElement('div');
    foot.className = 'calf';
    foot.innerHTML = '<span>Darker months spent more</span><span class="heatk" aria-hidden="true"><i style="opacity:.15"></i><i style="opacity:.35"></i><i style="opacity:.6"></i><i style="opacity:.9"></i></span>';
    monthsPanel.appendChild(foot);
}

function pickMonth(k) {
    const today = getTodayYMD();
    const from = k + '-01';
    const to = monthEnd(k) > today ? today : monthEnd(k);
    if (from > today) return;
    closeMonthsOverview();
    if (fp) fp.setDate([from, to], false);
    state.currentRange = 'custom';
    state.customFrom = from;
    state.customTo = to;
    state.selectedDayDate = '';
    state.chartGranularity = '';
    state.chartWin = null;
    syncRangeNavUIFromState();
    onResetPages();
    onChange();
    syncURLFromState();
    fp?.close();
}

export function openMonthsOverview() {
    if (!fp || !monthsPanel) return;
    renderMonthsOverview();
    fp.calendarContainer.classList.add('show-months');
    monthsBtn?.setAttribute('aria-expanded', 'true');
}

export function closeMonthsOverview() {
    if (!fp) return;
    fp.calendarContainer.classList.remove('show-months');
    monthsBtn?.setAttribute('aria-expanded', 'false');
}

export function redrawCalendar() {
    if (fp && fp.isOpen && !fp.calendarContainer.classList.contains('show-months')) fp.redraw();
}

export function initCustomRangePicker() {
    const el = document.getElementById('custom-range-picker');
    if (!el || typeof flatpickr === 'undefined') return;
    const baseLocale = (flatpickr.l10ns && (flatpickr.l10ns.default || flatpickr.l10ns.en)) ? (flatpickr.l10ns.default || flatpickr.l10ns.en) : {};
    state.customRangeFlatpickr = flatpickr(el, {
        onReady(_dates, _value, calendar) {
            fp = calendar;
            calendar.altInput?.setAttribute('aria-label', 'Custom date range');
            calendar.altInput?.setAttribute('aria-haspopup', 'dialog');
            // The month title becomes a button that opens the months overview.
            const current = calendar.calendarContainer.querySelector('.flatpickr-current-month');
            monthsBtn = document.createElement('button');
            monthsBtn.type = 'button';
            monthsBtn.className = 'cal-months-btn';
            monthsBtn.setAttribute('aria-haspopup', 'dialog');
            monthsBtn.setAttribute('aria-expanded', 'false');
            monthsBtn.textContent = titleText(calendar);
            monthsBtn.addEventListener('click', () => {
                if (calendar.calendarContainer.classList.contains('show-months')) closeMonthsOverview();
                else openMonthsOverview();
            });
            current.prepend(monthsBtn);
            monthsPanel = document.createElement('div');
            monthsPanel.className = 'calmonths';
            monthsPanel.setAttribute('role', 'dialog');
            monthsPanel.setAttribute('aria-label', 'Months overview');
            calendar.calendarContainer.appendChild(monthsPanel);
            calendar.calendarContainer.addEventListener('keydown', (e) => {
                if (e.key === 'Escape' && calendar.calendarContainer.classList.contains('show-months')) {
                    e.preventDefault();
                    e.stopPropagation();
                    closeMonthsOverview();
                    monthsBtn.focus();
                }
            });
        },
        onOpen() {
            syncTitle(this);
            closeMonthsOverview();
        },
        onMonthChange: syncTitle,
        onYearChange: syncTitle,
        onDayCreate(_dObj, dStr, _fp, dayElem) {
            if (!dStr || calendarByDate.size === 0) return;
            const level = heatLevelFor(dStr);
            if (!level) return;
            const mark = document.createElement('i');
            mark.className = 'heat';
            mark.style.setProperty('--l', ['0', '0.2', '0.42', '0.66', '0.95'][level]);
            dayElem.appendChild(mark);
            dayElem.setAttribute('aria-label', dStr + (calendarByDate.has(dStr) ? ', ' + fmtMoney(calendarByDate.get(dStr).cost_usd) : ''));
        },
        mode: 'range',
        dateFormat: 'Y-m-d',
        // Force local date parsing for YYYY-MM-DD to avoid environment-dependent
        // Date.parse / timezone quirks that can shift day-of-week in the calendar grid.
        parseDate(dateStr) {
            const s = String(dateStr || '').trim();
            if (!s) return null;
            if (s === 'today') return new Date();
            const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
            if (m) {
                return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 12, 0, 0, 0); // noon local avoids DST midnight edge cases
            }
            const fallback = new Date(s);
            return isNaN(fallback.getTime()) ? null : fallback;
        },
        allowInput: false,
        disableMobile: true,
        maxDate: 'today',
        showMonths: typeof window.matchMedia === 'function' && window.matchMedia('(min-width: 700px)').matches ? 2 : 1,
        altInput: true,
        altInputClass: 'range-date-pick',
        altFormat: 'M j, Y',
        locale: {
            ...baseLocale,
            firstDayOfWeek: 0,
            weekdays: baseLocale.weekdays || {
                shorthand: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
                longhand: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
            },
            months: baseLocale.months || {
                shorthand: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
                longhand: MONTHS,
            },
            rangeSeparator: ' — ',
        },
        onChange(selectedDates) {
            if (selectedDates.length !== 2) return;
            let f = toYMD(selectedDates[0]);
            let t = toYMD(selectedDates[1]);
            if (f > t) { const x = f; f = t; t = x; }
            state.currentRange = 'custom';
            state.customFrom = f;
            state.customTo = t;
            state.selectedDayDate = '';
            state.chartGranularity = '';
            state.chartWin = null;
            syncRangeNavUIFromState();
            onResetPages();
            onChange();
            buildDayDropdown();
            syncURLFromState();
        },
    });
}

/* ── Wiring ──────────────────────────────────────────────────────────────── */

export async function loadCalendar() {
    try {
        const { from, to } = rangeToFromTo('all');
        const res = await loadCalendarData({ from, to });
        setCalendarData(res?.data || []);
    } catch (e) {
        console.error('calendar:', e);
    }
}

export function initFilters(opts = {}) {
    onChange = opts.onChange || (() => {});
    onResetPages = opts.onResetPages || (() => {});
    onViewChange = opts.onViewChange || (() => {});

    initDayMenu();

    document.getElementById('nav-logo').addEventListener('click', () => {
        resetToToday();
        if (state.view !== 'overview') {
            state.view = 'overview';
            syncURLFromState();
            onViewChange('overview');
        }
    });

    document.querySelectorAll('.range-btn[data-range]').forEach((btn) => {
        btn.addEventListener('click', () => {
            state.currentRange = btn.dataset.range;
            state.customFrom = '';
            state.customTo = '';
            state.selectedDayDate = '';
            state.chartWin = null;
            state.customRangeFlatpickr?.clear();
            syncRangeNavUIFromState();
            buildDayDropdown();
            onResetPages();
            onChange();
            syncURLFromState();
        });
    });

    document.querySelectorAll('#grain-switch .gran-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            if (btn.hidden) return;
            state.chartGranularity = btn.dataset.gran;
            state.chartWin = null;
            syncRangeNavUIFromState();
            onResetPages();
            onChange();
            syncURLFromState();
        });
    });
}
