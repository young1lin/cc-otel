// Standalone, synthetic data. Use the application's existing view model in production.
const usage = [
    { client: 'Claude Code', model: 'Claude Sonnet', requests: 1045, cents: 1832 },
    { client: 'Codex', model: 'GPT-5.2', requests: 726, cents: 1214 },
    { client: 'Cursor', model: 'Claude Sonnet', requests: 210, cents: 308 },
    { client: 'Cursor', model: 'GPT-5.2', requests: 84, cents: 112 },
    { client: 'OpenCode', model: 'DeepSeek', requests: 96, cents: 52 },
];

function groupedRows(key) {
    const groups = new Map();
    for (const row of usage) {
        const name = row[key];
        const group = groups.get(name) ?? { name, requests: 0, cents: 0 };
        group.requests += row.requests;
        group.cents += row.cents;
        groups.set(name, group);
    }
    return [...groups.values()].sort((a, b) => b.requests - a.requests);
}

// Automatic activation suits local panes that render without a network round trip.
function initTabs(list, onChange) {
    const tabs = [...list.querySelectorAll('[role="tab"]')];
    function activate(next) {
        for (const tab of tabs) {
            const selected = tab === next;
            tab.tabIndex = selected ? 0 : -1;
            tab.setAttribute('aria-selected', String(selected));
            document.getElementById(tab.getAttribute('aria-controls')).hidden = !selected;
        }
        onChange(next);
    }
    tabs.forEach((tab, index) => {
        tab.addEventListener('click', () => activate(tab));
        tab.addEventListener('keydown', event => {
            const last = tabs.length - 1;
            const next = {
                ArrowRight: index === last ? 0 : index + 1,
                ArrowLeft: index === 0 ? last : index - 1,
                Home: 0,
                End: last,
            }[event.key];
            if (next === undefined) return;
            event.preventDefault();
            activate(tabs[next]);
            tabs[next].focus();
        });
    });
    activate(tabs.find(tab => tab.getAttribute('aria-selected') === 'true'));
}

function initExport(root, getView) {
    const dialog = root.querySelector('dialog');
    const option = dialog.querySelector('#option');
    const formats = dialog.querySelectorAll('[data-format]');
    const save = dialog.querySelector('#save');
    const options = { csv: true, json: true };
    let format = 'csv';
    let file;

    // Use the same bytes for the preview, file size and download.
    function renderFile() {
        const { key, rows } = getView();
        const csv = format === 'csv';
        const records = rows.map(row => ({
            [key]: row.name, requests: row.requests, cost_usd: row.cents / 100,
        }));
        const lines = records.map(record =>
            ['"' + record[key].replaceAll('"', '""') + '"', record.requests, record.cost_usd].join(','));
        if (options.csv) lines.unshift([key, 'requests', 'cost_usd'].join(','));
        const text = csv ? lines.join('\r\n') : JSON.stringify(records, null, options.json ? 2 : 0);
        file = new Blob([text], { type: csv ? 'text/csv' : 'application/json' });
        const name = 'usage-by-' + key + '.' + format;
        for (const button of formats) {
            button.setAttribute('aria-pressed', String(button.dataset.format === format));
        }
        option.checked = options[format];
        dialog.querySelector('#option-name').textContent = csv ? 'Include headers' : 'Indent JSON';
        dialog.querySelector('#filename').textContent = name;
        dialog.querySelector('#metadata').textContent = rows.length + ' rows · ' + file.size + ' bytes';
        dialog.querySelector('#preview').textContent = text;
        save.textContent = 'Save ' + format.toUpperCase();
    }

    root.querySelector('#export').addEventListener('click', () => {
        renderFile();
        dialog.showModal();
        dialog.querySelector('[aria-pressed="true"]').focus();
    });
    for (const button of formats) {
        button.addEventListener('click', () => {
            format = button.dataset.format;
            renderFile();
        });
    }
    option.addEventListener('change', () => {
        options[format] = option.checked;
        renderFile();
    });
    for (const id of ['#close', '#cancel']) {
        dialog.querySelector(id).addEventListener('click', () => dialog.close());
    }
    save.addEventListener('click', () => {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(file);
        link.download = dialog.querySelector('#filename').textContent;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        dialog.close();
    });
}

function initUsage(root) {
    const theme = root.querySelector('#theme');
    const states = root.querySelectorAll('[data-state]');
    const retry = root.querySelector('#retry');
    const messages = {
        ready: '',
        loading: 'Loading usage…',
        empty: 'No requests in this period.',
        error: 'Usage could not be loaded.',
    };
    let state = 'ready';
    let key;
    let panel;
    let rows;

    function render() {
        for (const button of states) {
            button.setAttribute('aria-pressed', String(button.dataset.state === state));
        }
        root.querySelector('#notice').textContent = messages[state];
        root.querySelector('#export').disabled = state !== 'ready';
        retry.hidden = state !== 'error';
        panel.setAttribute('aria-busy', String(state === 'loading'));
        panel.replaceChildren();
        if (state !== 'ready') return;

        const table = root.querySelector('#grid').content.firstElementChild.cloneNode(true);
        table.querySelector('th').textContent = key === 'client' ? 'Client' : 'Model';
        for (const row of rows) {
            const tr = table.tBodies[0].insertRow();
            const label = document.createElement('th');
            label.scope = 'row';
            label.textContent = row.name;
            tr.append(label);
            tr.insertCell().textContent = row.requests.toLocaleString('en-US');
            tr.insertCell().textContent = '$' + (row.cents / 100).toFixed(2);
        }
        panel.append(table);
    }

    theme.addEventListener('click', () => {
        const html = document.documentElement;
        const dark = html.dataset.theme !== 'dark';
        html.dataset.theme = dark ? 'dark' : 'light';
        theme.querySelector('span').textContent = dark ? 'Light mode' : 'Dark mode';
    });
    for (const button of states) {
        button.addEventListener('click', () => {
            state = button.dataset.state;
            render();
        });
    }
    retry.addEventListener('click', () => {
        state = 'ready';
        render();
        panel.focus();
    });
    initTabs(root.querySelector('[role="tablist"]'), tab => {
        panel = document.getElementById(tab.getAttribute('aria-controls'));
        key = panel.id === 'clients' ? 'client' : 'model';
        rows = groupedRows(key);
        render();
    });
    initExport(root, () => ({ key, rows }));
}

initUsage(document.querySelector('.sample'));
