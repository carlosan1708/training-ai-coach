import type { MeasurementEntry, MeasurementMetric } from '../types/measurement';

export const metricSeriesKey = (metric: Pick<MeasurementMetric, 'key' | 'unit'>) => JSON.stringify([metric.key, metric.unit]);
export const measurementSourceKey = (entry: Pick<MeasurementEntry, 'source_name' | 'method'>) => JSON.stringify([entry.source_name.trim().toLowerCase(), entry.method.trim().toLowerCase()]);

export const PRIMARY_TREND_METRICS = [
  { key: 'weight_kg', unit: 'kg' },
  { key: 'body_fat_pct', unit: '%' },
  { key: 'muscle_mass_kg', unit: 'kg' },
  { key: 'body_score', unit: 'score' },
] as const;

export const MUSCLE_ALTERNATIVE = { key: 'skeletal_muscle_kg', unit: 'kg' } as const;
export const SUMMARY_METRIC_KEYS = ['weight_kg', 'body_fat_pct', 'waist_cm', 'muscle_mass_kg', 'skeletal_muscle_kg', 'body_fat_kg', 'body_score'] as const;
const OVERVIEW_METRICS = [...PRIMARY_TREND_METRICS, MUSCLE_ALTERNATIVE];
export const isOverviewMetric = (metric: Pick<MeasurementMetric, 'key' | 'unit'>) =>
  OVERVIEW_METRICS.some(candidate => candidate.key === metric.key && candidate.unit === metric.unit);

/** Dates have no intraday ordering. Aggregate repeats without changing the saved facts. */
export function metricTrendPoints(entries: MeasurementEntry[], metric: Pick<MeasurementMetric, 'key' | 'unit'>, source: string) {
  const days = new Map<string, number[]>();
  for (const entry of entries) {
    if (!entry.measured_at || measurementSourceKey(entry) !== source) continue;
    const value = entry.metrics.find(candidate => metricSeriesKey(candidate) === metricSeriesKey(metric))?.value;
    if (value === undefined || !Number.isFinite(value) || value < 0) continue;
    days.set(entry.measured_at, [...(days.get(entry.measured_at) ?? []), value]);
  }
  return [...days].sort(([a], [b]) => a.localeCompare(b)).map(([date, values]) => {
    values.sort((a, b) => a - b);
    const middle = Math.floor(values.length / 2);
    const value = values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
    return { date, value, count: values.length };
  });
}
