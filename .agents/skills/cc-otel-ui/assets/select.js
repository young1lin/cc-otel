// Offline reference. All values below are fixtures. In the dashboard use
// getModelColor() and the filter's real identifiers and selection contract.
const models = [
    ['atlas-large', '#7c4dff', 2841, 805200],
    ['atlas-small', '#9364ed', 1876, 610300],
    ['breeze-2', '#00a4c2', 1210, 430600],
    ['breeze-2-fast', '#008aaa', 938, 325500],
    ['cedar-large', '#ee9133', 855, 308100],
    ['cedar-small', '#d98332', 673, 241100],
    ['delta-3', '#397dce', 421, 196100],
    ['delta-3-preview-long-context-2026-10', '#458ee6', 366, 121000],
    ['ember-1', '#d64b67', 225, 89200],
    ['ember-1-mini', '#ec637f', 94, 62000],
].map(([id, color, requests, tokens]) => ({ id, color, requests, tokens }));

const picker = document.querySelector('#picker');
const field = picker.querySelector('.field');
const input = picker.querySelector('input');
const menu = picker.querySelector('.options');
const list = picker.querySelector('[role="listbox"]');
const selected = new Set();
let multiple = true;
let active = null;

function updateResults() {
    const names = [...selected];
    const summary = !names.length ? 'All Models' : names.length === 1 ? names[0] : names.length + ' models';
    if (menu.hidden) input.value = summary;
    document.querySelector('#selection').textContent = names.length
        ? 'Showing ' + names.join(', ') : 'Showing all models';
    const rows = models.filter(model => !names.length || selected.has(model.id));
    document.querySelector('tbody').replaceChildren(...rows.map(model => {
        const row = document.createElement('tr');
        const title = document.createElement('th');
        title.scope = 'row';
        title.style.setProperty('--dot', model.color);
        title.textContent = model.id;
        row.append(title);
        for (const value of [model.requests, model.tokens]) {
            row.insertCell().textContent = value.toLocaleString('en-US');
        }
        return row;
    }));
}

function position() {
    if (menu.hidden) return;
    const rect = field.getBoundingClientRect();
    const above = rect.top - 10;
    const below = innerHeight - rect.bottom - 10;
    const flip = below < 268 && above > below;
    picker.classList.toggle('above', flip);
    const available = Math.max(0, Math.min(256, (flip ? above : below) - 12));
    list.style.setProperty('--available', available + 'px');
}

function highlight(row, scroll = true) {
    active?.removeAttribute('data-active');
    active = row;
    if (!row) return input.removeAttribute('aria-activedescendant');
    row.setAttribute('data-active', '');
    input.setAttribute('aria-activedescendant', row.id);
    if (!scroll) return;
    if (row === list.firstElementChild) list.scrollTop = 0;
    else row.scrollIntoView({ block: 'nearest' });
}

function renderOptions(preferred) {
    const query = input.value.trim().toLowerCase();
    const terms = query.split(/\s+/);
    const entries = [{ id: '', label: 'All Models' }, ...models];
    const matches = entries.filter(m => terms.every(term => (m.label || m.id).toLowerCase().includes(term)));
    document.querySelector('#empty').hidden = matches.length > 0;
    list.replaceChildren(...matches.map(model => {
        const row = document.createElement('div');
        row.id = 'choice-' + (model.id || 'all');
        row.dataset.value = model.id;
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', String(model.id ? selected.has(model.id) : !selected.size));
        if (model.id) row.style.setProperty('--dot', model.color);
        else row.setAttribute('data-reset', '');
        row.textContent = model.label || model.id;
        return row;
    }));
    highlight([...list.children].find(row => row.dataset.value === preferred) || list.firstElementChild);
}

function openMenu(query = '') {
    if (!menu.hidden) return;
    menu.hidden = false;
    picker.classList.add('open');
    input.readOnly = false;
    input.value = query;
    input.placeholder = 'Search models';
    input.setAttribute('aria-expanded', 'true');
    input.focus({ preventScroll: true });
    position();
    renderOptions(query ? undefined : [...selected][0]);
}

function closeMenu() {
    if (menu.hidden) return;
    menu.hidden = true;
    picker.classList.remove('open', 'above');
    input.setAttribute('aria-expanded', 'false');
    input.readOnly = true;
    highlight(null);
    updateResults();
}

function choose(row) {
    if (!row) return;
    const id = row.dataset.value;
    if (!id || !multiple) selected.clear();
    if (id) {
        if (selected.has(id)) selected.delete(id);
        else selected.add(id);
    }
    if (!multiple) return closeMenu();
    updateResults();
    renderOptions(id);
}

field.addEventListener('click', event => {
    if (menu.hidden) openMenu();
    else if (event.target.closest('.chevron')) closeMenu();
    else input.focus();
});
// Keep keyboard focus in the field while a pointer toggles choices.
picker.addEventListener('mousedown', event => {
    if (event.target !== input) event.preventDefault();
});
list.addEventListener('pointermove', event => {
    const row = event.target.closest('[role="option"]');
    if (row && row !== active) highlight(row, false);
});
list.addEventListener('click', event => choose(event.target.closest('[role="option"]')));
input.addEventListener('input', () => renderOptions());
input.addEventListener('keydown', event => {
    if (event.isComposing) return;
    const key = event.key;
    if (key === 'Tab') return closeMenu();
    if (menu.hidden) {
        if (['Enter', ' ', 'ArrowUp', 'ArrowDown'].includes(key)) openMenu();
        else if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) openMenu(key);
        else return;
    } else if (key === 'Escape') closeMenu();
    else if (key === 'Enter') choose(active);
    else if (key === 'ArrowUp') highlight(active?.previousElementSibling || active);
    else if (key === 'ArrowDown') highlight(active?.nextElementSibling || active);
    else return;
    event.preventDefault();
});
document.addEventListener('pointerdown', event => { if (!picker.contains(event.target)) closeMenu(); });
document.addEventListener('focusin', event => { if (!picker.contains(event.target)) closeMenu(); });
window.addEventListener('resize', position);
window.addEventListener('scroll', position, { passive: true });

// Only the demo lets the reader switch the selection contract.
for (const button of document.querySelectorAll('.segments button')) {
    button.addEventListener('click', () => {
        multiple = button.id === 'multiple';
        document.querySelector('#single').setAttribute('aria-pressed', String(!multiple));
        document.querySelector('#multiple').setAttribute('aria-pressed', String(multiple));
        list.setAttribute('aria-multiselectable', String(multiple));
        if (!multiple && selected.size > 1) selected.clear();
        updateResults();
    });
}
document.querySelector('#theme').addEventListener('click', event => {
    const root = document.documentElement;
    const light = root.dataset.theme === 'dark';
    root.dataset.theme = light ? 'light' : 'dark';
    event.currentTarget.textContent = light ? 'Dark mode' : 'Light mode';
});
updateResults();
