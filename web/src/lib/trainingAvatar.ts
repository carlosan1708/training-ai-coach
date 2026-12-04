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
}

export function isAvatarId(value: unknown): value is AvatarId {
  return avatarCatalog.some(avatar => avatar.id === value);
}

export function isAvatarSuggestion(value: unknown): value is AvatarSuggestion {
  if (!value || typeof value !== 'object') return false;
  const { avatar_id, level } = value as Partial<AvatarSuggestion>;
  return isAvatarId(avatar_id) && typeof level === 'number' && Number.isInteger(level) && level >= 1 && level <= 10;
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
