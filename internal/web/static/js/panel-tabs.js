// Page-level views (Overview, Sessions, Requests, Clients, Rate). Only one
// view is in the layout at a time; the sidebar is the only navigation.
export const VIEW_TITLES = {
    overview: 'Overview',
    sessions: 'Sessions',
    requests: 'Requests',
    clients: 'Clients',
    rate: 'Rate',
};

export function activateView(name, { doc = document, notify = true, onActivate = () => {} } = {}) {
    const view = doc.querySelector('.view[data-view="' + name + '"]');
    if (!view) return false;
    doc.querySelectorAll('.view').forEach((item) => {
        const on = item === view;
        item.hidden = !on;
        item.classList.toggle('is-active', on);
    });
    doc.querySelectorAll('.ni[data-view]').forEach((btn) => {
        if (btn.dataset.view === name) btn.setAttribute('aria-current', 'page');
        else btn.removeAttribute('aria-current');
    });
    const title = doc.getElementById('page-title');
    if (title) title.textContent = VIEW_TITLES[name] || name;
    doc.getElementById('app')?.setAttribute('data-view', name);
    if (notify) onActivate(name);
    return true;
}

export function initViews({ doc = document, onActivate = () => {}, onChange = () => {} } = {}) {
    const go = (name) => {
        if (!activateView(name, { doc, notify: false, onActivate })) return;
        onChange(name);
        onActivate(name);
    };
    doc.querySelectorAll('.ni[data-view]').forEach((btn) => {
        btn.addEventListener('click', () => go(btn.dataset.view));
    });
    doc.querySelectorAll('[data-open-view]').forEach((btn) => {
        btn.addEventListener('click', () => go(btn.dataset.openView));
    });
}
