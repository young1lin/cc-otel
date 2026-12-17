// Pure bucket math for the main chart: week grain folded from day rows, the
// readable-capacity window and the per-bucket slot layout (D1). Dates are
// YYYY-MM-DD strings handled in UTC so local DST never shifts a bucket.
// No DOM, no ECharts — unit-tested in tests/buckets.test.mjs.

export const DAY_MS = 86_400_000;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MON_FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const pad = (n) => String(n).padStart(2, '0');
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : Number(v) || 0);

export function parseYMD(s) {
    const [y, m, d] = String(s).split('-').map(Number);
    return Date.UTC(y, m - 1, d);
}
export function toYMD(ms) {
    const d = new Date(ms);
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
}
export function addDays(s, n) { return toYMD(parseYMD(s) + n * DAY_MS); }
export function dayNumber(s) { return Math.round(parseYMD(s) / DAY_MS); }
export function dayCount(lo, hi) { return dayNumber(hi) - dayNumber(lo) + 1; }
/** Monday that starts the week containing s (weeks start on Monday). */
export function weekStart(s) { return addDays(s, -((new Date(parseYMD(s)).getUTCDay() + 6) % 7)); }
export function monthKey(s) { return String(s).slice(0, 7); }
export function monthStart(k) { return k + '-01'; }
/** Last day of month k (YYYY-MM). */
export function monthEnd(k) { const [y, m] = k.split('-').map(Number); return toYMD(Date.UTC(y, m, 0)); }
export function nextMonthKey(k) { const [y, m] = k.split('-').map(Number); return m === 12 ? (y + 1) + '-01' : y + '-' + pad(m + 1); }
export function monthIndex(k) { const [y, m] = k.split('-').map(Number); return y * 12 + (m - 1); }
export function shortDate(s) { const d = new Date(parseYMD(s)); return MON[d.getUTCMonth()] + ' ' + d.getUTCDate(); }
export function longDate(s) { const d = new Date(parseYMD(s)); return MON_FULL[d.getUTCMonth()] + ' ' + d.getUTCDate() + ', ' + d.getUTCFullYear(); }
export function shortRange(lo, hi) { return shortDate(lo) + ' – ' + shortDate(hi); }
/** "Dec 1 – Dec 17, 2026"; the year repeats only when the ends differ. */
export function longRange(lo, hi) {
    if (lo === hi) return longDate(hi);
    const sameYear = lo.slice(0, 4) === hi.slice(0, 4);
    return sameYear ? shortDate(lo) + ' – ' + shortDate(hi) + ', ' + hi.slice(0, 4) : longDate(lo) + ' – ' + longDate(hi);
}
/** Week label is the start date; the week that contains Jan 1 carries the year. */
export function weekLabel(lo, hi) {
    const jan1 = hi.slice(0, 4) + '-01-01';
    const hasJan1 = dayNumber(lo) <= dayNumber(jan1) && dayNumber(jan1) <= dayNumber(hi);
    return shortDate(lo) + (hasJan1 ? ', ' + lo.slice(0, 4) : '');
}
export function monthLabel(k) { return MON[Number(k.slice(5)) - 1]; }
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Date cell of a detail row: "Thu, Dec 17" for a span of seven days or less, "Dec 17" for
 *  longer day ranges, "Nov 9 – Nov 15" for weeks and "Dec 2026 (to date)" for the current month. */
export function detailDateLabel(b, { shortDays = false, today = '' } = {}) {
    if (b.key.length === 7) return MON[Number(b.key.slice(5)) - 1] + ' ' + b.key.slice(0, 4) + (today.startsWith(b.key) ? ' (to date)' : '');
    if (b.lo !== b.hi) {
        const sameYear = b.lo.slice(0, 4) === b.hi.slice(0, 4);
        return sameYear ? shortDate(b.lo) + ' – ' + shortDate(b.hi) : shortDate(b.lo) + ', ' + b.lo.slice(0, 4) + ' – ' + shortDate(b.hi) + ', ' + b.hi.slice(0, 4);
    }
    const d = new Date(parseYMD(b.lo));
    return (shortDays ? DOW[d.getUTCDay()] + ', ' : '') + shortDate(b.lo);
}
export function monthTitle(k) { return MON_FULL[Number(k.slice(5)) - 1] + ' ' + k.slice(0, 4); }

