// History navigator: a neutral line-and-area plot of the whole range, sized by
// the chart metric, with the visible chart window outlined on top. It reuses
// the chart's buckets (weekly sums when the chart is daily), so it never
// fetches; dragging the
// window, pulling an edge, clicking outside the window and the keyboard all
// end in onWindow(endIndex) or onResize(s, e) and the chart redraws itself.
import { longRange, monthTitle, silhouettePaths, yearMarks, windowRange, resizeWindowEdge } from './buckets.js';

const UNIT = { day: ['day', 'days'], week: ['week', 'weeks'], month: ['month', 'months'] };
const H = 46;
const EDGE = 12;
const MIN_CAP = 2;

let els = null;
let onWindow = () => {};
let onResize = () => {};
let onSize = () => {};
let current = { buckets: [], series: [], win: { s: 0, e: 0, on: false }, metric: 'tokens', grain: 'day' };
let dragging = false;
let dragOffset = 0;
let resizeEdge = null;

const fmtInt = (n) => Number(n || 0).toLocaleString('en-US');

function spanLabel(buckets, grain) {
    const first = buckets[0];
    const last = buckets[buckets.length - 1];
    return grain === 'month' ? monthTitle(first.key) + ' – ' + monthTitle(last.key) : longRange(first.lo, last.hi);
}

/** "Dec 1, 2023 – Dec 17, 2026 · 1,007 of 1,113 days active" */
export function navLabel(buckets, grain) {
    const active = buckets.filter((b) => b.items.size > 0).length;
    const [one, many] = UNIT[grain];
    return spanLabel(buckets, grain) + ' · ' + fmtInt(active) + ' of ' + fmtInt(buckets.length) + ' ' + (buckets.length === 1 ? one : many) + ' active';
}

