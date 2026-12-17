import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncGranularityButtons } from '../js/granularity.js';

const html = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');

test('chart grain control exposes Day / Week / Month as a segmented group', () => {
    assert.match(html, /id="grain-switch"[^>]*role="group"[^>]*aria-label="Chart grain"/);
    assert.match(html, /type="button" class="sb gran-btn" data-gran="day" aria-pressed="true">Day</);
    assert.match(html, /type="button" class="sb gran-btn" data-gran="week" aria-pressed="false">Week</);
    assert.match(html, /type="button" class="sb gran-btn" data-gran="month" aria-pressed="false">Month</);
});

test('chart grain buttons use the shared graphite segment, never an accent fill', () => {
    const activeRule = css.match(/\.sb\[aria-pressed="true"\][^{]*\{([^}]*)\}/s);
    assert.ok(activeRule, 'missing pressed segment rule');
    assert.match(activeRule[1], /background:\s*var\(--seg-on\)/);
    assert.match(activeRule[1], /color:\s*var\(--seg-on-text\)/);
    assert.doesNotMatch(activeRule[1], /--accent|#0a84ff|#007aff|#4d8dff|#2f6fec/i);
});

function fakeButton(gran) {
    const classes = new Set();
    const attributes = new Map();
    return {
        dataset: { gran },
        classList: {
            toggle(name, enabled) {
                if (enabled) classes.add(name);
                else classes.delete(name);
            },
            contains(name) { return classes.has(name); },
        },
        setAttribute(name, value) { attributes.set(name, value); },
        getAttribute(name) { return attributes.get(name); },
    };
}

test('syncGranularityButtons keeps active class and aria-pressed aligned', () => {
    const day = fakeButton('day');
    const week = fakeButton('week');
    const month = fakeButton('month');
    const buttons = [day, week, month];

    syncGranularityButtons(buttons, 'month');
    assert.equal(day.classList.contains('active'), false);
    assert.equal(month.getAttribute('aria-pressed'), 'true');

    syncGranularityButtons(buttons, 'week');
    assert.equal(week.classList.contains('active'), true);
    assert.equal(week.getAttribute('aria-pressed'), 'true');
    assert.equal(day.getAttribute('aria-pressed'), 'false');
    assert.equal(month.getAttribute('aria-pressed'), 'false');

    // An unknown value falls back to Day instead of leaving nothing selected.
    syncGranularityButtons(buttons, 'hour');
    assert.equal(day.classList.contains('active'), true);
    assert.equal(week.getAttribute('aria-pressed'), 'false');
});
