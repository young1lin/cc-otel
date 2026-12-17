import test from 'node:test';
import assert from 'node:assert/strict';
import { activateView, initViews, VIEW_TITLES } from '../js/panel-tabs.js';

function fakeClassList() {
    const values = new Set();
    return {
        add(name) { values.add(name); },
        remove(name) { values.delete(name); },
        toggle(name, enabled) { if (enabled) values.add(name); else values.delete(name); },
        contains(name) { return values.has(name); },
    };
}

function fakeElement(dataset) {
    const attrs = new Map();
    const listeners = new Map();
    return {
        dataset,
        hidden: false,
        classList: fakeClassList(),
        setAttribute(name, value) { attrs.set(name, String(value)); },
        getAttribute(name) { return attrs.get(name) ?? null; },
        removeAttribute(name) { attrs.delete(name); },
        hasAttribute(name) { return attrs.has(name); },
        addEventListener(type, handler) { listeners.set(type, handler); },
        click() { listeners.get('click')?.(); },
    };
}

function installDOM() {
    const names = ['overview', 'sessions', 'requests', 'clients', 'rate'];
    const buttons = names.map((name) => fakeElement({ view: name }));
    const views = names.map((name) => Object.assign(fakeElement({ view: name }), { id: 'view-' + name }));
    const title = { textContent: '' };
    const app = fakeElement({});
    const openLinks = [fakeElement({ openView: 'clients' }), fakeElement({ openView: 'requests' })];
    const doc = {
        querySelector(selector) {
            const m = /^\.view\[data-view="([a-z]+)"\]$/.exec(selector);
            return m ? views.find((v) => v.dataset.view === m[1]) || null : null;
        },
        querySelectorAll(selector) {
            if (selector === '.view') return views;
            if (selector === '.ni[data-view]') return buttons;
            if (selector === '[data-open-view]') return openLinks;
            return [];
        },
        getElementById(id) { return id === 'page-title' ? title : id === 'app' ? app : null; },
    };
    return { names, buttons, views, title, app, openLinks, doc };
}

test('every view refreshes after it becomes the only visible view', () => {
    const dom = installDOM();
    const activated = [];

    initViews({
        doc: dom.doc,
        onActivate(name) {
            const index = dom.names.indexOf(name);
            assert.equal(dom.views[index].hidden, false);
            assert.equal(dom.views[index].classList.contains('is-active'), true);
            assert.equal(dom.buttons[index].getAttribute('aria-current'), 'page');
            assert.equal(dom.title.textContent, VIEW_TITLES[name]);
            activated.push(name);
        },
    });

    dom.buttons.forEach((button, index) => {
        button.click();
        assert.deepEqual(dom.views.map((v) => v.hidden), dom.names.map((_, i) => i !== index));
        assert.deepEqual(dom.buttons.map((b) => b.getAttribute('aria-current')), dom.names.map((_, i) => i === index ? 'page' : null));
    });

    assert.deepEqual(activated, dom.names);
});

test('overview links open their page like the sidebar does', () => {
    const dom = installDOM();
    const activated = [];
    initViews({ doc: dom.doc, onActivate: (name) => activated.push(name) });
    dom.openLinks[0].click();
    dom.openLinks[1].click();
    assert.deepEqual(activated, ['clients', 'requests']);
    assert.equal(dom.title.textContent, 'Requests');
    assert.equal(dom.app.getAttribute('data-view'), 'requests');
});

test('programmatic navigation can switch without starting a refresh', () => {
    const dom = installDOM();
    let activations = 0;
    const changed = activateView('rate', { doc: dom.doc, notify: false, onActivate: () => { activations += 1; } });
    assert.equal(changed, true);
    assert.equal(activations, 0);
    assert.equal(dom.views[4].hidden, false);
    assert.equal(dom.views[0].hidden, true);
});

test('an unknown view leaves the current layout alone', () => {
    const dom = installDOM();
    activateView('sessions', { doc: dom.doc, notify: false });
    assert.equal(activateView('missing', { doc: dom.doc }), false);
    assert.equal(dom.views[1].hidden, false);
    assert.equal(dom.title.textContent, 'Sessions');
});
