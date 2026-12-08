// ============================================================================
// AI 同士の違い: 2 つの AI が別々の手を、互いに相手の手を低く見ながら推している判断を並べる。
// 自分の手は関係ない(AI ごとの打ち筋の違いを見るためのもの)。
//   2 つの AI a, b の「割れ具合」= min( a での(a の最善 − b の最善), b での(b の最善 − a の最善) )
//   どちらか一方でも相手の手を僅差と見ていれば小さくなる。判断の割れ具合は、組み合わせの中の最大。
// ============================================================================
import type { Decision, Game } from './types';

/** これ以上を「極端に違う」として出す */
export const DIVERGE_MIN = 0.5;

export interface DivergenceItem {
  decision: Decision;
  /** 割れ具合 0..1 */
  score: number;
  /** いちばん割れている 2 つの AI */
  pair: [string, string];
  /** 推している手ごとの AI(評価のある AI 全部。割れている 2 つの手が先) */
  picks: { action: string; models: string[] }[];
}

const valueOf = (d: Decision, model: string, action: string) => d.evals[model].options.find((o) => o.action === action)?.value ?? 0;

export function divergenceOf(decision: Decision, models?: string[]): DivergenceItem | null {
  const ids = Object.keys(decision.evals).filter((id) => !models || models.includes(id));
  let best: { score: number; pair: [string, string] } | null = null;
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const [a, b] = [ids[i], ids[j]];
      const [pa, pb] = [decision.evals[a].best, decision.evals[b].best];
      if (pa === pb) continue;
      const score = Math.min(valueOf(decision, a, pa) - valueOf(decision, a, pb), valueOf(decision, b, pb) - valueOf(decision, b, pa));
      if (!best || score > best.score) best = { score, pair: [a, b] };
    }
  }
  if (!best) return null;
  const byAction = new Map<string, string[]>();
  for (const id of ids) byAction.set(decision.evals[id].best, [...(byAction.get(decision.evals[id].best) ?? []), id]);
  const first = best.pair.map((id) => decision.evals[id].best);
  const picks = [...byAction.entries()]
    .map(([action, m]) => ({ action, models: m }))
    .sort((x, y) => Number(first.includes(y.action)) - Number(first.includes(x.action)) || first.indexOf(x.action) - first.indexOf(y.action));
  return { decision, score: best.score, pair: best.pair, picks };
}

export interface DivergenceOptions {
  /** この席の判断だけ(省略時は全席) */
  seat?: number;
  models?: string[];
  min?: number;
}

/** 割れ具合の大きい順 */
export function buildDivergences(game: Game, opt: DivergenceOptions = {}): DivergenceItem[] {
  const min = opt.min ?? DIVERGE_MIN;
  const out: DivergenceItem[] = [];
  for (const d of game.decisions) {
    if (opt.seat != null && d.seat !== opt.seat) continue;
    const it = divergenceOf(d, opt.models);
    if (it && it.score >= min) out.push(it);
  }
  return out.sort((a, b) => b.score - a.score || a.decision.kyoku - b.decision.kyoku || a.decision.event - b.decision.event);
}
