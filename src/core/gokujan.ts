// ============================================================================
// 極雀(https://gokujan.com)の検討結果 → 局面ごとの「選べる手ぜんぶの確率」。
// 検討結果の文書は Mortal のレビュアーと同じ骨格で、検討した 1 席ぶんの判断が入っている:
//   player_id                 … 検討した席
//   mjai_log                  … 半荘の全手順(mjai 形式)
//   review.kyokus[].entries[] … 判断の局面。details に合法手ぜんぶの { action: mjai のイベント, prob }
//     - last_actor / tile … 直前に動いた席と牌(自分のツモ・鳴き、または他家の打牌)
//     - at_self_chi_pon   … 自分が鳴いた直後の打牌
//     - at_self_riichi    … 立直を宣言した後の、宣言牌の選択(details は打牌だけ)
//     - at_opponent_kakan … 他家の加槓への槍槓の判断
//     - grade_bucket      … 極雀の判定: best / good / inaccuracy / mistake / blunder
//   - 立直は牌なしの { type: 'reach' } 1 つ。宣言牌の内訳は reach_discards か、実際に立直した時の次の at_self_riichi に入る
//   - 他家の打牌への大明槓は { type: 'ankan' } と書かれることがある
// 判断の位置は文書に無いので、取り込み済みの半荘の手順と順に突き合わせて決める。
//
// 他の AI との違い(ここで吸収する):
//   - prob は「立直」「暗槓」と打牌 1 枚ずつを同列に並べた値で、最善でも 1〜2 割と平ら。推奨は値が最大の 1 手。
//     なので立直・槓は「その手」対「それ以外で最大の手」の比にする。打牌は、同じ種類の牌(赤と通常の 5)を
//     足さずに大きい方を取り、立直の分は立直が最善の時だけ宣言牌に入れる(平らな値を足すと、最善でない牌が最善に見える)
//   - 平らな値には「差 0.2 以上で不一致」の物差し(judge.ts)が合わないので、不一致の重さは極雀の判定から決める:
//     good → 僅差、inaccuracy / mistake → 不一致、blunder → 悪手
// ============================================================================
import { kindOf, sortTiles } from './tiles';
import { CLOSE_LOSS, argmaxAction, judge } from './judge';
import { splitJoint, type JointDecision, type JointOption, type PartialDecision } from './joint';
import type { AiEval, Game, Kyoku, OptionEval, Verdict } from './types';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Raw = any;

const BAKAZE = ['E', 'S', 'W', 'N'];

/** 極雀の検討ページのリンク(https://gokujan.com/review/{ID})から ID を取る */
export function gokujanTaskIdFromInput(input: string): string | null {
  const m = input.trim().match(/^(?:https?:\/\/)?(?:www\.)?gokujan\.com\/review\/([0-9A-Za-z_-]+)/);
  return m ? m[1] : null;
}

export function gokujanReviewUrl(taskId: string): string {
  return `https://gokujan.com/review/${taskId}`;
}

export function gokujanModelId(modelName: string): string {
  return `gokujan:${modelName}`;
}

function sameHand(a: string[], b: string[]): boolean {
  return sortTiles(a).join(',') === sortTiles(b).join(',');
}

/** 文書の牌譜が、その半荘と同じ対局か(局数と、各局の配牌・ドラ表示牌で見る) */
export function gokujanMatchesGame(doc: Raw, game: Game): boolean {
  const starts: Raw[] = (Array.isArray(doc?.mjai_log) ? doc.mjai_log : []).filter((e: Raw) => e?.type === 'start_kyoku');
  if (!starts.length || starts.length !== game.kyokus.length) return false;
  return starts.every((s, i) => {
    const k = game.kyokus[i];
    return s.dora_marker === k.doraMarker && Array.isArray(s.tehais) && s.tehais.length === 4 && k.tehais.every((h, seat) => sameHand(h, s.tehais[seat] || []));
  });
}

/** 立直の宣言牌の内訳(分からなければ牌なしの立直 1 つ) */
function reachOptions(d: Raw, p: number): JointOption[] {
  const list: Raw[] = Array.isArray(d?.reach_discards) ? d.reach_discards.filter((r: Raw) => r?.tile) : [];
  return list.length ? list.map((r) => ({ type: 'reach', tile: r.tile, p: p * (Number(r.prob) || 0) })) : [{ type: 'reach', p }];
}

