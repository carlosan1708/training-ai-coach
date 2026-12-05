import type { WeeklyReport } from '../types/report';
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
  applied_report_id?: string;
}

export type AvatarBase = [AvatarId | null, number | null, string | null, string | null];
export type AvatarChange = AvatarId | { reportId: string };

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

export const isAvatarReportId = (id: unknown): id is string =>
  typeof id === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(id);

export class AvatarReportConflict extends Error {
  constructor() {
    super('Avatar report base changed or is unavailable.');
  }
}

export function canApplyAvatarReport(report: WeeklyReport, current: AvatarPreference | undefined,
  points: number | null | undefined): report is WeeklyReport & { id: string; avatar_suggestion: AvatarSuggestion } {
  const { id, avatar_suggestion: suggestion, week_end: weekEnd, avatar_base: base, avatar_base_level: level } = report;
  const currentBase = avatarBase(current);
  const [selected, acceptedLevel, cutoff] = currentBase;
  return isAvatarReportId(id) && isDateKey(weekEnd) && isAvatarSuggestion(suggestion)
    && Object.keys(suggestion).length === 2
    && isAvatarBase(base) && currentBase.every((value, index) => value === base[index])
    && (!selected || selected === suggestion.avatar_id)
    && (!cutoff || !isDateKey(cutoff) || cutoff <= weekEnd)
    && (acceptedLevel !== null || (typeof points === 'number' && Number.isFinite(points)))
    && level === effectiveAvatarLevel(points, current);
}

export function selectAvatar(current: AvatarPreference | undefined, id: AvatarId): AvatarPreference {
  if (!isAvatarId(id)) throw new Error('Invalid avatar.');
  if (current?.avatar_id === id) return current;
  return { ...current, avatar_id: id, revision: crypto.randomUUID() };
}

export function acceptAvatarReport(report: WeeklyReport, current: AvatarPreference | undefined,
  points: number): AvatarPreference {
  if (!canApplyAvatarReport(report, current, points)) throw new AvatarReportConflict();
  return { ...report.avatar_suggestion, accepted_through: report.week_end,
    revision: crypto.randomUUID(), applied_report_id: report.id };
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
