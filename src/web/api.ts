import type { GameStats } from '../core/stats';
import type { AiModel, SavedItem } from '../core/types';
import type { Game, GameSummary, Review, ReviewMap } from '../core/types';

export interface Settings {
  selfName: string;
  includeC: boolean;
  autoEpsilon: boolean;
  miaiModes: string[];
}
export type Engine = 'epsilon' | 'miai';
export interface Job {
  id: string;
  gameId: string;
  engine: Engine;
  status: 'queued' | 'running' | 'done' | 'failed';
  progress: number;
  error?: string;
}
export type EngineInfo = Record<Engine, { available: boolean; reason?: string }>;
export interface ImportResult {
  input: string;
  ok: boolean;
  gameId?: string;
  error?: string;
  existing?: boolean;
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { ...init, headers: { 'content-type': 'application/json' } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body as T;
}

export const api = {
  games: () => call<GameSummary[]>('/api/games'),
  game: (id: string) => call<Game>(`/api/games/${encodeURIComponent(id)}`),
  importGames: (urls: string[]) => call<ImportResult[]>('/api/import', { method: 'POST', body: JSON.stringify({ urls }) }),
  reviews: () => call<ReviewMap>('/api/reviews'),
  saveReview: (key: string, review: Review) => call<Review>('/api/reviews', { method: 'PUT', body: JSON.stringify({ key, review }) }),
  analyze: (id: string, engine: Engine) => call<Job>(`/api/games/${encodeURIComponent(id)}/analyze`, { method: 'POST', body: JSON.stringify({ engine }) }),
  jobs: () => call<Job[]>('/api/jobs'),
  engines: () => call<EngineInfo>('/api/engines'),
  saved: () => call<SavedItem[]>('/api/saved'),
  stats: () => call<{ games: GameStats[]; models: AiModel[] }>('/api/stats'),
  settings: () => call<Settings>('/api/settings'),
  saveSettings: (patch: Partial<Settings>) => call<Settings>('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),
};
