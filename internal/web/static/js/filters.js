import { layoutMode } from './overview.js';
import { state } from './state.js';
import { toYMD, getTodayYMD, isValidYMD } from './utils.js';
import { syncGranularityButtons } from './granularity.js';
import { initPanelTabs } from './panel-tabs.js';
import { enhanceSelect } from './select.js';

const dayDropdownBtn = document.getElementById('day-dropdown-btn');
const dayDropdown    = document.getElementById('day-dropdown');

let onChange = () => {};
let onMetricChange = () => {};
let onResetPages = () => {};
let onPanelChange = () => {};

export function buildDayDropdown() {
    const now = new Date();
    const fmt = d => toYMD(d);
    const weekdays = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
    dayDropdown.innerHTML = '';
    for (let i = 0; i < 7; i++) {
        const d = new Date(now);
        d.setDate(d.getDate() - i);
        const dateStr = fmt(d);
        const label = i === 0 ? 'Today' : i === 1 ? 'Yesterday' : weekdays[d.getDay()];
        const btn = document.createElement('button');
        btn.className = 'day-dropdown-item' + (i === 0 && !state.selectedDayDate ? ' active' : '') + (state.selectedDayDate === dateStr ? ' active' : '');
        btn.innerHTML = `<span class="day-label">${label}</span><span class="day-date">${dateStr}</span>`;
        btn.addEventListener('click', () => {
            state.selectedDayDate = i === 0 ? '' : dateStr;
            dayDropdown.classList.remove('open');
            state.currentRange = 'single-day';
            state.customFrom = dateStr;
            state.customTo = dateStr;
            if (state.customRangeFlatpickr) {
                state.customRangeFlatpickr.setDate([dateStr, dateStr], false);
            }
            syncRangeNavUIFromState();
            onResetPages(); onChange();
            buildDayDropdown();
            syncURLFromState();
        });
        dayDropdown.appendChild(btn);
    }
}

export function resetToToday() {
    state.currentRange = 'today';
    state.customFrom = '';
    state.customTo = '';
    state.selectedDayDate = '';
    if (state.customRangeFlatpickr) state.customRangeFlatpickr.clear();
    syncRangeNavUIFromState();
    dayDropdown.classList.remove('open');
    onResetPages();
    onChange();
    syncURLFromState();
}

function formatDayDropdownBtnHTML(dateStr) {
    const arrow = '<span class="dropdown-arrow">&#9662;</span>';
    const t = getTodayYMD();
    if (dateStr === t) return `Today ${arrow}`;
    const yest = new Date();
    yest.setDate(yest.getDate() - 1);
    const mm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
    if (!mm) return `Today ${arrow}`;
    const d = new Date(Number(mm[1]), Number(mm[2]) - 1, Number(mm[3]), 12, 0, 0, 0);
    const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const label = dateStr === toYMD(yest) ? 'Yesterday' : wd[d.getDay()];
    return `<span class="day-prefix">${label} ${mm[1]}-</span>${mm[2]}-${mm[3]} ${arrow}`;
}

export function initCustomRangePicker() {
    const el = document.getElementById('custom-range-picker');
    if (!el || typeof flatpickr === 'undefined') return;
    const baseLocale = (flatpickr.l10ns && (flatpickr.l10ns.default || flatpickr.l10ns.en)) ? (flatpickr.l10ns.default || flatpickr.l10ns.en) : {};
    // In single-month mode Flatpickr builds a native month select and
    // changes its value directly when users navigate with the arrows.
    let monthPicker;
    // Flatpickr updates the select after firing its navigation callbacks.
    const syncMonth = () => queueMicrotask(() => monthPicker?.sync());
    state.customRangeFlatpickr = flatpickr(el, {
        onReady(_dates, _value, calendar) {
            calendar.altInput?.setAttribute('aria-label', el.getAttribute('aria-label'));
            const month = calendar.monthsDropdownContainer;
            if (!month) return;
            month.id = 'calendar-month';
            month.dataset.picker = 'month';
            monthPicker = enhanceSelect(month);
        },
        onOpen: () => monthPicker?.sync(),
        onMonthChange: syncMonth,
        onYearChange: syncMonth,
        onClose: () => monthPicker?.close(),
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
                const y = Number(m[1]);
                const mo = Number(m[2]) - 1;
                const d = Number(m[3]);
                return new Date(y, mo, d, 12, 0, 0, 0); // noon local avoids DST midnight edge cases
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
                longhand: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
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
            syncRangeNavUIFromState();
            onResetPages();
            onChange();
            buildDayDropdown();
            syncURLFromState();
        },
    });
}

