// 保存先は data/(git 管理外)。半荘は data/games/{id}.json、反省の記録は data/reviews.json。
import { mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { carryEngine, extractEngine, mergeEngine } from '../src/core/joint';
import { gokujanMatchesGame, gokujanModelId, gokujanTaskIdFromInput, partialsFromGokujanReview } from '../src/core/gokujan';
import { MIAI_MODES, type MiaiMode } from '../src/core/miai';
import { gameFromNagaReport, nagaReportIdFromUrl, nagaReportUrl } from '../src/core/naga';
import { paifulGameId, paifulRefFromInput } from '../src/core/paiful';
import { gameFromPaifulPaifu } from '../src/core/paifulPaifu';
import { gameFromTenhouLog, tenhouLogIdFromInput, tenhouLogUrl } from '../src/core/tenhou';
import { buildQueue, queueProgress, selfSeatOf } from '../src/core/queue';
import { junOf, seatStats, type GameStats } from '../src/core/stats';
import { fetchGokujanReview } from './gokujan';
import { fetchPaifulPaifu } from './paiful';
import type { AiModel, Game, GameSummary, Review, ReviewMap, SavedItem } from '../src/core/types';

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
// 配布版のアプリは、自分の名前を空で始める(DEFAULT_SELF_NAME='')
const DEFAULT_SETTINGS: Settings = { selfName: process.env.DEFAULT_SELF_NAME ?? 'skdrums', includeC: false, autoEpsilon: true, miaiModes: ['balanced'] };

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
  // PAIFUL の牌譜(自分の対局ではない)は、4 人ぶんの反省項目を数える(画面では手前の席の人のものが出る)
  const seats = game.sources.paiful ? [0, 1, 2, 3] : [selfSeat];
  const items = seats.flatMap((seat) => buildQueue(game, { seat, includeC: settings.includeC }));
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
    ...(game.title ? { title: game.title } : {}),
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

/** 保存の印が付いた判断を、新しい順に */
export function savedItems(): SavedItem[] {
  const settings = getSettings();
  const games = new Map<string, Game | null>();
  const out: SavedItem[] = [];
  for (const [key, review] of Object.entries(getReviews())) {
    if (!review.gap) continue;
    const at = key.indexOf('|');
    const gameId = key.slice(0, at);
    if (!games.has(gameId)) games.set(gameId, getGame(gameId));
    const game = games.get(gameId);
    const decision = game?.decisions.find((d) => d.id === key.slice(at + 1));
    if (!game || !decision) continue; // 対局を消した、解析し直して判断が無くなった
    const k = game.kyokus[decision.kyoku];
    out.push({
      key, gameId, date: game.date, bakaze: k.bakaze, kyoku: k.kyoku, honba: k.honba, jun: junOf(k, decision),
      seatName: game.names[decision.seat], isSelf: decision.seat === selfSeatOf(game.names, settings.selfName),
      decision, models: game.models, review, names: game.names, kyokuData: k,
    });
  }
  return out.sort((a, b) => (a.review.updatedAt < b.review.updatedAt ? 1 : -1));
}

// 統計は半荘ごとに数え直すと重い(向聴数の計算)ので、ファイルが変わるまで覚えておく
const statsCache = new Map<string, { stamp: number; names: string[]; date: string; seats: GameStats['seats']; models: AiModel[]; play: boolean }>();

/** 対局ごとの回数(古い順)と、出てくる AI の一覧 */
export function allStats(): { games: GameStats[]; models: AiModel[] } {
  if (!existsSync(GAMES_DIR)) return { games: [], models: [] };
  const settings = getSettings();
  const games: GameStats[] = [];
  const models = new Map<string, AiModel>();
  for (const f of readdirSync(GAMES_DIR).filter((x) => x.endsWith('.json'))) {
    const path = join(GAMES_DIR, f);
    const stamp = statSync(path).mtimeMs;
    let c = statsCache.get(f);
    if (!c || c.stamp !== stamp) {
      const game = readJson<Game>(path, null as never);
      // AI と打った対戦と、PAIFUL の牌譜(自分の対局ではない)は、天鳳の成績と混ざらないよう統計に入れない
      c = { stamp, names: game.names, date: game.date, seats: seatStats(game), models: game.models, play: !!(game.sources?.play || game.sources?.paiful) };
      statsCache.set(f, c);
    }
    if (c.play) continue;
    for (const m of c.models) models.set(m.id, m);
    games.push({ id: f.replace(/\.json$/, ''), date: c.date, names: c.names, selfSeat: selfSeatOf(c.names, settings.selfName), seats: c.seats });
  }
  games.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
  return { games, models: [...models.values()] };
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
  /** もう取り込んであったので何もしなかった */
  existing?: boolean;
  error?: string;
}

async function fetchTenhouLog(id: string): Promise<string> {
  const res = await fetch(tenhouLogUrl(id));
  if (!res.ok) throw new Error(`天鳳の牌譜を取得できませんでした(HTTP ${res.status})`);
  return res.text();
}

/**
 * 極雀の検討結果を、取り込み済みの同じ対局に入れる(検討結果には牌譜の ID が無いので、配牌で対局を探す)。
 * 同じモデルの前の結果は置き換え、極雀の別のモデルの結果は残す。
 */
async function importGokujan(taskId: string): Promise<string> {
  const { doc, modelName } = await fetchGokujanReview(taskId);
  const files = existsSync(GAMES_DIR) ? readdirSync(GAMES_DIR).filter((f) => f.endsWith('.json')) : [];
  let game: Game | null = null;
  for (const f of files) {
    const g = readJson<Game>(join(GAMES_DIR, f), null as never);
    if (gokujanMatchesGame(doc, g)) { game = g; break; }
  }
  if (!game) throw new Error('この検討結果と同じ対局が取り込まれていません。先に(または一緒に)天鳳の牌譜リンクか NAGA の解析レポートの URL を取り込んでください');
  const id = gokujanModelId(modelName);
  const partials = partialsFromGokujanReview(doc, game);
  const others = extractEngine(game, 'gokujan').filter((r) => r.model.id !== id);
  saveGame(mergeEngine(game, 'gokujan', [...others, { model: { id, label: `極雀 ${modelName}` }, partials }], taskId));
  return game.id;
}

/**
 * PAIFUL の牌譜(JSON)を取り込む。リンクから取った時は ref に試合 ID とファイル名を渡す。
 * ファイルから取り込んだ時は、ファイル名が PAIFUL の付け方({日時}-{試合ID}.json)なら、それを牌譜ビューアへのリンクに使う。
 * もう取り込んである試合は、そのまま残す(入れてあった AI の結果と反省の記録を消さない)
 */
export function importPaifulDoc(doc: unknown, ref: { gameId?: string; fileName?: string } = {}): { gameId: string; existing: boolean } {
  const docId = String((doc as { id?: unknown } | null)?.id || '');
  const gameId = ref.gameId || docId;
  const fileName = ref.fileName && (ref.gameId || (docId && ref.fileName.includes(docId) && /^\d{12}-.+\.json$/.test(ref.fileName))) ? ref.fileName : undefined;
  const game = gameFromPaifulPaifu(doc, { gameId, fileName });
  if (getGame(game.id)) return { gameId: game.id, existing: true };
  saveGame(game);
  return { gameId: game.id, existing: false };
}

/**
 * 取り込み。1 件ごとに、天鳳の牌譜リンク(または牌譜 ID)か、NAGA の解析レポートの URL(または ID)か、極雀の検討ページのリンクか、
 * PAIFUL の牌譜ビューアのリンクかを見分ける。
 *   - PAIFUL: 牌譜を取って、手順だけの半荘を作る(AI の評価は無し)。もう取り込んである試合は、そのまま残す
 *   - 天鳳: 手順だけの半荘を作る(AI の評価は無し)。もう取り込んである半荘は、そのまま残す
 *   - NAGA: 同じ牌譜は上書きする(反省の記録と他の AI の結果は残る)
 *   - 極雀: 取り込み済みの同じ対局に評価を足す。一緒に貼った牌譜が先に入るよう、最後に回す
 */
export async function importGames(inputs: string[]): Promise<ImportResult[]> {
  const out: ImportResult[] = new Array(inputs.length);
  const order = inputs.map((_, i) => i).sort((a, b) => Number(!!gokujanTaskIdFromInput(inputs[a])) - Number(!!gokujanTaskIdFromInput(inputs[b])) || a - b);
  for (const at of order) {
    const input = inputs[at];
    try {
      const taskId = gokujanTaskIdFromInput(input);
      if (taskId) {
        // existing: 半荘は前からあるので、取り込み後の自動解析は走らせない
        out[at] = { input, ok: true, gameId: await importGokujan(taskId), existing: true };
        continue;
      }
      const paiful = paifulRefFromInput(input);
      if (paiful) {
        const id = paifulGameId(paiful.gameId);
        if (getGame(id)) { out[at] = { input, ok: true, gameId: id, existing: true }; continue; }
        out[at] = { input, ok: true, ...importPaifulDoc(await fetchPaifulPaifu(paiful), paiful) };
        continue;
      }
      const logId = tenhouLogIdFromInput(input);
      if (logId) {
        if (getGame(logId)) { out[at] = { input, ok: true, gameId: logId, existing: true }; continue; }
        saveGame(gameFromTenhouLog(await fetchTenhouLog(logId), logId));
        out[at] = { input, ok: true, gameId: logId };
        continue;
      }
      const reportId = nagaReportIdFromUrl(input);
      if (!reportId) throw new Error('天鳳の牌譜リンクでも、NAGA の解析レポートの URL でも、極雀の検討ページのリンクでも、PAIFUL の牌譜のリンクでもありません');
      let game = gameFromNagaReport(await fetchNagaReport(reportId), reportId);
      // 取り込み直しでも、他の AI の解析結果は残す
      const old = getGame(game.id);
      if (old) for (const engine of new Set(old.models.map((m) => m.engine))) if (engine !== 'naga') game = carryEngine(game, old, engine);
      if (old?.sources.tenhou) game.sources.tenhou = old.sources.tenhou;
      saveGame(game);
      out[at] = { input, ok: true, gameId: game.id };
    } catch (e) {
      out[at] = { input, ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }
  return out;
}
