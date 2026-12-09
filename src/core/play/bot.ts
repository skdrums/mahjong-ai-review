// 対戦用: 手の選び方。
//   simpleChoice    … かんたん bot(向聴数だけを見る。和了れる時は和了り、聴牌したら立直、鳴かない)
//   choiceFromJoint … AI が返した「選べる手ぜんぶの確率」から、今選べる手を 1 つ決める
import { chiKey, type JointOption } from '../joint';
import type { Tile } from '../types';
import { Majiang } from './mj';
import type { Action, Request, Round } from './round';

/* eslint-disable @typescript-eslint/no-explicit-any */

export function simpleChoice(round: Round, req: Request, random: () => number = Math.random): Action {
  const hora = req.actions.find((a) => a.type === 'hora');
  if (hora) return hora;
  if (req.kind === 'react') return req.actions.find((a) => a.type === 'pass')!;
  const sp = round.shoupaiOf(req.seat);
  const score = (a: Action): number => {
    if (a.type !== 'dahai' && a.type !== 'reach') return -1;
    const after = sp.clone().dapai(a.mj);
    const shanten = Majiang.Util.xiangting(after);
    const ukeire = (Majiang.Util.tingpai(after) || []).length;
    // 向聴数が小さいほど、受け入れが広いほど良い。同じなら立直、あとは乱数で決める
    return -shanten * 1000 + ukeire * 10 + (a.type === 'reach' ? 5 : 0) + random();
  };
  return req.actions.reduce((best, a) => (score(a) > score(best) ? a : best));
}

/** テスト用: 選べる手から乱数で選ぶ(和了・鳴き・槓・立直も混ぜて、進行の分岐を広く通す) */
export function wildChoice(round: Round, req: Request, random: () => number): Action {
  if (random() < 0.7) {
    const special = req.actions.filter((a) => a.type !== 'dahai' && a.type !== 'pass' && a.type !== 'ryukyoku');
    if (special.length && random() < 0.6) return special[Math.floor(random() * special.length)];
    return simpleChoice(round, req, random);
  }
  return req.actions[Math.floor(random() * req.actions.length)];
}

function mapOption(req: Request, o: JointOption, cause: Tile | undefined): Action | null {
  const of = (type: string) => req.actions.filter((a) => a.type === type);
  switch (o.type) {
    case 'dahai':
    case 'reach': {
      const list = of(o.type) as { type: 'dahai' | 'reach'; pai: Tile; tsumogiri: boolean; mj: string }[];
      if (!o.tile) return list[0] ?? null;
      return list.find((a) => a.pai === o.tile) ?? null;
    }
    case 'chi': {
      const list = of('chi') as { type: 'chi'; pai: Tile; consumed: Tile[]; mj: string }[];
      if (!o.consumed || !cause) return list[0] ?? null;
      const key = chiKey(cause, o.consumed);
      return list.find((a) => chiKey(a.pai, a.consumed) === key) ?? null;
    }
    case 'other': return of('ryukyoku')[0] ?? null;
    default: return of(o.type)[0] ?? null;
  }
}

/**
 * AI の出力から手を決める。sample = false なら確率が一番高い手、true なら確率に従って引く。
 * 今選べる手に当てはまらない選択肢は飛ばす。1 つも当てはまらなければ null。
 */
export function choiceFromJoint(req: Request, options: JointOption[], cause: Tile | undefined, sample: boolean, random: () => number = Math.random): Action | null {
  const sorted = [...options].sort((a, b) => b.p - a.p);
  if (sample) {
    const total = sorted.reduce((a, o) => a + o.p, 0);
    let x = random() * total;
    for (const o of sorted) {
      x -= o.p;
      if (x <= 0) {
        const a = mapOption(req, o, cause);
        if (a) return a;
        break;
      }
    }
  }
  for (const o of sorted) {
    const a = mapOption(req, o, cause);
    if (a) return a;
  }
  return null;
}
