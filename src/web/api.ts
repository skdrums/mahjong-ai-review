import type { GameStats } from '../core/stats';
import type { AiModel, SavedItem } from '../core/types';
import type { Game, GameSummary, Kyoku, Review, ReviewMap } from '../core/types';

export interface Settings {
  selfName: string;
  includeC: boolean;
  autoEpsilon: boolean;
  miaiModes: string[];
}
export type Engine = 'epsilon' | 'miai' | 'pxr';
export interface Job {
  id: string;
  gameId: string;
  engine: Engine;
  status: 'queued' | 'running' | 'done' | 'failed';
  progress: number;
  error?: string;
  /** 失敗ではない知らせ(一部の局だけ解析できなかった、など) */
  note?: string;
}
/** PAIFUL の接続先が設定されているかと、ログイン中のメールアドレス */
export interface PaifulStatus {
  configured: boolean;
  email: string | null;
}
export type EngineInfo = Record<Engine, { available: boolean; reason?: string; setup?: { possible: boolean; running: boolean; step: string; percent: number; error?: string } }>;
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

export type Opponent = 'epsilon' | 'epsilon-sample' | 'simple';
export type PlaySpeed = 'fast' | 'normal' | 'slow';
export type PlayReview = 'kyoku' | 'game';
export interface PlayConfig { opponents: Opponent[]; speed: PlaySpeed; review: PlayReview; }
export interface PlayAuto { win: boolean; noCalls: boolean; tsumogiri: boolean; }
/** 対戦で選べる手。mj はサーバーに送り返すための印 */
export interface PlayAction {
  type: 'dahai' | 'reach' | 'ankan' | 'kakan' | 'chi' | 'pon' | 'daiminkan' | 'hora' | 'ryukyoku' | 'pass';
  pai?: string;
  tsumogiri?: boolean;
  consumed?: string[];
  mj?: string;
}
export interface PlayState {
  id: string;
  version: number;
  phase: 'playing' | 'kyoku_end' | 'finished';
  config: PlayConfig;
  auto: PlayAuto;
  humanSeat: number;
  names: string[];
  kinds: string[];
  kyoku: Kyoku | null;
  kyokuIndex: number;
  request: { kind: 'turn' | 'react'; actions: PlayAction[] } | null;
  thinking: number | null;
  scores: number[];
  notice: string;
  error: string;
  final: { scores: number[]; points: number[]; order: number[] } | null;
}

export const api = {
  play: () => call<PlayState | null>('/api/play'),
  playStart: (config: PlayConfig) => call<PlayState>('/api/play', { method: 'POST', body: JSON.stringify(config) }),
  playWait: (id: string, version: number) => call<PlayState>(`/api/play/${encodeURIComponent(id)}?v=${version}`),
  playAct: (id: string, a: PlayAction) => call<PlayState>(`/api/play/${encodeURIComponent(id)}/act`, { method: 'POST', body: JSON.stringify({ type: a.type, mj: a.mj }) }),
  playNext: (id: string) => call<PlayState>(`/api/play/${encodeURIComponent(id)}/next`, { method: 'POST', body: '{}' }),
  playAuto: (id: string, auto: Partial<PlayAuto>) => call<PlayState>(`/api/play/${encodeURIComponent(id)}/auto`, { method: 'POST', body: JSON.stringify(auto) }),
  games: () => call<GameSummary[]>('/api/games'),
  game: (id: string) => call<Game>(`/api/games/${encodeURIComponent(id)}`),
  importGames: (urls: string[]) => call<ImportResult[]>('/api/import', { method: 'POST', body: JSON.stringify({ urls }) }),
  importPaifulFile: (name: string, doc: unknown) => call<ImportResult>('/api/import/paiful-file', { method: 'POST', body: JSON.stringify({ name, doc }) }),
  paiful: () => call<PaifulStatus>('/api/paiful'),
  paifulLogin: (email: string, password: string) => call<PaifulStatus>('/api/paiful/login', { method: 'POST', body: JSON.stringify({ email, password }) }),
  paifulLogout: () => call<PaifulStatus>('/api/paiful/logout', { method: 'POST' }),
  reviews: () => call<ReviewMap>('/api/reviews'),
  saveReview: (key: string, review: Review) => call<Review>('/api/reviews', { method: 'PUT', body: JSON.stringify({ key, review }) }),
  analyze: (id: string, engine: Engine) => call<Job>(`/api/games/${encodeURIComponent(id)}/analyze`, { method: 'POST', body: JSON.stringify({ engine }) }),
  jobs: () => call<Job[]>('/api/jobs'),
  engines: () => call<EngineInfo>('/api/engines'),
  setupEngine: (engine: 'epsilon' | 'pxr') => call<EngineInfo>(`/api/engines/${engine}/setup`, { method: 'POST' }),
  saved: () => call<SavedItem[]>('/api/saved'),
  stats: () => call<{ games: GameStats[]; models: AiModel[] }>('/api/stats'),
  settings: () => call<Settings>('/api/settings'),
  saveSettings: (patch: Partial<Settings>) => call<Settings>('/api/settings', { method: 'PUT', body: JSON.stringify(patch) }),
};
