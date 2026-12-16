import { useEffect, useState } from 'react';
import { loadExerciseLibrary, matchExercise, type LibraryExercise } from './exerciseLibrary';

export type SavedExerciseMedia = {
  name: string;
  library_id?: string;
  gif_url?: string;
  images?: string[];
};

// Resolve old prescriptions and snapshots at display time. Never write the match back to the record.
export function useExerciseImages({ name, library_id, gif_url, images }: SavedExerciseMedia) {
  const [library, setLibrary] = useState<LibraryExercise[]>();
  const missing = !gif_url && !images?.length && Boolean(name || library_id);

  useEffect(() => {
    if (!missing || library) return;
    let active = true;
    loadExerciseLibrary().then(items => {
      if (active) setLibrary(items);
    }).catch(() => { if (active) setLibrary([]); });
    return () => { active = false; };
  }, [missing, library]);

  if (!missing) return images;
  if (!library) return undefined;
  const linked = library_id && library.find(item => item.id === library_id);
  return (linked || matchExercise(library, name))?.images ?? [];
}
