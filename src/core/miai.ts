// ============================================================================
// miai(https://riichi.miai.moe)の評価用 API の答え → 局面ごとの「選べる手ぜんぶの確率」。
// API は 1 席ぶんの視点でイベントを順に受け取り、/api/act/options は meta.options に
// 合法手ぜんぶを { action: mjai のイベント, p } で返す(仕様は /api/act/docs)。
//   - 立直は { type: 'reach' } の 1 つの選択肢。立直が答えの時だけ meta.riichi_discards に宣言牌の内訳が入る
// ============================================================================
import { boardAt } from './board';
import { idx34 } from './tiles';
import type { JointOption } from './joint';
import type { Kyoku } from './types';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Raw = any;

export const MIAI_MODES = ['balanced', 'first', 'avoid_fourth'] as const;
export type MiaiMode = (typeof MIAI_MODES)[number];
export const MIAI_MODE_LABEL: Record<MiaiMode, string> = { balanced: 'バランス', first: 'トップ狙い', avoid_fourth: 'ラス回避' };

export function miaiModelId(mode: MiaiMode): string {
  return `miai:${mode}`;
}

/** 答え(answers[0].action)の meta から選択肢を作る */
export function optionsFromMiaiAction(action: Raw): JointOption[] {
  const meta = action?.meta;
  const list: Raw[] = Array.isArray(meta?.options) ? meta.options : [];
  const riichi: Raw[] = Array.isArray(meta?.riichi_discards) ? meta.riichi_discards : [];
  const out: JointOption[] = [];
  for (const o of list) {
    const a = o.action || {};
    const p = Number(o.p) || 0;
    switch (a.type) {
      case 'dahai': out.push({ type: 'dahai', tile: a.pai, p }); break;
      case 'reach':
        // 宣言牌の内訳が分かる時は牌ごとに分ける。分からなければ牌なしの立直 1 つ
        if (riichi.length) for (const r of riichi) out.push({ type: 'reach', tile: r.action?.pai, p: p * (Number(r.p) || 0) });
        else out.push({ type: 'reach', tile: a.pai, p });
        break;
      case 'chi': out.push({ type: 'chi', consumed: a.consumed, p }); break;
      case 'pon': out.push({ type: 'pon', p }); break;
      case 'daiminkan': out.push({ type: 'daiminkan', p }); break;
      case 'ankan': out.push({ type: 'ankan', p }); break;
      case 'kakan': out.push({ type: 'kakan', p }); break;
      case 'hora': out.push({ type: 'hora', p }); break;
      case 'none': out.push({ type: 'pass', p }); break;
      default: out.push({ type: 'other', p });
    }
  }
  return out;
}

/**
 * その席に問い合わせる局面(events の index)を数え上げる。
 *   - 自分のツモ・チー・ポンの直後(立直後のツモは、槓か和了しか選べないので聞かない)
 *   - 他家の打牌で、チー・ポン・カンができる形の時(立直後は聞かない)
 */
export function miaiQueryPoints(k: Kyoku, seat: number): number[] {
  const points: number[] = [];
  let reached = false;
  k.events.forEach((e, i) => {
    if (e.type === 'reach_accepted' && e.actor === seat) reached = true;
    if (reached) return;
    if ((e.type === 'tsumo' || e.type === 'chi' || e.type === 'pon') && e.actor === seat) { points.push(i); return; }
    if (e.type === 'dahai' && e.actor !== seat && i < k.events.length - 1) {
      const hand = boardAt(k, i).hands[seat].map(idx34);
      const n = idx34(e.pai);
      const count = hand.filter((t) => t === n).length;
      let can = count >= 2;
      if (!can && n < 27 && (e.actor + 1) % 4 === seat) {
        const has = (d: number) => Math.floor((n + d) / 9) === Math.floor(n / 9) && n + d >= 0 && hand.includes(n + d);
        can = (has(-2) && has(-1)) || (has(-1) && has(1)) || (has(1) && has(2));
      }
      if (can) points.push(i);
    }
  });
  return points;
}
