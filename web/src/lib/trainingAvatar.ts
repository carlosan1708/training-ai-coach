import { isDateKey } from './dates';
import { POINTS_PER_LEVEL } from './workoutPoints';

const ageBands = ['20-34', '35-54', '55-69', '70-mas'] as const;
const styles = ['hombre', 'mujer'] as const;
export type AvatarId = `${typeof styles[number]}-${typeof ageBands[number]}`;
export const avatarCatalog = styles.flatMap(style => ageBands.map(band => ({
  id: `${style}-${band}` as AvatarId,
  style,
  range: band === '70-mas' ? '70+' : band.replace('-', '–'),
})));

export interface AvatarSuggestion {
  avatar_id: AvatarId;
  level: number;
}

export interface AvatarPreference {
  avatar_id: AvatarId;
  level?: number;
  accepted_through?: string;
  revision?: string;
}

export type AvatarBase = [AvatarId | null, number | null, string | null, string | null];
export type AvatarChange = AvatarId | { suggestion: AvatarSuggestion; weekEnd: string; base?: AvatarBase };

export function isAvatarId(value: unknown): value is AvatarId {
  return avatarCatalog.some(avatar => avatar.id === value);
}

export function isAvatarSuggestion(value: unknown): value is AvatarSuggestion {
  if (!value || typeof value !== 'object') return false;
  const { avatar_id, level } = value as Partial<AvatarSuggestion>;
  return isAvatarId(avatar_id) && typeof level === 'number' && Number.isInteger(level) && level >= 1 && level <= 10;
}

export function effectiveAvatarLevel(total: number | null | undefined, preference?: AvatarPreference): number {
  if (isAvatarSuggestion(preference)) return preference.level;
  const points = typeof total === 'number' && Number.isFinite(total) ? total : 0;
  return Math.max(1, Math.min(10, Math.floor(points / POINTS_PER_LEVEL) + 1));
}

export function avatarBase(preference?: AvatarPreference): AvatarBase {
  return [
    isAvatarId(preference?.avatar_id) ? preference.avatar_id : null,
    isAvatarSuggestion(preference) ? preference.level : null,
    typeof preference?.accepted_through === 'string' ? preference.accepted_through : null,
    typeof preference?.revision === 'string' ? preference.revision : null,
  ];
}

export function isAvatarBase(value: unknown): value is AvatarBase {
  return Array.isArray(value) && value.length === 4
    && (value[0] === null || isAvatarId(value[0]))
    && (value[1] === null || isAvatarSuggestion({ avatar_id: value[0], level: value[1] }))
    && (value[2] === null || typeof value[2] === 'string')
    && (value[3] === null || typeof value[3] === 'string');
}

export function changeAvatar(current: AvatarPreference | undefined, change: AvatarChange): AvatarPreference {
  if (typeof change === 'string') {
    if (!isAvatarId(change)) throw new Error('Invalid avatar.');
    if (current?.avatar_id === change) return current;
    return { ...current, avatar_id: change, revision: crypto.randomUUID() };
  }
  const { suggestion, weekEnd, base } = change;
  const currentBase = avatarBase(current);
  const [selected, , cutoff] = currentBase;
  if (!isAvatarSuggestion(suggestion) || !isDateKey(weekEnd) || !isAvatarBase(base)
    || !currentBase.every((value, index) => value === base[index])
    || (selected && selected !== suggestion.avatar_id)
    || (cutoff && isDateKey(cutoff) && cutoff > weekEnd)) {
    throw new Error('Avatar preference changed or suggestion is invalid.');
  }
  return { avatar_id: suggestion.avatar_id, level: suggestion.level, accepted_through: weekEnd, revision: crypto.randomUUID() };
}

export function defaultAvatarId(age?: number): AvatarId {
  if (typeof age !== 'number' || !Number.isInteger(age) || age < 20 || age > 120) return 'hombre-20-34';
  if (age >= 70) return 'hombre-70-mas';
  if (age >= 55) return 'hombre-55-69';
  if (age >= 35) return 'hombre-35-54';
  return 'hombre-20-34';
}

export function avatarCell(level: number) {
  const index = level - 1;
  return { column: index % 5, row: Math.floor(index / 5) };
}
