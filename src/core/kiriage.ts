// ============================================================================
// 切り上げ満貫の和了を、切り上げ無しの点数に直す。
// Epsilon のレビュアーは天鳳の標準ルール(切り上げ満貫なし)で牌譜を再生して検算するので、
// 切り上げ満貫ありの卓(NAGA 対戦のロビーなど)の牌譜はそのままでは読み込めない。
// 4 翻 30 符・3 翻 60 符で満貫ぶん払われている和了だけを直し、その後の持ち点も同じだけずらす。
// 手順は変えない(ずれるのは持ち点の数百点だけ)。
// ============================================================================
import type { Game, Kyoku, KyokuEnd } from './types';

const ceil100 = (n: number) => Math.ceil(n / 100) * 100;
const BASE = 1920; // 30 符 4 翻 = 60 符 3 翻 の基本点
const MANGAN = 2000;

/** この和了で、払う席ごとに「切り上げで余分に払った点」。切り上げ満貫でなければ null */
function overpaid(k: Kyoku, e: KyokuEnd): number[] | null {
  if (e.type !== 'hora' || e.actor == null) return null;
  if (!((e.fan === 4 && e.hu === 30) || (e.fan === 3 && e.hu === 60))) return null;
  const w = e.actor, target = e.target ?? w;
  const pay = (base: number, seat: number) =>
    target !== w ? ceil100(base * (w === k.oya ? 6 : 4)) : ceil100(base * (w === k.oya || seat === k.oya ? 2 : 1));
  const payers = target !== w ? [target] : [0, 1, 2, 3].filter((s) => s !== w);
  const honba = target !== w ? k.honba * 300 : k.honba * 100;
  // 実際に満貫ぶん払われている時だけ直す(切り上げ無しの卓の牌譜は触らない)
  if (!payers.every((s) => -e.deltas[s] === pay(MANGAN, s) + honba)) return null;
  const out = [0, 0, 0, 0];
  for (const s of payers) out[s] = pay(MANGAN, s) - pay(BASE, s);
  return out.some(Boolean) ? out : null;
}

/** 切り上げ満貫を直した半荘と、直した和了の数 */
export function withoutKiriage(game: Game): { game: Game; fixed: number } {
  let fixed = 0;
  const shift = [0, 0, 0, 0]; // ここまでの持ち点のずれ(直した後 − 元)
  const kyokus = game.kyokus.map((k) => {
    const scores = k.scores.map((s, i) => s + shift[i]);
    const ends = k.ends.map((e) => {
      const over = overpaid(k, e);
      let deltas = e.deltas;
      if (over) {
        fixed++;
        const total = over.reduce((a, b) => a + b, 0);
        deltas = e.deltas.map((d, i) => (i === e.actor ? d - total : d + over[i]));
        for (let i = 0; i < 4; i++) shift[i] += deltas[i] - e.deltas[i];
      }
      return { ...e, deltas, scores: e.scores.map((s, i) => s + shift[i]) };
    });
    return { ...k, scores, ends };
  });
  if (!fixed) return { game, fixed };
  return { game: { ...game, kyokus, finalScores: game.finalScores.map((s, i) => s + shift[i]) }, fixed };
}
