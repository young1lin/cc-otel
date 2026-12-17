import { getModelColor } from './theme.js';

// The native select owns the value and change event. The popover renders a
// snapshot of its options so live data can refresh without losing a search.
export function matchingOptions(options, query) {
    const words = query.trim().toLowerCase().split(/\s+/);
    return options.filter(option => {
        const label = option.label.toLowerCase();
        return words.every(word => label.includes(word));
    });
}

export function pickerPosition(rect, viewport, minWidth, height, inline = false) {
    const margin = 10;
    const width = Math.min(Math.max(rect.width, minWidth), viewport.width - 2 * margin);
    const left = Math.max(margin, Math.min(rect.right - width, viewport.width - width - margin));
    const joined = inline && width === rect.width && left === rect.right - rect.width;
    const gap = joined ? 0 : 4;
    const below = viewport.height - rect.bottom - gap - margin;
    const above = rect.top - gap - margin;
    const flip = below < height && above > below;
    return {
        joined,
        flip,
        style: {
            width: width + 'px',
            left: left + 'px',
            top: flip ? 'auto' : rect.bottom + gap + 'px',
            bottom: flip ? viewport.height - rect.top + gap + 'px' : 'auto',
            maxHeight: Math.min(height, Math.max(0, flip ? above : below)) + 'px',
        },
    };
}

