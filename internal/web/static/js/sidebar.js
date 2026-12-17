// Collapsible navigation column: 232px when full, a 64px icon rail, or an
// off-canvas drawer on phones. Pure helpers first; initSidebar wires the DOM.
import { state } from './state.js';

export const SIDEBAR_KEY = 'cc-otel.sidebar';
export const DRAWER_MAX = 720;
export const FULL_MIN = 1101;

export function readSidebarPref(storage) {
    try {
        const v = storage?.getItem(SIDEBAR_KEY);
        return v === 'rail' || v === 'full' ? v : '';
    } catch {
        return '';
    }
}

/** 'full' | 'rail' | 'drawer' for the current width and preference. */
export function sidebarMode(vw, pref, { open = false } = {}) {
    if (vw <= DRAWER_MAX) return open ? 'drawer' : 'rail';
    if (pref) return pref;
    return vw >= FULL_MIN ? 'full' : 'rail';
}

export function nextPref(mode) {
    return mode === 'full' ? 'rail' : 'full';
}

export function isEditableTarget(el) {
    if (!el || !el.tagName) return false;
    const tag = el.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
}

/** Ctrl+Alt+B, without Shift/Meta, never held or mid-composition. */
export function isSidebarShortcut(e) {
    return e.code === 'KeyB' && e.ctrlKey && e.altKey && !e.shiftKey && !e.metaKey && !e.repeat && !e.isComposing;
}

export function initSidebar({
    app = document.getElementById('app'),
    side = document.getElementById('sidebar'),
    toggle = document.getElementById('sidebar-toggle'),
    menuBtn = document.getElementById('menu-btn'),
    scrim = document.getElementById('drawer-scrim'),
    storage = globalThis.localStorage,
    onChange = () => {},
    onSettled = () => {},
} = {}) {
    if (!app || !side || !toggle) return { mode: () => app?.dataset.side || 'full', close: () => {} };
    let pref = state.sidebarPref || readSidebarPref(storage);
    let drawerOpen = false;
    let mode = null;
    let settleTimer = null;

    const isPhone = () => window.innerWidth <= DRAWER_MAX;

    function apply() {
        const next = sidebarMode(window.innerWidth, pref, { open: drawerOpen });
        if (next === mode) return;
        mode = next;
        app.dataset.side = mode;
        state.sidebarPref = pref;
        const expanded = mode === 'full';
        toggle.setAttribute('aria-expanded', String(expanded));
        toggle.title = expanded ? 'Collapse sidebar (Ctrl+Alt+B)' : 'Expand sidebar (Ctrl+Alt+B)';
        menuBtn?.setAttribute('aria-expanded', String(mode === 'drawer'));
        if (scrim) scrim.hidden = mode !== 'drawer';
        // An off-canvas drawer must not be reachable by Tab on phones.
        side.inert = isPhone() && mode !== 'drawer';
        onChange(mode);
        clearTimeout(settleTimer);
        settleTimer = setTimeout(onSettled, 200);
    }

    function persist() {
        try { storage?.setItem(SIDEBAR_KEY, pref); } catch { /* storage may be blocked */ }
    }

    function closeDrawer({ focusMenu = true } = {}) {
        if (!drawerOpen) return;
        drawerOpen = false;
        apply();
        if (focusMenu) menuBtn?.focus();
    }

    toggle.addEventListener('click', () => {
        if (isPhone()) {
            drawerOpen = !drawerOpen;
            apply();
            if (drawerOpen) (side.querySelector('.ni[aria-current="page"]') || side.querySelector('.ni'))?.focus();
            return;
        }
        pref = nextPref(mode);
        persist();
        apply();
    });

    menuBtn?.addEventListener('click', () => {
        drawerOpen = true;
        apply();
        (side.querySelector('.ni[aria-current="page"]') || side.querySelector('.ni'))?.focus();
    });
    scrim?.addEventListener('click', () => closeDrawer());
    // Choosing a destination on a phone dismisses the drawer; the theme switch stays open.
    side.addEventListener('click', (e) => {
        if (drawerOpen && e.target.closest?.('.ni')) closeDrawer();
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && drawerOpen) {
            e.preventDefault();
            closeDrawer();
            return;
        }
        if (!isSidebarShortcut(e)) return;
        // Leave typing fields and open dialogs alone.
        if (isEditableTarget(e.target) || e.target.closest?.('dialog[open]')) return;
        e.preventDefault();
        if (isPhone()) {
            drawerOpen = !drawerOpen;
            apply();
            return;
        }
        pref = nextPref(mode);
        persist();
        apply();
    });

    let resizeTimer = null;
    window.addEventListener('resize', () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(() => {
            if (!isPhone()) drawerOpen = false;
            apply();
        }, 60);
    });

    apply();
    return {
        mode: () => mode,
        close: closeDrawer,
    };
}
