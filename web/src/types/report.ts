import type { AvatarBase, AvatarSuggestion } from '../lib/trainingAvatar';

export interface WeeklyReportStats {
  week_start: string;
  week_end: string;
  sessions: number;
  routines_done: string[];
  total_volume_kg: number;
  prev_volume_kg: number;
  volume_change_pct?: number | null;
  weight_start_kg?: number | null;
  weight_end_kg?: number | null;
  weight_delta_kg?: number | null;
  weight_source?: { source_name: string; method: string; aggregation?: string } | null;
  completed_sets?: number;
  weight_day_count?: number;
  avg_energy?: number | null;
}

export interface WeeklyReport {
  id?: string;
  week_start: string;
  week_end: string;
  headline: string;
  summary: string;
  workout_recap?: string;
  workout_recap_language?: string;
  avatar_suggestion?: AvatarSuggestion;
  avatar_base?: AvatarBase;
  avatar_base_level?: number;
  wins: string[];
  focus_next_week: string[];
  stats: WeeklyReportStats;
  created_at?: unknown;
}
