import type { Game, GameSummary, Review, ReviewMap } from '../core/types';

export interface Settings {
  selfName: string;
  includeC: boolean;
}
export interface ImportResult {
  input: string;
  ok: boolean;
  gameId?: string;
  error?: string;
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
  importNaga: (urls: string[]) => call<ImportResult[]>('/api/import', { method: 'POST', body: JSON.stringify({ urls }) }),
  reviews: () => call<ReviewMap>('/api/reviews'),
  saveReview: (key: string, review: Review) => call<Review>('/api/reviews', { method: 'PUT', body: JSON.stringify({ key, review }) }),
  settings: () => call<Settings>('/api/settings'),
  saveSettings: (patch: Partial<Settings>) => call<Settings>('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),
};