function optionsOf(d: Raw, own: boolean): JointOption[] {
  const a = d?.action || {};
  const p = Number(d?.prob) || 0;
  switch (a.type) {
    case 'dahai': return [{ type: 'dahai', tile: a.pai, p }];
    case 'reach': return reachOptions(d, p);
    case 'chi': return [{ type: 'chi', consumed: a.consumed, p }];
    case 'pon': return [{ type: 'pon', p }];
    case 'daiminkan': return [{ type: 'daiminkan', p }];
    case 'ankan': return [{ type: own ? 'ankan' : 'daiminkan', p }];
    case 'kakan': return [{ type: 'kakan', p }];
    case 'hora': return [{ type: 'hora', p }];
    case 'none': return [{ type: 'pass', p }];
    default: return [{ type: 'other', p }];
  }
}

/** その判断の局面に当たるイベントを、from から先で探す。無ければ -1 */
function findEvent(k: Kyoku, from: number, seat: number, entry: Raw): number {
  for (let i = from; i < k.events.length; i++) {
    const e = k.events[i];
    if (entry.last_actor === seat) {
      if (entry.at_self_chi_pon ? (e.type === 'chi' || e.type === 'pon') && e.actor === seat : e.type === 'tsumo' && e.actor === seat && e.pai === entry.tile) return i;
    } else if (entry.at_opponent_kakan) {
      if (e.type === 'kakan' && e.actor === entry.last_actor) return i;
    } else if (e.type === 'dahai' && e.actor === entry.last_actor && e.pai === entry.tile) return i;
  }
  return -1;
}

interface Located {
  joint: JointDecision;
  /** 極雀の判定(grade_bucket) */
  bucket: string;
}

/** 検討結果の文書から、検討した席の判断の局面を取り出す。game は同じ対局の半荘(gokujanMatchesGame で確かめたもの) */
function locate(doc: Raw, game: Game): Located[] {
  const seat = Number(doc?.player_id);
  const rounds: Raw[] = doc?.review?.kyokus;
  if (!Number.isInteger(seat) || seat < 0 || seat > 3 || !Array.isArray(rounds)) throw new Error('極雀の検討結果の形式が違います');
  const out: Located[] = [];
  let ki = 0;
  for (const round of rounds) {
    // 文書の局は「東1局 = 0」の通し番号と本場で表す。判断の無い局は文書に無いことがあるので、順に探す
    while (ki < game.kyokus.length && !(BAKAZE.indexOf(game.kyokus[ki].bakaze) * 4 + game.kyokus[ki].kyoku - 1 === round.kyoku && game.kyokus[ki].honba === round.honba)) ki++;
    const k = game.kyokus[ki];
    if (!k) throw new Error('極雀の検討結果と牌譜の局が合いません');
    let cursor = 0;
    let last: JointDecision | null = null;
    for (const entry of (round.entries as Raw[]) || []) {
      const details: Raw[] = Array.isArray(entry.details) ? entry.details : [];
      if (entry.at_self_riichi) {
        // 直前の同じ手番の立直に宣言牌の内訳が無ければ、ここの打牌の値で分ける
        const reach = last?.options.find((o) => o.type === 'reach' && !o.tile);
        if (last && reach) {
          last.options = [
            ...last.options.filter((o) => o !== reach),
            ...details.filter((d) => d?.action?.type === 'dahai').map((d): JointOption => ({ type: 'reach', tile: d.action.pai, p: reach.p * (Number(d.prob) || 0) })),
          ];
        }
        continue;
      }
      const event = findEvent(k, cursor, seat, entry);
      if (event < 0) throw new Error(`極雀の検討結果と牌譜の手順が合いません(${ki + 1}局目の ${entry.junme} 巡目)`);
      cursor = event + 1;
      last = null;
      if (entry.at_opponent_kakan) continue; // 槍槓は判断として比べない
      const own = entry.last_actor === seat;
      last = { kyoku: ki, event, seat, options: details.flatMap((d) => optionsOf(d, own)) };
      if (last.options.length) out.push({ joint: last, bucket: String(entry.grade_bucket || '') });
    }
    ki++;
  }
  return out;
}