export function enhanceSelect(select) {
    // Older browsers keep their working native control.
    if (!select || !HTMLElement.prototype.showPopover) return null;
    const kind = select.dataset.picker || 'time';
    const name = select.getAttribute('aria-label') || kind;
    const id = select.id + '-list';
    const wrap = document.createElement('span');
    wrap.className = 'picker';
    wrap.dataset.kind = kind;
    wrap.innerHTML = `
        <button type="button" class="picker-trigger" aria-haspopup="listbox" aria-expanded="false">
            <span class="picker-label"></span>
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="m4 6 4 4 4-4"/></svg>
        </button>
        <span class="picker-search" hidden>
            <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3 3"/></svg>
            <input role="combobox" aria-autocomplete="list" aria-expanded="true" autocomplete="off" spellcheck="false">
        </span>
        <div class="picker-menu" popover="manual">
            <div class="picker-list" role="listbox" tabindex="-1"></div>
            <div class="picker-empty" role="status" hidden>No matches</div>
        </div>`;
    const trigger = wrap.querySelector('button');
    const label = wrap.querySelector('.picker-label');
    const popup = wrap.querySelector('.picker-menu');
    const search = wrap.querySelector('input');
    const list = wrap.querySelector('.picker-list');
    const empty = wrap.querySelector('.picker-empty');
    trigger.id = select.id + '-trigger';
    trigger.setAttribute('aria-controls', id);
    list.id = id;
    list.setAttribute('aria-label', name);
    search.setAttribute('aria-controls', id);
    search.setAttribute('aria-label', 'Search ' + kind);
    select.after(wrap);
    select.hidden = true;

    let session = null;
    let options = [];
    let visible = [];
    let active = -1;
    let control = list;
    let selectedValue;

    function position() {
        const rect = trigger.getBoundingClientRect();
        const width = document.documentElement.clientWidth;
        const height = window.innerHeight;
        if (!rect.width || rect.bottom <= 0 || rect.top >= height) return close(false);
        // Search replaces the field label. Only the options use the top layer.
        const desired = 12 + Math.min(8, options.length) * 32;
        const minWidth = kind === 'time' ? 116 : kind === 'month' ? 144 : 220;
        const pos = pickerPosition(rect, { width, height }, minWidth, desired, control === search);
        if (control === search) search.placeholder = rect.width < 150 ? 'Search' : 'Search ' + kind;
        wrap.classList.toggle('picker-joined', pos.joined);
        wrap.classList.toggle('opens-above', pos.flip);
        Object.assign(popup.style, pos.style);
    }

    function highlight(index, block = 'nearest') {
        list.children[active]?.removeAttribute('data-active');
        active = index;
        const row = list.children[index];
        if (!row) {
            control.removeAttribute('aria-activedescendant');
            return;
        }
        row.setAttribute('data-active', '');
        control.setAttribute('aria-activedescendant', row.id);
        if (block) {
            if (index === 0) list.scrollTop = 0;
            else row.scrollIntoView({ block });
        }
    }

    function render(preferred = select.value) {
        visible = matchingOptions(options, search.value);
        empty.hidden = visible.length > 0;
        const rows = visible.map(({ value, label }, i) => {
            const row = document.createElement('div');
            row.className = 'picker-option';
            row.id = id + '-' + i;
            row.setAttribute('role', 'option');
            row.setAttribute('aria-selected', String(value === select.value));
            row.textContent = label;
            if (kind === 'models' && value) row.style.setProperty('--model-color', getModelColor(value));
            if (!value) row.classList.add('picker-default');
            return row;
        });
        list.replaceChildren(...rows);
        const index = visible.findIndex(option => option.value === preferred);
        highlight(index < 0 && visible.length ? 0 : index, 'center');
    }

    function sync() {
        const selected = select.selectedOptions[0];
        const text = selected?.label || (kind === 'clients' ? 'Any client' : 'Any model');
        trigger.disabled = select.disabled || !selected;
        trigger.title = text;
        trigger.setAttribute('aria-label', name + ', ' + text);
        label.textContent = text;
        if (kind === 'models') {
            if (select.value) label.style.setProperty('--model-color', getModelColor(select.value));
            else label.style.removeProperty('--model-color');
        }
        if (!session) return;
        if (trigger.disabled) return close(false);
        const next = Array.from(select.options, option => ({ label: option.label, value: option.value }));
        // Preserve the active row and scroll offset on repeated SSE payloads.
        if (selectedValue === select.value && options.length && options.length === next.length && next.every((o, i) =>
            o.value === options[i].value && o.label === options[i].label)) return;
        selectedValue = select.value;
        const preferred = visible[active]?.value ?? select.value;
        options = next;
        position();
        render(preferred);
    }

    function close(restoreFocus) {
        if (!session) return;
        session.abort();
        session = null;
        wrap.classList.remove('picker-joined', 'opens-above');
        search.parentElement.hidden = true;
        trigger.tabIndex = 0;
        trigger.setAttribute('aria-expanded', 'false');
        control.removeAttribute('aria-activedescendant');
        popup.hidePopover();
        if (restoreFocus) trigger.focus({ preventScroll: true });
    }

    function open(initial = '') {
        if (session || trigger.disabled) return;
        session = new AbortController();
        const { signal } = session;
        const searchable = (kind === 'models' || kind === 'clients') && select.options.length > 7;
        control = searchable ? search : list;
        search.parentElement.hidden = !searchable;
        trigger.tabIndex = searchable ? -1 : 0;
        search.value = searchable ? initial : '';
        options = [];
        visible = [];
        trigger.setAttribute('aria-expanded', 'true');
        popup.showPopover();
        sync();
        control.focus({ preventScroll: true });
        const outside = event => { if (!wrap.contains(event.target)) close(false); };
        document.addEventListener('pointerdown', outside, { capture: true, signal });
        document.addEventListener('focusin', outside, { signal });
        window.addEventListener('resize', position, { signal });
        document.addEventListener('scroll', event => {
            if (!popup.contains(event.target)) position();
        }, { capture: true, signal });
        wrap.closest('dialog')?.addEventListener('close', () => close(false), { signal });
    }

    function choose(index) {
        const option = visible[index];
        if (!option) return;
        close(true);
        if (select.value === option.value) return;
        select.value = option.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
    }

    trigger.addEventListener('click', () => session ? close(true) : open());
    trigger.addEventListener('keydown', event => {
        if (event.isComposing) return;
        if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
        const printable = event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey;
        if (!printable && !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        open(printable ? event.key : '');
        if (printable && control === list) jump(event.key);
    });
    search.addEventListener('input', () => render(null));
    function jump(key) {
        const index = visible.findIndex(option => option.label.toLowerCase().startsWith(key.toLowerCase()));
        if (index >= 0) highlight(index);
    }
    wrap.addEventListener('keydown', event => {
        if (!session || event.target === trigger || event.isComposing) return;
        event.stopPropagation();
        const key = event.key;
        if (key === 'Tab') return close(true);
        if (key === 'Escape') close(true);
        else if (key === 'Enter' || (key === ' ' && control === list)) choose(active);
        else if (key === 'ArrowDown') highlight(Math.min(active + 1, visible.length - 1));
        else if (key === 'ArrowUp') highlight(Math.max(active - 1, 0));
        else if (key === 'Home' && !search.value) highlight(0);
        else if (key === 'End' && !search.value) highlight(visible.length - 1);
        else if (control === list && key.length === 1) jump(key);
        else return;
        event.preventDefault();
    });
    list.addEventListener('pointermove', event => {
        const row = event.target.closest('[role="option"]');
        if (row && row !== list.children[active]) highlight([...list.children].indexOf(row), false);
    });
    list.addEventListener('click', event => {
        const row = event.target.closest('[role="option"]');
        if (row) choose([...list.children].indexOf(row));
    });
    select.addEventListener('change', sync);
    new MutationObserver(sync).observe(select, { childList: true, attributes: true, attributeFilter: ['disabled'] });
    sync();
    return { sync, close: () => close(false) };
}