/* ── Aggregates ─────────────────────────────────────────────────────────── */

export function makeAgg() { return { unc: 0, read: 0, create: 0, out: 0, cost: 0, req: 0 }; }
export function addTo(agg, row) {
    agg.unc += num(row.input_tokens);
    agg.read += num(row.cache_read_tokens);
    agg.create += num(row.cache_creation_tokens);
    agg.out += num(row.output_tokens);
    agg.cost += num(row.cost_usd);
    agg.req += num(row.request_count);
    return agg;
}
export function addAgg(a, b) { a.unc += b.unc; a.read += b.read; a.create += b.create; a.out += b.out; a.cost += b.cost; a.req += b.req; return a; }
/** Input side including cache (the dashboard's total_input_tokens definition). */
export const inputOf = (a) => a.unc + a.read + a.create;
export const totalOf = (a) => inputOf(a) + a.out;
export function metricOf(a, metric) {
    if (metric === 'cost') return a.cost;
    if (metric === 'requests') return a.req;
    return totalOf(a);
}

/* ── Buckets ────────────────────────────────────────────────────────────── */

/** Key of the bucket a row belongs to. Day rows carry YYYY-MM-DD, month rows YYYY-MM. */
export function bucketKeyOf(date, grain) {
    return grain === 'month' ? monthKey(date) : grain === 'week' ? weekStart(date) : date;
}

/**
 * Dense buckets covering the whole range, each with per-model aggregates.
 * Empty buckets stay in the list so the window covers every slot.
 */
export function buildBuckets(lo, hi, grain, rows) {
    const buckets = [];
    const index = new Map();
    if (grain === 'month') {
        for (let k = monthKey(lo); monthIndex(k) <= monthIndex(hi); k = nextMonthKey(k)) {
            buckets.push({ key: k, lo: monthStart(k), hi: monthEnd(k), label: monthLabel(k), title: monthTitle(k), items: new Map(), total: makeAgg() });
        }
    } else if (grain === 'week') {
        for (let s = weekStart(lo); dayNumber(s) <= dayNumber(hi); s = addDays(s, 7)) {
            const e = addDays(s, 6);
            buckets.push({ key: s, lo: s, hi: e, label: weekLabel(s, e), title: longRange(s, e), items: new Map(), total: makeAgg() });
        }
    } else {
        for (let s = lo; dayNumber(s) <= dayNumber(hi); s = addDays(s, 1)) {
            buckets.push({ key: s, lo: s, hi: s, label: shortDate(s), title: longDate(s), items: new Map(), total: makeAgg() });
        }
    }
    for (const b of buckets) index.set(b.key, b);
    for (const row of rows || []) {
        const b = index.get(bucketKeyOf(row.date, grain));
        if (!b) continue;
        const model = row.model || 'unknown';
        let agg = b.items.get(model);
        if (!agg) { agg = makeAgg(); b.items.set(model, agg); }
        addTo(agg, row);
        addTo(b.total, row);
    }
    return buckets;
}

/** 90th percentile (nearest rank) of the number of models per bucket. */
export function perBucket90(buckets) {
    const counts = buckets.map((b) => b.items.size).sort((a, c) => a - c);
    if (!counts.length) return 0;
    return counts[Math.max(0, Math.ceil(counts.length * 0.9) - 1)];
}

/** Models present in the buckets, ordered by total metric (largest first), as stable slot order. */
export function modelOrder(buckets, metric) {
    const totals = new Map();
    for (const b of buckets) {
        for (const [model, agg] of b.items) totals.set(model, (totals.get(model) || 0) + metricOf(agg, metric));
    }
    return [...totals.keys()].sort((a, c) => totals.get(c) - totals.get(a) || a.localeCompare(c));
}

