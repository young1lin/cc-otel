// Central mutable state shared across modules during the ESM refactor.
// Property access only — no rebinding (ES Modules forbid reassigning imported bindings).
export const state = {
    source: 'claude',
    view: 'overview',
    // '' = follow the width; 'rail' | 'full' once the user has toggled it.
    sidebarPref: '',
    currentRange: 'today',
    customFrom: '',
    customTo: '',
    isDark: true,
    chartMetric: 'tokens',
    // '' = automatic (day under 60 days, month from 60 days); 'day' | 'week' | 'month' once chosen.
    chartGranularity: '',
    // End index of the visible chart window; null = the latest buckets.
    chartWin: null,
    chartCap: null,
  chartWeekBuckets: null, // window size chosen by hand on the navigator; null = computed capacity
    // Last built chart buckets and model order, shared with the history navigator.
    chartBuckets: [],
    chartOrder: [],
    // True when the range spans LONG_RANGE_DAYS or more (week/month grain available).
    chartLong: false,
    // model name → service that used it most in the current range (client tag in the ranking).
    modelClients: new Map(),
    // Range-scoped totals that have no dashboard field: sessions (the sidebar count).
    counts: { sessions: 0 },
    lastUpdateUnix: 0,
    selectedDayDate: '',
    customRangeFlatpickr: null,
    mainChart: null,
    hourlyChart: null,
    hourdayChart: null,
    hourdayClient: '',
    hourdayModel: '',
    rateChart: null,
    rateMethod: 'weighted',
    rateTokens: 'out',
    rateBucket: 5,
    rateSpan: null,
    rateLegendFocus: null,
    intradayBucket: 5,
    intradaySpan: null,
    mainLegendFocus: null,
    intradayLegendFocus: null,
    hourdayLegendFocus: null,
    // Latest dashboard payload and the previous-window payload behind the deltas.
    dash: null,
    prevDash: null,
    // Per-day rows (/api/calendar) for the selected range: heat marks, Today menu, scope line.
    calendar: [],
    clients: [],
    sseRefreshTimer: null,
    sseReconnectTimer: null,
    sseBackoff: 1000,
    sseConnected: false,
    statusTimer: null,
    dailyDetailView: 'day',
    durationStatsRows: [],
    durationSort: { key: 'avg_duration_ms', dir: 'desc' },
    lastSeenTodayYMD: null,
};

export const paging = {
    daily:    { page: 1, pageSize: 12, total: 0 },
    sessions: { page: 1, pageSize: 20, total: 0 },
    requests: { page: 1, pageSize: 20, total: 0 },
};

export const SSE_BACKOFF_MAX = 30000;
