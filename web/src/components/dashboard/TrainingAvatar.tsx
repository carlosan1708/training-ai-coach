import { Box } from '@mui/material';
import { useTranslation } from 'react-i18next';
import { avatarCatalog, avatarCell, type AvatarSuggestion } from '../../lib/trainingAvatar';

export default function TrainingAvatar({ avatar_id, level }: AvatarSuggestion) {
  const { t } = useTranslation();
  const avatar = avatarCatalog.find(item => item.id === avatar_id)!;
  const { column, row } = avatarCell(level);
  return <Box sx={{ width: '100%', maxWidth: { xs: 144, sm: 176 }, position: 'relative',
    aspectRatio: '396.6 / 396.5', overflow: 'hidden', borderRadius: 2 }}>
    <Box component="img" src={`${import.meta.env.BASE_URL}avatars/${avatar.id}.jpg`}
      alt={t('trainingAvatar.image', { character: t(`trainingAvatar.${avatar.style}`, { range: avatar.range }), level })}
      decoding="async" sx={{ position: 'absolute', width: '500%', height: '200%', maxWidth: 'none',
        left: `${-column * 100}%`, top: `${-row * 100}%` }} />
  </Box>;
}
