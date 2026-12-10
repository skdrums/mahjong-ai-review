// ============================================================================
// Epsilon が「もう終局」と見なす所で半荘を区切る。
// Epsilon のレビュアーは天鳳の東南戦のルールで牌譜を検算するので、トビなし(0 点未満でも続ける)の卓や、
// 終わり方の違う卓の半荘をそのまま渡すと「終局のはずなのに牌譜が続いている」と拒否される。
// そこで、Epsilon のルールで終局になる所で切って、区切りごとに 1 本の牌譜として渡す
// (区切りの最後が Epsilon のルールで終局でなければ、終局するまで「親が天和で和了る局」を足す)。
// 判断は局面ごとなので、区切っても結果は同じ位置に入る。
// ============================================================================
import { kyokuEndEvents, kyokuEvent, startKyokuEvent, type MjaiRecordEvent } from './mjai';
import { fillerKyokus, nextTable, type TableState } from './play/match';
import type { RoundOutcome } from './play/round';
import type { Game, Kyoku } from './types';

const WIND: Record<Kyoku['bakaze'], number> = { E: 0, S: 1, W: 2, N: 3 };

export interface EpsilonSegment {
  /** 半荘の何局目から(0 始まり) */
  from: number;
  /** 本物の局の数(牌譜のその後ろは、終局させるために足した局) */
  count: number;
  record: MjaiRecordEvent[];
}

function tableOf(k: Kyoku): TableState {
  return { round: WIND[k.bakaze] * 4 + k.kyoku - 1, honba: k.honba, kyotaku: k.kyotaku, scores: [...k.scores] };
}

/**
 * 局の結果。next(次の局)があれば、点・供託・連荘はそこから読む。
 * 最後の局は結果から決める(流局で親の連荘かどうかは、親の点の増減と聴牌の印から。分からなければ lastRenchan)
 */
function outcomeOf(k: Kyoku, next: Kyoku | undefined, lastRenchan: boolean | undefined): RoundOutcome {
  const hora = k.ends.some((e) => e.type === 'hora');
  const tsumos = k.events.filter((e) => e.type === 'tsumo').length;
  const noGame = !hora && tsumos < 70; // 山を引き切っていない流局 = 途中流局
  const last = k.ends[k.ends.length - 1];
  if (next) {
    const t = tableOf(k);
    const n = tableOf(next);
    return { hora, noGame, renchan: n.round === t.round, scores: [...next.scores], kyotaku: next.kyotaku };
  }
  const reaches = k.events.filter((e) => e.type === 'reach_accepted').length;
  let renchan: boolean;
  if (hora) renchan = k.ends.some((e) => e.type === 'hora' && e.actor === k.oya);
  else if (noGame) renchan = true;
  else if (last?.tenpais) renchan = !!last.tenpais[k.oya];
  else if (last && last.deltas[k.oya] !== 0) renchan = last.deltas[k.oya] > 0;
  else renchan = lastRenchan ?? true;
  return { hora, noGame, renchan, scores: last ? [...last.scores] : [...k.scores], kyotaku: hora ? 0 : k.kyotaku + reaches };
}

function kyokuRecord(k: Kyoku): MjaiRecordEvent[] {
  return [startKyokuEvent(k), ...k.events.map((_, i) => kyokuEvent(k, i)), ...kyokuEndEvents(k)];
}

/**
 * 半荘を、Epsilon が 1 本ずつ検算できる牌譜に分ける。
 * lastRenchan: 最後の局が「全員聴牌か全員ノーテンの流局」で親の連荘かどうか読み取れない時の仮定
 */
export function epsilonSegments(game: Game, lastRenchan?: boolean): EpsilonSegment[] {
  const out: EpsilonSegment[] = [];
  const ks = game.kyokus;
  let from = 0;
  for (let i = 0; i < ks.length; i++) {
    const step = nextTable(tableOf(ks[i]), outcomeOf(ks[i], ks[i + 1], lastRenchan));
    const isLast = i === ks.length - 1;
    if (!step.over && !isLast) continue;
    const real = ks.slice(from, i + 1);
    // 最後の区切りが終局になっていなければ、終局するまで局を足す
    const filler = step.over ? [] : fillerKyokus(step.next, false).kyokus;
    out.push({
      from,
      count: real.length,
      // end_game の点は書かない(書くと照合される。区切った牌譜では半荘の最終結果と合わない)
      record: [{ type: 'start_game', names: game.names }, ...[...real, ...filler].flatMap(kyokuRecord), { type: 'end_game' }],
    });
    from = i + 1;
  }
  return out;
}
