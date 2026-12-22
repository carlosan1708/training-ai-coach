import { Box, Link, Stack, Typography } from '@mui/material';
import { useTranslation } from 'react-i18next';
import type { TrainingResearch } from '../../types/routine';

export default function TrainingSources({ research }: { research?: TrainingResearch }) {
  const { t } = useTranslation();
  if (!research) return null;
  const studies = Array.isArray(research.studies) ? research.studies.filter(item =>
    item && typeof item.title === 'string' && typeof item.published === 'string' && /^[1-9]\d{0,8}$/.test(item.pmid)) : [];
  if (research.status !== 'found' || !studies.length) {
    return <Typography variant="body2" color="text.secondary">
      {t(research.status === 'empty' ? 'trainingPlan.noStudies' : 'trainingPlan.searchUnavailable')}
    </Typography>;
  }
  return <Box component="details" sx={{ overflowWrap: 'anywhere', minWidth: 0 }}>
    <Typography component="summary" color="primary" variant="body2" fontWeight={650}
      sx={{ cursor: 'pointer', py: 1.5, minHeight: 48 }}>
      {t('trainingPlan.science')} ({studies.length})
    </Typography>
    <Typography variant="caption" color="text.secondary">
      {t('trainingPlan.scienceHint', { date: research.checked })}
    </Typography>
    <Stack component="ul" spacing={1} sx={{ pl: 2, my: 1 }}>
      {studies.map(study => <Box component="li" key={study.pmid}>
        <Link href={`https://pubmed.ncbi.nlm.nih.gov/${study.pmid}/`} target="_blank" rel="noopener noreferrer"
          variant="body2" sx={{ display: 'block', minHeight: 44, py: 0.5 }}>
          {study.title}
          <Typography component="span" display="block" variant="caption" color="text.secondary">
            {study.published} · PubMed {study.pmid}
          </Typography>
        </Link>
      </Box>)}
    </Stack>
  </Box>;
}
