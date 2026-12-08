import { Accordion, AccordionDetails, AccordionSummary, Box, Card, CardContent, Stack, Typography } from '@mui/material';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import { useTranslation } from 'react-i18next';
import { SUMMARY_METRIC_KEYS } from '../../lib/measurementTrends';
import type { FactualProgressDigest } from '../../types/measurement';
import MarkdownMessage from '../chat/MarkdownMessage';

export default function FactualProgressSummary({ digest }: { digest: FactualProgressDigest }) {
  const { t, i18n } = useTranslation();
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 });
  const change = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2, signDisplay: 'exceptZero' });
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeZone: 'UTC' });
  const showDate = (value: string) => date.format(new Date(value));
  const metrics = SUMMARY_METRIC_KEYS.flatMap(key => {
    const latest = digest.metrics?.filter(metric => metric.key === key)
      .sort((a, b) => b.latest_date.localeCompare(a.latest_date))[0];
    return latest ? [latest] : [];
  }).slice(0, 3);
  const workouts = digest.recent_90_days?.workouts.sessions ?? 0;

  return <Card variant="outlined" data-testid="measurement-factual-memory">
    <CardContent>
      <Stack spacing={1.5}>
        <Typography component="h2" variant="h6" fontWeight={800}>{t('measurementWorkspace.keyPoints')}</Typography>
        {metrics.length || workouts ? <Box component="ul" sx={{ my: 0, pl: 2.5, '& li + li': { mt: 1 } }}>
          {metrics.map(metric => {
            const changeUnit = metric.unit === '%' ? 'pp' : metric.unit;
            const period = metric.delta === null ? showDate(metric.latest_date)
              : [showDate(metric.baseline_date), showDate(metric.latest_date)].join(' – ');
            return <Box component="li" key={metric.key}>
              <Typography variant="body2">
                <Box component="strong">{t(`measurementWorkspace.metrics.${metric.key}`, { defaultValue: metric.label })}</Box>
                {' · '}{number.format(metric.latest_value)} {metric.unit}
                {metric.delta !== null && ` (${change.format(metric.delta)} ${changeUnit})`}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                {[metric.source_name, period].filter(Boolean).join(' · ')}
              </Typography>
            </Box>;
          })}
          {workouts > 0 && <Typography component="li" variant="body2">
            {t('measurementWorkspace.recentWorkouts', { count: workouts })}
          </Typography>}
        </Box> : <Typography variant="body2" color="text.secondary">
          {digest.counts?.measurement_dates ? t('measurementWorkspace.summaryDates', { count: digest.counts.measurement_dates })
            : t('measurementWorkspace.noSummaryPoints')}
        </Typography>}
        {digest.history_incomplete && <Typography variant="caption" color="text.secondary">
          {t('measurementWorkspace.summaryLimited')}
        </Typography>}
        <Accordion variant="outlined" disableGutters slotProps={{ transition: { unmountOnExit: true } }}>
          <AccordionSummary expandIcon={<ExpandMoreRoundedIcon />}>
            <Typography variant="body2" fontWeight={700}>{t('measurementWorkspace.fullReport')}</Typography>
          </AccordionSummary>
          <AccordionDetails sx={{ minWidth: 0 }}>
            <MarkdownMessage content={digest.summary} />
          </AccordionDetails>
        </Accordion>
      </Stack>
    </CardContent>
  </Card>;
}
