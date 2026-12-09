// miai の評価用 API(https://riichi.miai.moe/api/act/docs)に、自分の席の視点で半荘を順に送り、
// 判断の局面ごとに全選択肢の確率を取る。
//   - /api/act/options は同じ送信元から 2 秒に 1 回まで。早いと 429 + Retry-After
//   - 送ったイベントはその席の対局に積まれていくので、同じ入力は 2 回送らない
import { extractEngine, mergeEngine, partialsFromJoint, type JointDecision } from '../src/core/joint';
import { MIAI_MODE_LABEL, miaiModelId, miaiQueryPoints, optionsFromMiaiAction, type MiaiMode } from '../src/core/miai';
import { kyokuEndEvents, kyokuEvent, startGameEvent, startKyokuEvent, type MjaiRecordEvent } from '../src/core/mjai';
import type { Game } from '../src/core/types';

const BASE = process.env.MIAI_BASE || 'https://riichi.miai.moe';
/** 問い合わせの間隔(仕様の 2 秒に少し余裕を持たせる) */
const INTERVAL_MS = Number(process.env.MIAI_INTERVAL_MS || 2200);
const MAX_RETRY = 6;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function post(path: string, body?: unknown): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${BASE}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (res.status === 429 && attempt < MAX_RETRY) {
      // 429 の時は入力が取り込まれていないので、同じ入力をもう一度送ってよい
      const wait = Math.min(60, Math.max(2, Number(res.headers.get('retry-after')) || 2 ** attempt));
      await sleep(wait * 1000);
      continue;
    }
    const text = await res.text();
    if (!res.ok) throw new Error(`miai: HTTP ${res.status} ${text.slice(0, 200)}`);
    return JSON.parse(text);
  }
}

export function miaiQueryCount(game: Game, seat: number, from = 0): number {
  return game.kyokus.slice(from).reduce((a, k) => a + miaiQueryPoints(k, seat).length, 0);
}

async function runMode(game: Game, seat: number, mode: MiaiMode, from: number, tick: () => void): Promise<JointDecision[]> {
  const { player } = await post('/api/act/players');
  const joints: JointDecision[] = [];
  let pending: MjaiRecordEvent[] = [startGameEvent(game, { seat })];
  let last = 0;
  for (let ki = from; ki < game.kyokus.length; ki++) {
    const k = game.kyokus[ki];
    const points = new Set(miaiQueryPoints(k, seat));
    pending.push(startKyokuEvent(k, seat));
    for (let i = 0; i < k.events.length; i++) {
      pending.push(kyokuEvent(k, i, seat));
      if (!points.has(i)) continue;
      const wait = last + INTERVAL_MS - Date.now();
      if (wait > 0) await sleep(wait);
      const res = await post('/api/act/options', { queries: [{ player, input: { events: pending, mode, east: game.hanchan === false } }] });
      last = Date.now();
      pending = [];
      const answer = res.answers?.[0];
      if (!answer || answer.error) throw new Error(`miai: ${answer?.error || '答えがありません'}(${ki + 1}局目の ${i + 1} 手目)`);
      const options = optionsFromMiaiAction(answer.action);
      if (options.length) joints.push({ kyoku: ki, event: i, seat, options });
      tick();
    }
    pending.push(...kyokuEndEvents(k));
  }
  return joints;
}

/**
 * 自分の席の判断を miai に聞いて、結果を入れた半荘を返す。modes を複数渡すとモードごとに 1 モデルになる。
 * from を渡すと、その局から後だけを聞いて、それより前の局の結果は今あるものを残す(対戦で 1 局ずつ足していく時)。
 */
export async function analyzeWithMiai(game: Game, seat: number, modes: MiaiMode[], onProgress: (percent: number) => void, from = 0): Promise<Game> {
  const total = miaiQueryCount(game, seat, from) * modes.length;
  const before = from > 0 ? extractEngine(game, 'miai') : [];
  let done = 0;
  const results = [];
  for (const mode of modes) {
    const joints = await runMode(game, seat, mode, from, () => onProgress(Math.floor((++done / Math.max(1, total)) * 100)));
    const kept = before.find((r) => r.model.id === miaiModelId(mode))?.partials.filter((p) => p.kyoku < from) ?? [];
    results.push({ model: { id: miaiModelId(mode), label: `miai ${MIAI_MODE_LABEL[mode]}` }, partials: [...kept, ...partialsFromJoint(game, joints)] });
  }
  return mergeEngine(game, 'miai', results, modes.join(','));
}
