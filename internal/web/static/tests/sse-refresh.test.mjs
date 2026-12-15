import test from 'node:test';
import assert from 'node:assert/strict';
import { state } from '../js/state.js';
import { initSSE } from '../js/sse.js';

test('SSE batches a burst and waits for a slow round before scheduling another', async (t) => {
    const { EventSource, document, setTimeout } = globalThis;
    t.after(() => {
        Object.assign(globalThis, { EventSource, document, setTimeout });
        state.sseRefreshTimer = null;
    });
    let stream;
    globalThis.EventSource = class { constructor() { stream = this; } };
    globalThis.document = { getElementById: () => null };
    const queue = [];
    globalThis.setTimeout = (run, ms) => queue.push({ run, ms });
    let delay = 5000;
    let calls = 0;
    let finish;
    initSSE({
        refreshDelay: () => delay,
        onUpdate() {
            calls++;
            if (calls === 1) return new Promise(resolve => { finish = resolve; });
        },
    });
    function burst() {
        for (let i = 0; i < 40; i++) stream.onmessage({ data: 'claude' });
        assert.equal(queue.length, 1);
    }
    burst();
    assert.equal(queue[0].ms, 5000);
    const inFlight = queue.shift().run();
    burst();
    await queue.shift().run();
    assert.equal(calls, 1);
    assert.equal(queue.length, 0);
    delay = 500;
    finish();
    await inFlight;
    assert.equal(queue.length, 1);
    assert.equal(queue[0].ms, 500);
    await queue.shift().run();
    assert.equal(calls, 2);
    assert.equal(queue.length, 0);
});