/** Accessible description of the visible window: "Dec 1 – Dec 30, 2026 (30 of 1,113)". */
export function windowLabel(buckets, win, grain) {
    const slice = buckets.slice(win.s, win.e + 1);
    const count = win.e - win.s + 1;
    return spanLabel(slice, grain) + ' (' + fmtInt(count) + ' of ' + fmtInt(buckets.length) + ')';
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function setWindow(endIdx) {
    const { buckets, win } = current;
    if (!win.on) return;
    const cap = win.e - win.s + 1;
    const next = windowRange(buckets.length, cap, endIdx);
    if (next.s === win.s && next.e === win.e) return;
    onWindow(next.e);
}

function pointerX(e) {
    return e.clientX - els.el.getBoundingClientRect().left;
}

function colWidth() {
    return els.el.getBoundingClientRect().width / Math.max(1, current.buckets.length);
}

/** Bucket boundary (0..n) under an event, clamped to the span. */
function boundaryAt(e) {
    return clamp(Math.round(pointerX(e) / colWidth()), 0, current.buckets.length);
}

function release() {
    dragging = false;
    resizeEdge = null;
    els.el.classList.remove('nv-grab');
    els.el.classList.remove('nv-resize');
}

export function initHistoryNav({ root, el, span, years, onWindow: cb, onResize: rb, onSize: sb } = {}) {
    els = {
        root: root || document.getElementById('hist-nav'),
        el: el || document.getElementById('history-nav'),
        span: span || document.getElementById('hist-span'),
        years: years || document.getElementById('hist-years'),
    };
    onWindow = cb || (() => {});
    onResize = rb || (() => {});
    onSize = sb || (() => {});
    const { el: nav } = els;
    if (!nav) return;

    nav.addEventListener('pointerdown', (e) => {
        if (!current.win.on || e.button !== 0) return;
        nav.setPointerCapture(e.pointerId);
        nav.focus({ preventScroll: true });
        e.preventDefault();
        const edge = e.target && e.target.dataset ? e.target.dataset.edge : null;
        if (edge === 'l' || edge === 'r') {
            resizeEdge = edge;
            nav.classList.add('nv-resize');
            return;
        }
        const { win } = current;
        const x = pointerX(e);
        const cw = colWidth();
        const inside = x >= win.s * cw && x <= (win.e + 1) * cw;
        if (!inside) {
            const cap = win.e - win.s + 1;
            setWindow(clamp(Math.floor(x / cw) + Math.floor(cap / 2), cap - 1, current.buckets.length - 1));
        }
        dragging = true;
        dragOffset = x - win.s * cw;
        nav.classList.add('nv-grab');
    });
    nav.addEventListener('pointermove', (e) => {
        if (resizeEdge) {
            const { buckets, win } = current;
            const at = boundaryAt(e) - (resizeEdge === 'r' ? 1 : 0);
            const next = resizeWindowEdge(buckets.length, win, resizeEdge, at, MIN_CAP);
            if (next.s !== win.s || next.e !== win.e) onResize(next.s, next.e);
            return;
        }
        if (!dragging) return;
        const cw = colWidth();
        const cap = current.win.e - current.win.s + 1;
        const start = (pointerX(e) - dragOffset) / cw;
        setWindow(clamp(Math.round(start + cap) - 1, cap - 1, current.buckets.length - 1));
    });
    nav.addEventListener('pointerup', release);
    nav.addEventListener('pointercancel', release);

    nav.addEventListener('keydown', (e) => {
        const { buckets, win } = current;
        if (!win.on) return;
        const n = buckets.length;
        const cap = win.e - win.s + 1;
        let next = null;
        switch (e.key) {
            case 'ArrowLeft': next = win.e - 1; break;
            case 'ArrowRight': next = win.e + 1; break;
            case 'PageUp': next = win.s - 1; break;
            case 'PageDown': next = win.e + cap; break;
            case 'Home': next = cap - 1; break;
            case 'End': next = n - 1; break;
            case '+':
            case '=': e.preventDefault(); onSize(1); return;
            case '-':
            case '_': e.preventDefault(); onSize(-1); return;
            default: return;
        }
        e.preventDefault();
        setWindow(next);
    });
}

/**
 * SVG markup of the navigator: the area plot of `series` (the chart's
 * buckets or their weekly sums), the dimmed sides, the window over the
 * chart's buckets and its edge handles.
 */
function silhouetteSvg({ series, buckets, win, metric, width }) {
    const n = buckets.length;
    const cw = width / Math.max(1, n);
    const { area, line } = silhouettePaths(series, metric, width, H);
    const x0 = win.s * cw;
    const x1 = (win.e + 1) * cw;
    const hy = H / 2 - 5;
    const edgeX = (x) => Math.max(0, Math.min(width - EDGE, x - EDGE / 2));
    return '<svg width="' + width + '" height="' + H + '" viewBox="0 0 ' + width + ' ' + H + '" aria-hidden="true">'
        + '<path class="nvfill" d="' + area + '"></path>'
        + '<path class="nvline" d="' + line + '"></path>'
        + '<rect class="nvdim" x="0" y="0" width="' + x0.toFixed(1) + '" height="' + H + '"></rect>'
        + '<rect class="nvdim" x="' + x1.toFixed(1) + '" y="0" width="' + Math.max(0, width - x1).toFixed(1) + '" height="' + H + '"></rect>'
        + '<rect class="nvwin" x="' + (x0 + 0.5).toFixed(1) + '" y="0.5" width="' + Math.max(0, x1 - x0 - 1).toFixed(1) + '" height="' + (H - 1) + '" rx="4"></rect>'
        + '<rect class="nvhandle" x="' + (x0 + 1.5).toFixed(1) + '" y="' + hy + '" width="2" height="10" rx="1"></rect>'
        + '<rect class="nvhandle" x="' + (x1 - 3.5).toFixed(1) + '" y="' + hy + '" width="2" height="10" rx="1"></rect>'
        + '<rect class="nvedge" data-edge="l" x="' + edgeX(x0).toFixed(1) + '" y="0" width="' + EDGE + '" height="' + H + '"></rect>'
        + '<rect class="nvedge" data-edge="r" x="' + edgeX(x1).toFixed(1) + '" y="0" width="' + EDGE + '" height="' + H + '"></rect>'
        + '</svg>';
}

export function renderHistoryNav({ buckets, win, metric, grain, long = false, series }) {
    if (!els) return;
    const n = buckets.length;
    // The plot uses weekly sums when the chart is daily, so its line stays
    // readable over years; the window still maps onto the chart's buckets.
    const shape = Array.isArray(series) && series.length > 1 ? series : buckets;
    // A long range keeps the navigator even when every bucket fits, so the
    // window can be pulled back out of it.
    const full = !win.on && long && n > 0;
    els.root.hidden = !win.on && !full;
    if (els.root.hidden) return;
    const w = win.on ? win : { s: 0, e: n - 1, on: true };
    current = { buckets, series: shape, win: w, metric, grain };
    els.span.textContent = navLabel(buckets, grain);
    els.el.setAttribute('aria-valuemin', String(w.e - w.s));
    els.el.setAttribute('aria-valuemax', String(n - 1));
    els.el.setAttribute('aria-valuenow', String(w.e));
    els.el.setAttribute('aria-valuetext', windowLabel(buckets, w, grain));
    els.el.innerHTML = silhouetteSvg({ series: shape, buckets, win: w, metric, width: els.el.clientWidth || 600 });
    els.years.innerHTML = yearMarks(buckets).map((m) => '<span class="yr" style="left:' + (m.at * 100).toFixed(2) + '%">' + m.year + '</span>').join('');
}
