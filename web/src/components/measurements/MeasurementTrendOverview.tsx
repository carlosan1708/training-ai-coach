import { useId, useMemo, useState } from 'react';
import { Box, Card, CardContent, FormControl, InputLabel, MenuItem, Select, Skeleton, Stack, Typography } from '@mui/material';
import { Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { useTranslation } from 'react-i18next';
import { measurementSourceKey, metricTrendPoints, MUSCLE_ALTERNATIVE, PRIMARY_TREND_METRICS } from '../../lib/measurementTrends';
import type { MeasurementEntry } from '../../types/measurement';

type TrendMetric = (typeof PRIMARY_TREND_METRICS)[number];

function TrendCard({ metric, sources, loading }: { metric: TrendMetric; sources: Map<string, MeasurementEntry[]>; loading: boolean }) {
  const { t } = useTranslation();
  const id = useId();
  const [selectedSeries, setSelectedSeries] = useState('');
  const metrics = metric.key === 'muscle_mass_kg' ? [metric, MUSCLE_ALTERNATIVE] : [metric];
  const series = metrics.flatMap(candidate => [...sources].flatMap(([sourceKey, records]) => {
    const points = metricTrendPoints(records, candidate, sourceKey);
    const latest = points.at(-1);
    return latest ? [{ key: JSON.stringify([candidate.key, sourceKey]), source: records[0], metric: candidate, points, latest: latest.date }] : [];
  })).sort((a, b) => Number(b.points.length > 1) - Number(a.points.length > 1) || b.latest.localeCompare(a.latest));
  const active = series.find(option => option.key === selectedSeries) ?? series[0];
  const title = t(`measurementWorkspace.trendTitles.${metric.key}`, { defaultValue: t(`measurementWorkspace.metrics.${metric.key}`) });
  const seriesLabel = (item: (typeof series)[number]) => {
    const method = ({ manual: 'methodManual', bia: 'methodBia', anthropometric: 'methodAnthro' } as Record<string, string>)[item.source.method] ?? 'methodUnknown';
    const parts = [item.source.source_name, t(`measurementWorkspace.${method}`)];
    if (metric.key === 'muscle_mass_kg') parts.push(t(`measurementWorkspace.metrics.${item.metric.key}`));
    return parts.join(' · ');
  };

  return <Card component="section" aria-labelledby={id} variant="outlined" data-testid={`measurement-trend-${metric.key}`} sx={{ minWidth: 0 }}>
    <CardContent>
      <Stack spacing={1.5}>
        <Typography id={id} component="h2" variant="subtitle1" fontWeight={800}>{title}</Typography>
        {series.length > 1 ? <FormControl size="small" fullWidth>
          <InputLabel id={`${id}-source`}>{t('measurementWorkspace.sourceFilter')}</InputLabel>
          <Select labelId={`${id}-source`} label={t('measurementWorkspace.sourceFilter')} value={active.key} onChange={event => setSelectedSeries(event.target.value)}>
            {series.map(option => <MenuItem key={option.key} value={option.key}>{seriesLabel(option)}</MenuItem>)}
          </Select>
        </FormControl> : active && <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>{seriesLabel(active)}</Typography>}
        {loading ? <Skeleton variant="rounded" height={190} /> : active ?
          <Box sx={{ minWidth: 0 }}>
            <ResponsiveContainer width="100%" height={190} minWidth={0}>
              <LineChart data={active.points} margin={{ top: 12, right: 16, left: 0, bottom: 0 }}>
                <XAxis dataKey="date" tick={{ fontSize: 11 }} minTickGap={24} />
                <YAxis domain={['auto', 'auto']} width={45} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Line type="linear" dataKey="value" name={title} unit={metric.unit === 'score' ? undefined : ` ${metric.unit}`}
                  stroke="#6d28d9" strokeWidth={2.5} dot={{ r: 3 }} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </Box> : <Box sx={{ minHeight: 190, display: 'grid', placeItems: 'center', textAlign: 'center' }}>
            <Typography variant="body2" color="text.secondary">{t('measurementWorkspace.noTrendReadings')}</Typography>
          </Box>}
        {active?.points.length === 1 && <Typography variant="caption" color="text.secondary">{t('measurementWorkspace.noTrend')}</Typography>}
        {active?.points.some(point => point.count > 1) && <Typography variant="caption" color="text.secondary">{t('measurementWorkspace.dailyMedian')}</Typography>}
      </Stack>
    </CardContent>
  </Card>;
}

export default function MeasurementTrendOverview({ entries, days, onDaysChange, loading }: {
  entries: MeasurementEntry[]; days: number; onDaysChange: (days: number) => void; loading: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const sources = useMemo(() => {
    const groups = new Map<string, MeasurementEntry[]>();
    for (const entry of entries) {
      const key = measurementSourceKey(entry);
      const records = groups.get(key);
      if (records) records.push(entry);
      else groups.set(key, [entry]);
    }
    return groups;
  }, [entries]);
  return <Stack spacing={2} data-testid="measurement-trends">
    <FormControl size="small" sx={{ width: { xs: '100%', sm: 220 } }}>
      <InputLabel id={id}>{t('measurementWorkspace.range')}</InputLabel>
      <Select labelId={id} value={days} label={t('measurementWorkspace.range')} onChange={event => onDaysChange(Number(event.target.value))}>
        {[30, 90, 180, 365, 730].map(value => <MenuItem key={value} value={value}>{t('measurementWorkspace.days', { count: value })}</MenuItem>)}
      </Select>
    </FormControl>
    <Box sx={{ display: 'grid', gridTemplateColumns: { xs: 'minmax(0, 1fr)', md: 'repeat(2, minmax(0, 1fr))' }, gap: 2 }}>
      {PRIMARY_TREND_METRICS.map(metric => <TrendCard key={metric.key} metric={metric} sources={sources} loading={loading} />)}
    </Box>
  </Stack>;
}