const BUCKET_VERDICT: Record<string, Verdict> = { good: 'close', inaccuracy: 'miss', mistake: 'miss', blunder: 'bad' };

/** 実際の手と最善が違う時の重さを、極雀の判定で決める(判定が無ければ judge.ts の物差しのまま) */
function graded(actual: string, options: OptionEval[], bucket: string): AiEval {
  const ev = judge(actual, argmaxAction(options), options);
  const verdict = ev.verdict === 'match' ? undefined : BUCKET_VERDICT[bucket];
  if (!verdict) return ev;
  // 「差が CLOSE_LOSS 未満なら僅差」の関係を崩さない
  return { ...ev, verdict, loss: verdict === 'close' ? Math.min(ev.loss, CLOSE_LOSS / 2) : Math.max(ev.loss, CLOSE_LOSS) };
}

function sumP(opts: JointOption[], type: JointOption['type']): number {
  return opts.filter((o) => o.type === type).reduce((a, o) => a + o.p, 0);
}

/** 「その手」対「それ以外で最大の手」の比(合計 1) */
function versus(pairs: [string, number][]): OptionEval[] {
  const total = pairs.reduce((a, [, v]) => a + v, 0) || 1;
  return pairs.map(([action, v]) => ({ action, value: v / total }));
}

/** 1 つの局面を判断(打牌 / 立直 / 槓 / 鳴き)に分ける */
function partialsOf(game: Game, { joint, bucket }: Located): PartialDecision[] {
  const reach = sumP(joint.options, 'reach');
  const ankan = sumP(joint.options, 'ankan');
  const kakan = sumP(joint.options, 'kakan');
  const topDahai = Math.max(0, ...joint.options.filter((o) => o.type === 'dahai').map((o) => o.p));
  const topOther = Math.max(0, ...joint.options.filter((o) => !['dahai', 'reach', 'pass'].includes(o.type)).map((o) => o.p));
  const reachIsBest = reach > 0 && reach >= topDahai && reach >= topOther;
  const out: PartialDecision[] = [];
  for (const p of splitJoint(game, joint)) {
    let options = p.eval.options;
    if (p.kind === 'dahai') {
      if (topOther > Math.max(topDahai, reach)) continue; // 最善が槓・和了の局面は、打牌として比べない
      const byKind: Record<string, number> = {};
      for (const o of joint.options) if (o.type === 'dahai' && o.tile) byKind[kindOf(o.tile)] = Math.max(byKind[kindOf(o.tile)] || 0, o.p);
      if (reachIsBest) {
        const declared = joint.options.filter((o) => o.type === 'reach' && o.tile).sort((a, b) => b.p - a.p)[0]?.tile;
        if (declared) byKind[kindOf(declared)] = Math.max(byKind[kindOf(declared)] || 0, reach);
      }
      options = Object.keys(byKind).map((action) => ({ action, value: byKind[action] }));
      if (!options.some((o) => o.action === p.actual)) options.push({ action: p.actual, value: 0 });
    } else if (p.kind === 'reach') {
      options = versus([['reach', reach], ['dama', Math.max(topDahai, topOther)]]);
    } else if (p.kind === 'kan') {
      const pairs: [string, number][] = [['nokan', Math.max(topDahai, reach)]];
      if (ankan > 0 || p.actual === 'ankan') pairs.push(['ankan', ankan]);
      if (kakan > 0 || p.actual === 'kakan') pairs.push(['kakan', kakan]);
      options = versus(pairs);
    }
    out.push({ ...p, eval: graded(p.actual, options, bucket) });
  }
  return out;
}

/** 検討結果の文書から、検討した席の判断ごとの評価を作る。game は同じ対局の半荘(gokujanMatchesGame で確かめたもの) */
export function partialsFromGokujanReview(doc: Raw, game: Game): PartialDecision[] {
  const seen = new Set<string>();
  const out: PartialDecision[] = [];
  for (const loc of locate(doc, game)) {
    for (const p of partialsOf(game, loc)) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      out.push(p);
    }
  }
  return out;
}
