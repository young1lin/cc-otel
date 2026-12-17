import { enhanceSelect } from './select.js';

// Shared time-bucket control, used by the Token Rate panel and the Intraday
// chart. Both offer the same 5/10/15/30/60-minute choices, so the constants and
// the dropdown factory live here rather than being duplicated per panel.

export const BUCKET_CHOICES = new Set([5, 10, 15, 30, 60]);

export function normalizeBucket(n) {
    return BUCKET_CHOICES.has(n) ? n : 30;
}

// Fine buckets are only readable over a short span: a 5-minute bucket across
// 7 days is ~2000 slots per model.
export function recommendedBucketForSpan(spanDays) {
    return spanDays <= 1 ? 5 : 30;
}

// Programmatic changes follow the range without triggering another load.
export function makeBucketDropdown(select, onPick) {
    if (!select) return null;
    const picker = enhanceSelect(select);
    select.addEventListener('change', () => onPick(select.value));
    return {
        setValue(value) {
            select.value = String(value);
            picker?.sync();
        },
    };
}
