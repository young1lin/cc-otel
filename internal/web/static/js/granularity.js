const GRAINS = new Set(['day', 'week', 'month']);

export function syncGranularityButtons(buttons, granularity) {
    const selected = GRAINS.has(granularity) ? granularity : 'day';
    buttons.forEach((button) => {
        const active = button.dataset.gran === selected;
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
}
