// ============================================================================
// 反省キュー: 自分の判断のうち AI と食い違ったものを、優先度の高い順に並べる。
//   S … 全 AI と不一致、かつ AI 同士は同じ手で合意(自分だけ違う)
//   A … 2つ以上(全部ではない)の AI と不一致
//   B … 全 AI と不一致だが、AI 同士も割れている(難問)
//   C … 1つの AI とだけ不一致(既定では出さない)
// 「不一致」は verdict が miss / bad のもの。僅差(close)は数えない。
// 段の中は、不一致の AI が合意しているものを先に、次に差(loss)の大きい順。
// ============================================================================
import type { Decision, Game, ReviewMap } from './types';

export type Tier = 'S' | 'A' | 'B' | 'C';
export const TIERS: Tier[] = ['S', 'A', 'B', 'C'];

export const TIER_LABEL: Record<Tier, string> = {
  S: '全AIが合意・自分だけ違う',
  A: '2つ以上のAIと不一致',
  B: '全AIと不一致(AIも割れている)',
  C: '1つのAIとだけ不一致',
};

export interface QueueItem {
  decision: Decision;
  tier: Tier;
  voters: string[]; // 評価のある AI
  disagree: string[]; // 不一致の AI
  consensus: boolean; // 不一致の AI が同じ手を推している
  loss: number; // 不一致の AI の差の平均
}

export interface QueueOptions {
  seat: number;
  /** 数える AI(省略時は全部) */
  models?: string[];
  includeC?: boolean;
}

export function classify(decision: Decision, models?: string[]): QueueItem | null {
  const voters = Object.keys(decision.evals).filter((id) => !models || models.includes(id));
  const disagree = voters.filter((id) => ['miss', 'bad'].includes(decision.evals[id].verdict));
  if (!disagree.length) return null;
  const n = voters.length;
  const d = disagree.length;
  const consensus = new Set(disagree.map((id) => decision.evals[id].best)).size === 1;
  let tier: Tier;
  if (d === n) tier = consensus ? 'S' : 'B';
  else if (d >= 2) tier = 'A';
  else tier = 'C';
  const loss = disagree.reduce((a, id) => a + decision.evals[id].loss, 0) / d;
  return { decision, tier, voters, disagree, consensus, loss };
}

export function buildQueue(game: Game, opt: QueueOptions): QueueItem[] {
  const items: QueueItem[] = [];
  for (const dec of game.decisions) {
    if (dec.seat !== opt.seat) continue;
    const it = classify(dec, opt.models);
    if (!it) continue;
    if (it.tier === 'C' && !opt.includeC) continue;
    items.push(it);
  }
  return items.sort(
    (a, b) =>
      TIERS.indexOf(a.tier) - TIERS.indexOf(b.tier) ||
      Number(b.consensus) - Number(a.consensus) ||
      b.loss - a.loss ||
      a.decision.kyoku - b.decision.kyoku ||
      a.decision.event - b.decision.event,
  );
}

export function reviewKey(gameId: string, decisionId: string): string {
  return `${gameId}|${decisionId}`;
}

export function queueProgress(game: Game, items: QueueItem[], reviews: ReviewMap) {
  const byTier: Record<string, number> = {};
  let done = 0;
  for (const it of items) {
    byTier[it.tier] = (byTier[it.tier] || 0) + 1;
    if (reviews[reviewKey(game.id, it.decision.id)]?.checked) done++;
  }
  return { total: items.length, done, byTier };
}

/** 自分の席。名前が一致する席、無ければ NAGA 以外の最初の席 */
export function selfSeatOf(names: string[], selfName: string): number {
  const i = names.indexOf(selfName);
  if (i >= 0) return i;
  const j = names.findIndex((n) => !/NAGA/.test(n));
  return j >= 0 ? j : 0;
}
