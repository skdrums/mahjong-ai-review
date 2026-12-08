// 保存先は data/(git 管理外)。半荘は data/games/{id}.json、反省の記録は data/reviews.json。
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { carryEngine } from '../src/core/joint';
import { MIAI_MODES, type MiaiMode } from '../src/core/miai';
import { gameFromNagaReport, nagaReportIdFromUrl, nagaReportUrl } from '../src/core/naga';
import { buildQueue, queueProgress, selfSeatOf } from '../src/core/queue';
import type { Game, GameSummary, Review, ReviewMap } from '../src/core/types';

export const DATA_DIR = resolve(process.env.DATA_DIR || 'data');
const GAMES_DIR = join(DATA_DIR, 'games');

export interface Settings {
  selfName: string;
  includeC: boolean;
  /** NAGA を取り込んだら、続けて Epsilon で解析する(Epsilon の準備ができている時だけ) */
  autoEpsilon: boolean;
  /** miai に聞くモード(複数ならモードごとに 1 つの AI として数える) */
  miaiModes: MiaiMode[];
}
const DEFAULT_SETTINGS: Settings = { selfName: 'skdrums', includeC: false, autoEpsilon: true, miaiModes: ['balanced'] };

function readJson<T>(path: string, fallback: T): T {
  if (!existsSync(path)) return fallback;
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

/** 書きかけで壊れないよう、別名で書いてから置き換える */
function writeJson(path: string, value: unknown) {
  mkdirSync(DATA_DIR, { recursive: true });
  mkdirSync(GAMES_DIR, { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(value));
  renameSync(tmp, path);
}

function safeId(id: string): string {
  if (!/^[0-9A-Za-z_-]+$/.test(id)) throw new Error('不正な ID です');
  return id;
}

export function getSettings(): Settings {
  return { ...DEFAULT_SETTINGS, ...readJson<Partial<Settings>>(join(DATA_DIR, 'settings.json'), {}) };
}
export function saveSettings(patch: Partial<Settings>): Settings {
  const next = { ...getSettings(), ...patch };
  next.miaiModes = MIAI_MODES.filter((m) => (next.miaiModes || []).includes(m));
  if (!next.miaiModes.length) next.miaiModes = ['balanced'];
  writeJson(join(DATA_DIR, 'settings.json'), next);
  return next;
}

export function getReviews(): ReviewMap {
  return readJson<ReviewMap>(join(DATA_DIR, 'reviews.json'), {});
}
export function saveReview(key: string, review: Review): Review {
  const all = getReviews();
  all[key] = { ...review, updatedAt: new Date().toISOString() };
  writeJson(join(DATA_DIR, 'reviews.json'), all);
  return all[key];
}

export function getGame(id: string): Game | null {
  const path = join(GAMES_DIR, `${safeId(id)}.json`);
  return existsSync(path) ? readJson<Game | null>(path, null) : null;
}

export function saveGame(game: Game) {
  writeJson(join(GAMES_DIR, `${safeId(game.id)}.json`), game);
}

/** 自分の席(設定の名前から) */
export function selfSeatOfGame(game: Game): number {
  return selfSeatOf(game.names, getSettings().selfName);
}

export function summarize(game: Game, settings: Settings, reviews: ReviewMap): GameSummary {
  const selfSeat = selfSeatOf(game.names, settings.selfName);
  const items = buildQueue(game, { seat: selfSeat, includeC: settings.includeC });
  const order = [0, 1, 2, 3].sort((p, q) => game.points[q] - game.points[p] || game.finalScores[q] - game.finalScores[p] || p - q);
  return {
    id: game.id,
    date: game.date,
    names: game.names,
    selfSeat,
    rank: order.indexOf(selfSeat) + 1,
    finalScores: game.finalScores,
    kyokuCount: game.kyokus.length,
    models: game.models,
    queue: queueProgress(game, items, reviews),
  };
}

export function listGames(): GameSummary[] {
  if (!existsSync(GAMES_DIR)) return [];
  const settings = getSettings();
  const reviews = getReviews();
  return readdirSync(GAMES_DIR)
    .filter((f) => f.endsWith('.json'))
    .map((f) => summarize(readJson<Game>(join(GAMES_DIR, f), null as never), settings, reviews))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? 1 : -1));
}

async function fetchNagaReport(reportId: string): Promise<unknown> {
  const res = await fetch(nagaReportUrl(reportId));
  if (!res.ok) throw new Error(`NAGA のレポートを取得できません(HTTP ${res.status})`);
  // レポートは gzip のまま返ることがある(Content-Encoding が付かない)
  const buf = Buffer.from(await res.arrayBuffer());
  const text = buf[0] === 0x1f && buf[1] === 0x8b ? gunzipSync(buf).toString('utf8') : buf.toString('utf8');
  return JSON.parse(text);
}

export interface ImportResult {
  input: string;
  ok: boolean;
  gameId?: string;
  error?: string;
}

/** NAGA の解析レポート URL(または ID)を取り込む。同じ牌譜は上書き(反省の記録と他の AI の結果は残る) */
export async function importNaga(inputs: string[]): Promise<ImportResult[]> {
  const out: ImportResult[] = [];
  for (const input of inputs) {
    try {
      const reportId = nagaReportIdFromUrl(input);
      if (!reportId) throw new Error('NAGA の解析レポートの URL ではありません');
      let game = gameFromNagaReport(await fetchNagaReport(reportId), reportId);
      // 取り込み直しでも、他の AI の解析結果は残す
      const old = getGame(game.id);
      if (old) for (const engine of new Set(old.models.map((m) => m.engine))) if (engine !== 'naga') game = carryEngine(game, old, engine);
      saveGame(game);
      out.push({ input, ok: true, gameId: game.id });
    } catch (e) {
      out.push({ input, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return out;
}