/* ── Capacity and window ────────────────────────────────────────────────── */

export function gapFor(n, pmax) { return n <= 12 ? 3 : n <= 31 && pmax < 6 ? 2 : 1; }

/** Column fill factor: fewer buckets leave more air around the group. */
export function fillFor(n) { return n <= 8 ? 0.8 : n <= 18 ? 0.86 : 0.92; }

/**
 * How many buckets fit so every model bar stays readable: day bars need 4px,
 * week/month bars 5px, with 1px gaps and 4px of padding, capped per grain.
 */
export function capacity(plotW, pmax, grain) {
    const p = Math.max(1, pmax);
    const minBw = grain === 'day' ? 4 : 5;
    const need = Math.max(10, (p * minBw + (p - 1)) / 0.92 + 4);
    const max = grain === 'day' ? 60 : grain === 'week' ? 52 : 48;
    return Math.max(6, Math.min(max, Math.floor(Math.max(0, plotW) / need)));
}

/**
 * Buckets shown at once. Short ranges (the 7 / 30 day presets) show every
 * bucket on desktop and only window on phones; long ranges window everywhere.
 * A phone keeps at least 4 buckets, the floor everywhere is 6.
 */
export function visibleCount(n, plotW, pmax, grain, opts) {
    const { long, vw } = { long: false, vw: 1200, ...(opts || {}) };
    if (!long && vw > 720) return n;
    const cap = capacity(plotW, pmax, grain);
    const minShown = vw <= 720 ? 4 : 6;
    return Math.max(Math.min(minShown, n), Math.min(cap, n));
}

/** Window [s, e] (inclusive indices) ending at endIdx; the latest bucket by default. */
export function windowRange(n, cap, endIdx) {
    if (n <= cap) return { s: 0, e: n - 1, on: false };
    let e = endIdx == null ? n - 1 : endIdx;
    e = Math.max(cap - 1, Math.min(n - 1, Math.round(e)));
    return { s: e - cap + 1, e, on: true };
}

/** Move a window one page left (dir < 0) or right (dir > 0). */
export function stepWindow(n, cap, cur, dir) {
    const w = windowRange(n, cap, cur && cur.e);
    if (!w.on) return w;
    return windowRange(n, cap, dir < 0 ? w.s - 1 : w.e + cap);
}

/** Find the window end whose bucket contains date (YYYY-MM-DD); -1 when out of range. */
export function indexOfDate(buckets, date) {
    const key = bucketKeyOf(date, buckets.length ? grainOf(buckets[0]) : 'day');
    return buckets.findIndex((b) => b.key === key);
}
function grainOf(b) { return b.key.length === 7 ? 'month' : b.hi !== b.lo ? 'week' : 'day'; }

/* ── Slot layout inside one bucket ───────────────────────────────────────── */

/** Bar width for pmax slots in a column of colW px. */
export function barWidth(n, pmax, colW) {
    const gap = gapFor(n, pmax);
    const inner = fillFor(n);
    return Math.max(2, Math.min(22, Math.floor((colW * inner - (pmax - 1) * gap) / Math.max(1, pmax))));
}

/**
 * Geometry for the custom series. Every bucket centres its present models as a
 * compact group of fixed-width slots; a model with no row in that bucket is
 * not drawn and takes no space.
 */
export function layoutWindow(buckets, win, order, plotW) {
    const n = win.e - win.s + 1;
    const colW = plotW / Math.max(1, n);
    let pmax = 0;
    const present = [];
    for (let i = win.s; i <= win.e; i++) {
        const b = buckets[i];
        const models = order.filter((m) => b.items.has(m));
        present.push(models);
        if (models.length > pmax) pmax = models.length;
    }
    const barW = barWidth(n, pmax, colW);
    const gap = gapFor(n, pmax);
    const slots = present.map((models) => {
        const groupW = models.length * barW + (models.length - 1) * gap;
        const x0 = (colW - groupW) / 2;
        const map = new Map();
        models.forEach((m, k) => map.set(m, x0 + k * (barW + gap)));
        return map;
    });
    return { n, colW, barW, gap, pmax, slots };
}

