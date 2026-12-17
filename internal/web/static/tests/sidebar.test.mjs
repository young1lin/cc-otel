import test from 'node:test';
import assert from 'node:assert/strict';
import { readSidebarPref, sidebarMode, nextPref, isEditableTarget, isSidebarShortcut, SIDEBAR_KEY } from '../js/sidebar.js';

test('sidebar mode follows the width until the user picks a preference', () => {
    assert.equal(sidebarMode(1440, ''), 'full');
    assert.equal(sidebarMode(1101, ''), 'full');
    assert.equal(sidebarMode(1100, ''), 'rail');
    assert.equal(sidebarMode(960, ''), 'rail');
    // An explicit preference wins at any desktop width.
    assert.equal(sidebarMode(1440, 'rail'), 'rail');
    assert.equal(sidebarMode(960, 'full'), 'full');
    // Phones always use the drawer; it is closed unless asked to open.
    assert.equal(sidebarMode(720, 'full'), 'rail');
    assert.equal(sidebarMode(720, 'full', { open: true }), 'drawer');
    assert.equal(sidebarMode(390, '', { open: true }), 'drawer');
    assert.equal(sidebarMode(390, '', { open: false }), 'rail');
    assert.equal(nextPref('full'), 'rail');
    assert.equal(nextPref('rail'), 'full');
});

test('stored preference accepts only known values', () => {
    const store = (v) => ({ getItem: () => v, setItem() {} });
    assert.equal(readSidebarPref(store('rail')), 'rail');
    assert.equal(readSidebarPref(store('full')), 'full');
    assert.equal(readSidebarPref(store('wide')), '');
    assert.equal(readSidebarPref(store(null)), '');
    assert.equal(readSidebarPref({ getItem() { throw new Error('blocked'); } }), '');
    assert.equal(SIDEBAR_KEY, 'cc-otel.sidebar');
});

test('shortcut is Ctrl+Alt+B only, ignoring held keys, Shift, Meta and composition', () => {
    const ev = (over) => ({ code: 'KeyB', ctrlKey: true, altKey: true, shiftKey: false, metaKey: false, repeat: false, isComposing: false, ...over });
    assert.equal(isSidebarShortcut(ev()), true);
    assert.equal(isSidebarShortcut(ev({ code: 'KeyC' })), false);
    assert.equal(isSidebarShortcut(ev({ ctrlKey: false })), false);
    assert.equal(isSidebarShortcut(ev({ altKey: false })), false);
    assert.equal(isSidebarShortcut(ev({ shiftKey: true })), false);
    assert.equal(isSidebarShortcut(ev({ metaKey: true })), false);
    assert.equal(isSidebarShortcut(ev({ repeat: true })), false);
    assert.equal(isSidebarShortcut(ev({ isComposing: true })), false);
});

test('typing targets are recognised without the DOM', () => {
    const el = (tagName, extra = {}) => ({ tagName, isContentEditable: false, ...extra });
    assert.equal(isEditableTarget(el('INPUT')), true);
    assert.equal(isEditableTarget(el('TEXTAREA')), true);
    assert.equal(isEditableTarget(el('SELECT')), true);
    assert.equal(isEditableTarget(el('DIV', { isContentEditable: true })), true);
    assert.equal(isEditableTarget(el('BUTTON')), false);
    assert.equal(isEditableTarget(el('BODY')), false);
    assert.equal(isEditableTarget(null), false);
});
