import { useEffect, useState } from 'react';
import { Box } from '@mui/material';
import FitnessCenterIcon from '@mui/icons-material/FitnessCenter';
import { useExerciseImages, type SavedExerciseMedia } from '../lib/useExerciseImages';
import { demoId, exerciseImageUrl } from '../lib/exerciseLibrary';

interface Props {
  gifUrl?: string;
  /** Library frames or a bundled demonstration thumbnail. */
  images?: string[];
  size?: number | string;
  height?: number | string;
  fit?: 'cover' | 'contain';
  rounded?: number;
  /** Set false to show only the first frame (e.g. list thumbnails). */
  animate?: boolean;
  alt?: string;
}

export function SavedExerciseGif({ exercise, hideMissing, ...props }: Omit<Props, 'images' | 'gifUrl'> & { exercise: SavedExerciseMedia; hideMissing?: boolean }) {
  const images = useExerciseImages(exercise);
  if (hideMissing && !exercise.gif_url && !images?.length) return null;
  return <ExerciseGif {...props} gifUrl={exercise.gif_url} images={images} />;
}

/**
 * Animated exercise demo. Prefers a real GIF url; otherwise cycles the
 * two library photo frames every 900ms, which reads like a GIF.
 */
export default function ExerciseGif(props: Props) {
  // A new source gets fresh failure/frame state, including after a broken custom GIF.
  const source = JSON.stringify([props.gifUrl ?? null, props.images ?? []]);
  return <ExerciseGifSource key={source} {...props} />;
}

function ExerciseGifSource({ gifUrl, images, size = 72, height = size, fit = 'cover', rounded = 2, animate = true, alt = 'exercise demo' }: Props) {
  const [frame, setFrame] = useState(0);
  const [failed, setFailed] = useState<string[]>([]);
  const id = demoId(images);
  const demo = id ? `/demos/${id}.gif` : undefined;
  const poster = id ? `/demos/${id}.jpg` : undefined;
  // Keep a broken custom URL visible as a missing preview while the user edits it.
  const sources = gifUrl ? [gifUrl] : [animate && demo, poster];
  const preferred = sources.find(url => url && !failed.includes(url));
  const frames = gifUrl ? [] : (images ?? []).map(exerciseImageUrl).filter(url => !failed.includes(url));
  const shouldCycle = !preferred && animate && frames.length > 1;

  useEffect(() => {
    if (!shouldCycle) return;
    const id = setInterval(() => setFrame((f) => (f + 1) % frames.length), 900);
    return () => clearInterval(id);
  }, [shouldCycle, frames.length]);

  const src = preferred || frames[frame] || frames[0];

  if (!src) {
    return (
      <Box
        component="span"
        role={alt ? 'img' : undefined}
        aria-label={alt || undefined}
        aria-hidden={!alt || undefined}
        sx={{
          width: size,
          height,
          borderRadius: rounded,
          bgcolor: 'grey.100',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          color: 'grey.400',
          flexShrink: 0,
        }}
      >
        <FitnessCenterIcon />
      </Box>
    );
  }

  return (
    <Box
      component="img"
      src={src}
      alt={alt}
      loading="lazy"
      onError={() => setFailed(previous => [...previous, src])}
      sx={{
        width: size,
        height,
        borderRadius: rounded,
        objectFit: id && src !== gifUrl ? 'contain' : fit,
        bgcolor: 'grey.100',
        flexShrink: 0,
      }}
    />
  );
}
