import { getModelColor } from './theme.js';

// Shared isolate behavior for the dashboard charts.
//
// Clicking a legend entry isolates that model; clicking it again — or the
// "All models" button — restores every series. ECharts' own multi-select
// legend cannot express "isolate", so selection is driven from our own state
// and pushed back into the chart.

// legendSelectedMap turns a focus model into ECharts' legend.selected map.
// A null focus selects every model.
export function legendSelectedMap(models, focus) {
    const sel = {};
    for (const m of models) sel[m] = !focus || m === focus;
    return sel;
}

// Past this many models a plain legend wraps and eats the plot area, so it
// switches to a single scrolling row.
const SCROLL_LEGEND_MIN_MODELS = 8;

function useScrollLegend(models) {
    return models.length >= SCROLL_LEGEND_MIN_MODELS;
}

// legendOption builds the legend config shared by the dashboard charts.
export function legendOption(models, c, focus, { width, swatches } = {}) {
    // Keep long names on one line in narrow cards.
    const fits = !width || models.reduce((px, m) => px + 44 + m.length * 7, 0) < width * 0.92;
    return {
        type: !fits || useScrollLegend(models) ? 'scroll' : 'plain',
        top: 4,
        left: 'center',
        width: '92%',
        selectedMode: 'multiple',
        itemGap: 14,
        itemHeight: 10,
        textStyle: { color: c.tooltipText || c.legendText, fontSize: 11 },
        inactiveColor: c.legendText,
        pageIconColor: c.legendText,
        pageIconInactiveColor: c.dzBorder,
        pageTextStyle: { color: c.legendText },
        data: models.map((m, i) => ({
            name: m,
            icon: 'roundRect',
            itemStyle: swatches?.[i] ?? { color: getModelColor(m) },
        })),
        selected: legendSelectedMap(models, focus),
    };
}

// legendGridTop reports the vertical room the legend needs. The legend sits
// outside the grid, so the plot must start below it.
export function legendGridTop(models) {
    return useScrollLegend(models) ? 56 : 44;
}

// makeLegendFocus wires isolate behavior to one chart. getFocus/setFocus read
// and write the caller's state key, and getAllBtn resolves the "All models"
// button lazily, which keeps this module free of both state layout and the DOM.
export function makeLegendFocus({ getFocus, setFocus, getAllBtn, onApplied }) {
    function syncAllBtn() {
        const btn = getAllBtn?.();
        if (btn) btn.style.display = getFocus() ? '' : 'none';
    }

    // Validate before the first paint so a missing focus cannot hide the new data.
    function currentFocus(models) {
        if (getFocus() && !models.includes(getFocus())) setFocus(null);
        syncAllBtn();
        return getFocus();
    }

    function option(models, colors, opts) {
        return legendOption(models, colors, currentFocus(models), opts);
    }

    function apply(chart, models) {
        // setOption below makes ECharts emit legendselectchanged. Without this
        // guard the handler could not tell our own write from a user click and
        // would toggle the focus straight back off.
        chart.__legendFocusApplying = true;
        try {
            chart.setOption({ legend: { selected: legendSelectedMap(models, currentFocus(models)) } });
        } finally {
            chart.__legendFocusApplying = false;
        }
        onApplied?.(chart);
    }

    function bind(chart, models) {
        const btn = getAllBtn?.();
        if (btn) btn.onclick = () => clear(chart, models);
        chart.off('legendselectchanged');
        chart.on('legendselectchanged', (params) => {
            if (chart.__legendFocusApplying) return;
            toggle(chart, models, params.name);
        });
    }

    function toggle(chart, models, name) {
        setFocus(getFocus() === name ? null : name);
        apply(chart, models);
    }

    function clear(chart, models) {
        setFocus(null);
        apply(chart, models);
    }

    return { option, apply, bind, toggle, clear, syncAllBtn };
}