export function syncRangeNavUIFromState() {
    const { currentRange } = state;
    const single = currentRange === 'single-day';
    dayDropdownBtn.innerHTML = formatDayDropdownBtnHTML(single ? state.customFrom : getTodayYMD());
    document.querySelectorAll('.range-btn').forEach(button => {
        const active = button.dataset.range === (single ? 'today' : currentRange);
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', String(active));
    });
    document.getElementById('custom-range-wrap').classList.toggle('is-active', currentRange === 'custom');
    if (currentRange !== 'all') state.chartGranularity = 'day';
    syncGranularityButtons(document.querySelectorAll('#granularity-switch .gran-btn'), state.chartGranularity);
    document.getElementById('granularity-switch').style.display = currentRange === 'all' ? '' : 'none';
}

// Default = pushState so range/day clicks create back-able history entries.
// Pass { replace: true } when canonicalizing the URL after a popstate or on boot.
export function syncURLFromState({ replace = false } = {}) {
    const p = new URLSearchParams();
    // No source param: the unified view renders every client.
    if (state.currentRange === 'custom' && state.customFrom && state.customTo) {
        p.set('from', state.customFrom);
        p.set('to', state.customTo);
    } else if (state.currentRange === 'single-day' && state.customFrom) {
        p.set('range', 'day');
        p.set('date', state.customFrom);
    } else if (state.currentRange === 'today') {
        p.set('range', 'today');
    } else if (state.currentRange === 'week') {
        p.set('range', 'week');
    } else if (state.currentRange === 'month') {
        p.set('range', 'month');
    } else if (state.currentRange === 'all') {
        p.set('range', 'all');
        if (state.chartGranularity === 'month') {
            p.set('granularity', 'month');
        }
    }
    if (state.layout !== 'split') p.set('layout', state.layout);
    const qs = p.toString();
    const next = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`;
    const cur = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (next === cur) return;
    if (replace) history.replaceState(null, '', next);
    else history.pushState(null, '', next);
}

export function applyStateFromURL() {
    const params = new URLSearchParams(location.search);
    state.layout = layoutMode(params.get('layout'));
    const from = params.get('from') || '';
    const to = params.get('to') || '';
    const rangeParam = (params.get('range') || '').trim().toLowerCase();
    const date = (params.get('date') || '').trim();
    const gran = (params.get('granularity') || 'day').trim().toLowerCase();

    const finish = () => {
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
    state.chartGranularity = state.currentRange === 'all' && gran === 'month' ? 'month' : 'day';
    finish();
}

export function initFilters(opts = {}) {
    onChange       = opts.onChange       || (() => {});
    onMetricChange = opts.onMetricChange || (() => {});
    onResetPages   = opts.onResetPages   || (() => {});
    onPanelChange  = opts.onPanelChange  || (() => {});

    dayDropdownBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = dayDropdown.classList.contains('open');
        dayDropdown.classList.toggle('open', !isOpen);
        if (!isOpen) buildDayDropdown();
    });

    document.addEventListener('click', (e) => {
        if (!e.target.closest('.day-dropdown-wrap')) {
            dayDropdown.classList.remove('open');
        }
    });

    document.getElementById('nav-logo').addEventListener('click', () => resetToToday());

    document.querySelectorAll('.range-btn[data-range]').forEach(btn => {
        btn.addEventListener('click', () => {
            if (btn.id === 'day-dropdown-btn') return;
            state.currentRange = btn.dataset.range;
            state.customFrom = ''; state.customTo = '';
            state.selectedDayDate = '';
            state.customRangeFlatpickr?.clear();
            syncRangeNavUIFromState();
            onResetPages(); onChange();
            syncURLFromState();
        });
    });

    document.querySelectorAll('.metric-sw-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.metric-sw-btn').forEach(b => {
                b.classList.toggle('active', b === btn);
                b.setAttribute('aria-pressed', String(b === btn));
            });
            state.chartMetric = btn.dataset.metric;
            onMetricChange();
        });
    });

    document.querySelectorAll('#granularity-switch .gran-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            state.chartGranularity = btn.dataset.gran;
            syncGranularityButtons(
                document.querySelectorAll('#granularity-switch .gran-btn'),
                state.chartGranularity,
            );
            onResetPages(); onChange();
            syncURLFromState();
        });
    });

    initPanelTabs({ onActivate: onPanelChange });
}