/* ── Axis labels ────────────────────────────────────────────────────────── */

const STEPS = { day: [1, 2, 3, 7, 14, 28], week: [1, 2, 4, 8, 13, 26], month: [1, 2, 3, 4, 6, 12] };
const LABEL_W = { day: 48, week: 60, month: 34 };

/** Show every k-th label, anchored to the calendar so labels do not jump while the window moves. */
export function labelEvery(n, grain, colW) {
    const need = Math.ceil(LABEL_W[grain] / Math.max(1, colW));
    const steps = STEPS[grain];
    return steps.find((x) => x >= need) || steps[steps.length - 1];
}
export function showLabel(bucket, grain, every) {
    if (every <= 1) return true;
    if (grain === 'day') {
        // Day 0 (1970-01-01) was a Thursday, so Mondays are day numbers ≡ 4 (mod 7).
        const d = dayNumber(bucket.lo) - 4;
        return d % every === 0;
    }
    if (grain === 'week') return Math.floor(dayNumber(bucket.lo) / 7) % every === 0;
    return monthIndex(bucket.key) % every === 0;
}
/** January carries the year once a month axis spans more than one year. */
export function axisLabel(bucket, grain, multiYear) {
    if (grain === 'month' && multiYear && bucket.key.slice(5) === '01') return "Jan '" + bucket.key.slice(2, 4);
    return bucket.label;
}

/* ── History navigator ──────────────────────────────────────────────────── */

/** Per-bucket totals for the navigator silhouette, normalised to 0..1. */
export function silhouette(buckets, metric) {
    const values = buckets.map((b) => metricOf(b.total, metric));
    const max = Math.max(0, ...values);
    return values.map((v) => (max > 0 ? v / max : 0));
}

/**
 * Window after dragging one edge to a bucket index: the other edge stays put
 * and at least minCap buckets remain.
 */
export function resizeWindowEdge(n, win, edge, index, minCap = 2) {
    const i = Math.max(0, Math.min(n - 1, Math.round(index)));
    const cur = { s: Math.max(0, win.s), e: Math.min(n - 1, win.e) };
    if (edge === 'l') return { s: Math.min(i, cur.e - minCap + 1), e: cur.e };
    return { s: cur.s, e: Math.max(i, cur.s + minCap - 1) };
}

/**
 * SVG paths of the navigator's line plot: `line` joins one point per bucket
 * (x at the bucket centre, y from its normalised total), `area` closes the
 * same points down to the baseline.
 */
export function silhouettePaths(buckets, metric, width, height, base = 4, rise = 38) {
    const values = silhouette(buckets, metric);
    const n = values.length;
    if (!n || width <= 0) return { area: '', line: '' };
    const cw = width / n;
    const y0 = height - base;
    const pts = values.map((v, i) => [((i + 0.5) * cw).toFixed(1), (y0 - v * rise).toFixed(1)]);
    const line = pts.map((p, i) => (i ? 'L' : 'M') + p[0] + ' ' + p[1]).join('');
    const area = 'M' + pts[0][0] + ' ' + y0 + 'L' + pts.map((p) => p[0] + ' ' + p[1]).join('L') + 'L' + pts[n - 1][0] + ' ' + y0 + 'Z';
    return { area, line };
}

/** Year marks (index 0..1 along the span) for the navigator ruler. */
export function yearMarks(buckets) {
    const marks = [];
    let year = null;
    buckets.forEach((b, i) => {
        const y = b.lo.slice(0, 4);
        if (y !== year) { year = y; marks.push({ year: y, at: i / buckets.length }); }
    });
    return marks;
}
