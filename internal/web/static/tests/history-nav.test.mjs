import test from 'node:test';
import assert from 'node:assert/strict';
import { initHistoryNav, renderHistoryNav, navLabel, windowLabel } from '../js/history-nav.js';
import { buildBuckets } from '../js/buckets.js';

const row = (date, model, over = {}) => ({
    date, model, cost_usd: 0.5, input_tokens: 100, output_tokens: 20, cache_read_tokens: 30,
    cache_creation_tokens: 5, request_count: 2, ...over,
});

function fakeEl(width) {
    const e = {
        hidden: false, clientWidth: width, innerHTML: '', textContent: '',
        attrs: {}, classes: new Set(), listeners: {},
        setAttribute(k, v) { e.attrs[k] = String(v); },
        addEventListener(type, fn) { e.listeners[type] = fn; },
        getBoundingClientRect() { return { left: 0, width }; },
        setPointerCapture() {}, focus() {},
        classList: { add: (c) => e.classes.add(c), remove: (c) => e.classes.delete(c) },
    };
    return e;
}

const pointer = (x, target) => ({ button: 0, pointerId: 1, clientX: x, target: target || {}, preventDefault() {} });

test('the navigator draws a line and area over the buckets, the window and both edge handles', () => {
    const buckets = buildBuckets('2026-12-01', '2026-12-04', 'day', [
        row('2026-12-01', 'a', { input_tokens: 30, cache_read_tokens: 0, cache_creation_tokens: 0 }),
        row('2026-12-04', 'a', { input_tokens: 5000, cache_read_tokens: 0, cache_creation_tokens: 0 }),
    ]);
    const el = fakeEl(400);
    const root = fakeEl(0);
    const span = fakeEl(0);
    initHistoryNav({ root, el, span, years: fakeEl(0) });
    renderHistoryNav({ buckets, win: { s: 1, e: 3, on: true }, metric: 'tokens', grain: 'day', long: true });
    assert.equal(root.hidden, false);
    assert.equal(/class="nvline" d="([^"]+)"/.exec(el.innerHTML)[1], 'M50.0 41.6L150.0 42.0L250.0 42.0L350.0 4.0', 'one point per bucket: light days sit near the baseline, empty days on it, the busiest day peaks');
    const area = /class="nvfill" d="([^"]+)"/.exec(el.innerHTML)[1];
    assert.ok(area.startsWith('M50.0 42L') && area.endsWith('L350.0 42Z'), 'the area closes down to the baseline');
    assert.match(el.innerHTML, /class="nvedge" data-edge="l" x="94.0"/, 'the left edge handle sits on the window start');
    assert.match(el.innerHTML, /class="nvedge" data-edge="r" x="388.0"/, 'the right edge handle is clamped inside the navigator');
    assert.equal(el.attrs['aria-valuetext'], windowLabel(buckets, { s: 1, e: 3 }, 'day'));
    assert.equal(span.textContent, navLabel(buckets, 'day'));
});

test('the plot can use weekly sums while the window still maps onto the daily buckets', () => {
    const rows = [row('2026-12-02', 'a', { input_tokens: 10 }), row('2026-12-16', 'a', { input_tokens: 90 })];
    const buckets = buildBuckets('2026-12-01', '2026-12-21', 'day', rows);
    const weeks = buildBuckets('2026-12-01', '2026-12-21', 'week', rows);
    const el = fakeEl(420);
    initHistoryNav({ root: fakeEl(0), el, span: fakeEl(0), years: fakeEl(0) });
    renderHistoryNav({ buckets, win: { s: 0, e: 6, on: true }, metric: 'tokens', grain: 'day', long: true, series: weeks });
    assert.equal(/class="nvline" d="([^"]+)"/.exec(el.innerHTML)[1], 'M52.5 25.0L157.5 42.0L262.5 4.0L367.5 42.0', 'four Monday-start weeks');
    assert.match(el.innerHTML, /class="nvwin" x="0.5" y="0.5" width="139.0"/, 'seven of twenty-one days');
});

test('a long range keeps the navigator when every bucket fits; a short range hides it', () => {
    const buckets = buildBuckets('2026-12-01', '2026-12-03', 'day', [row('2026-12-02', 'a')]);
    const el = fakeEl(300);
    const root = fakeEl(0);
    initHistoryNav({ root, el, span: fakeEl(0), years: fakeEl(0) });
    renderHistoryNav({ buckets, win: { s: 0, e: 2, on: false }, metric: 'cost', grain: 'day', long: false });
    assert.equal(root.hidden, true, 'a short range without a window has no navigator');
    renderHistoryNav({ buckets, win: { s: 0, e: 2, on: false }, metric: 'cost', grain: 'day', long: true });
    assert.equal(root.hidden, false, 'the whole range is one full window that can be shrunk');
    assert.match(el.innerHTML, /class="nvwin" x="0.5" y="0.5" width="299.0"/);
});

test('pulling an edge calls onResize, dragging the body calls onWindow, + and - call onSize', () => {
    const buckets = buildBuckets('2026-12-01', '2026-12-10', 'day', [row('2026-12-02', 'a')]);
    const el = fakeEl(500);
    const resizes = [];
    const moves = [];
    const sizes = [];
    initHistoryNav({
        root: fakeEl(0), el, span: fakeEl(0), years: fakeEl(0),
        onResize: (s, e) => resizes.push([s, e]), onWindow: (e) => moves.push(e), onSize: (d) => sizes.push(d),
    });
    renderHistoryNav({ buckets, win: { s: 5, e: 9, on: true }, metric: 'tokens', grain: 'day', long: true });

    el.listeners.pointerdown(pointer(300, { dataset: { edge: 'l' } }));
    assert.equal(el.classes.has('nv-resize'), true);
    el.listeners.pointermove(pointer(100));
    el.listeners.pointermove(pointer(450));
    el.listeners.pointerup(pointer(450));
    assert.deepEqual(resizes, [[2, 9], [8, 9]], 'the left edge follows the pointer, keeps the right end and stops two buckets short');
    assert.equal(el.classes.has('nv-resize'), false, 'the resize cursor is released');

    el.listeners.pointerdown(pointer(300));
    el.listeners.pointermove(pointer(150));
    el.listeners.pointerup(pointer(150));
    assert.deepEqual(moves, [6], 'a body drag slides the window');

    el.listeners.keydown({ key: '+', preventDefault() {} });
    el.listeners.keydown({ key: '-', preventDefault() {} });
    assert.deepEqual(sizes, [1, -1]);
});
