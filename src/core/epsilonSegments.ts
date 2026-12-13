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
import { tenhouEnding } from './play/tenhouEnd';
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

/** 評価を使わない範囲: その席の、手順 from〜to(両端を含む。元の局の位置)の局面での判断 */
export interface DecisionMask { seat: number; from: number; to: number }

export type EpsilonKyokuSegment =
  | (EpsilonSegment & {
    count: 1;
    /** 渡した牌譜の手順の位置 → 元の局の手順の位置(手順を抜いた局だけ) */
    eventMap?: number[];
    /** 評価を使わない判断(赤なしの牌譜で、赤として渡した牌を持っている間のその人の判断) */
    masks?: DecisionMask[];
  })
  | { from: number; count: 1; error: string };

/**
 * 赤なしのルールの局を、天鳳の牌(各色の 5 は普通 3 枚 + 赤 1 枚)で再生できる形にする。
 * 普通の 5 が 4 枚とも見えている色は、そのうち 1 枚を赤として渡す(渡さないと Epsilon が「牌が足りない」と断る)。
 * 赤にする 1 枚は評価への影響がいちばん小さいものを選ぶ: ドラ表示牌にあればそれ(誰の手にも入らない)。
 * 無ければ、手に持たれている間が一番短い 1 枚(持ち主は、その 5 を最初に手放す所で赤を手放したことにする)。
 * 持っている間のその人の判断は、赤を持っているつもりの評価になるので masks で返す(使わない)。
 */
export function withPhantomReds(k: Kyoku): { kyoku: Kyoku; masks: DecisionMask[] } {
  let kyoku = k;
  const masks: DecisionMask[] = [];
  for (const suit of ['m', 'p', 's']) {
    const five = `5${suit}`;
    const red = `5${suit}r`;
    const entries: Entry[] = [];
    let seen = 0;
    let hasRed = false;
    const look = (t: string, entry: Entry) => { if (t === red) hasRed = true; if (t === five) { seen++; entries.push(entry); } };
    look(kyoku.doraMarker, { marker: -1 });
    kyoku.tehais.forEach((h, seat) => h.forEach((t) => look(t, { haipai: seat })));
    kyoku.events.forEach((e, i) => {
      if (e.type === 'tsumo') look(e.pai, { tsumo: i });
      if (e.type === 'dora') look(e.dora_marker, { marker: i });
    });
    if (hasRed || seen !== 4) continue; // 赤ありの牌譜か、まだ見えていない 1 枚がある(それが赤だったことにできる)
    let best: ReturnType<typeof phantomRed> | null = null;
    for (const entry of entries) {
      const tried = phantomRed(kyoku, five, red, entry);
      if (!best || tried.span <= best.span) best = tried; // 同じ長さなら後から来た牌
      if (!tried.span) break;
    }
    if (!best) continue;
    kyoku = best.kyoku;
    if (best.mask) masks.push(best.mask);
  }
  return { kyoku, masks };
}

type Entry = { marker: number } | { haipai: number } | { tsumo: number };

/** entry の 5 を赤として、その牌の行き先を追って書き換える。span は持ち主がその牌を持っていた手順の数 */
function phantomRed(k: Kyoku, five: string, red: string, entry: Entry): { kyoku: Kyoku; span: number; mask?: DecisionMask } {
  const events = k.events.map((e) => ({ ...e })) as Kyoku['events'];
  const out: Kyoku = { ...k, events };
  if ('marker' in entry) {
    if (entry.marker < 0) out.doraMarker = red;
    else (events[entry.marker] as { dora_marker: string }).dora_marker = red;
    return { kyoku: out, span: 0 };
  }
  const swap = (list: string[]): string[] => { const at = list.indexOf(five); return at < 0 ? list : list.map((t, i) => (i === at ? red : t)); };
  let holder: number;
  let from: number;
  if ('haipai' in entry) {
    holder = entry.haipai;
    from = -1;
    out.tehais = k.tehais.map((h, s) => (s === holder ? swap(h) : h));
  } else {
    const e = events[entry.tsumo] as { actor: number; pai: string };
    holder = e.actor;
    from = entry.tsumo;
    e.pai = red;
  }
  // 手の中 → 河(鳴かれたら鳴いた人の面子)か、自分の面子へ。面子に入った後は、同じ人の加槓の元のポンにだけ出てくる
  let where: 'hand' | 'river' | 'meld' | 'gone' = 'hand';
  let owner = holder;
  let to = events.length - 1;
  for (let i = from + 1; i < events.length; i++) {
    const e = events[i];
    if (where === 'river') {
      if (e.type === 'reach_accepted' || e.type === 'dora') continue; // 打牌と鳴きの間に入る(立直の成立、明槓のドラ)
      // 直後の鳴きで取られなければ、河に残る
      if ((e.type === 'chi' || e.type === 'pon' || e.type === 'daiminkan') && e.target === owner && e.pai === five) { e.pai = red; where = 'meld'; owner = e.actor; } else where = 'gone';
      continue;
    }
    if (where === 'hand' && 'actor' in e && e.actor === holder) {
      if (e.type === 'dahai' && e.pai === five) { e.pai = red; where = 'river'; to = i - 1; } else if ((e.type === 'chi' || e.type === 'pon' || e.type === 'daiminkan' || e.type === 'ankan') && e.consumed.includes(five)) { e.consumed = swap(e.consumed); where = 'meld'; to = i - 1; } else if (e.type === 'kakan' && e.pai === five) { e.pai = red; where = 'meld'; to = i - 1; }
    } else if (where === 'meld' && e.type === 'kakan' && e.actor === owner && e.consumed.includes(five) && !e.consumed.includes(red) && e.pai !== red) {
      e.consumed = swap(e.consumed);
    }
    if (where === 'gone') break;
  }
  return { kyoku: out, span: to - from + 1, mask: { seat: holder, from, to } };
}

const TOTAL = 100000; // 天鳳の 4 人ぶんの点(25000 × 4)。Epsilon は持ち点と供託の合計がこれでない局を受け付けない

/**
 * 1 局を、天鳳のルールで再生できる形にする(局面と手順はなるべくそのまま)。
 *   - 持ち点: 合計(供託込み)が 100000 になるよう、4 人から同じだけ引く(30000 点持ちのルール。点差は変わらない)。
 *     その結果 1000 点に足りなくなる人がこの局で立直しているなら、足りないぶんをトップから回す(立直を消すより、点を少し動かす方が
 *     他家の評価への影響が小さい)
 *   - 立直: 天鳳では山の残りが 4 枚未満だと立直できないので、その立直は立直なしの打牌にする
 */
export function tenhouLegalKyoku(k: Kyoku): { kyoku: Kyoku; eventMap?: number[] } {
  const scores = [...k.scores];
  const over = scores.reduce((a, b) => a + b, 0) + k.kyotaku * 1000 - TOTAL;
  if (over) {
    const each = Math.trunc(over / 400) * 100;
    for (let s = 0; s < 4; s++) scores[s] -= each;
    scores[scores.indexOf(Math.max(...scores))] -= over - each * 4; // 4 で割り切れない端数はトップから
  }
  const events: Kyoku['events'] = [];
  const eventMap: number[] = [];
  const dropped = new Set<number>(); // 立直を消した席
  let draws = 0;
  k.events.forEach((e, i) => {
    if (e.type === 'tsumo') draws++;
    if (e.type === 'reach' && 70 - draws < 4) { dropped.add(e.actor); return; }
    if (e.type === 'reach_accepted' && dropped.has(e.actor)) return;
    events.push(e);
    eventMap.push(i);
  });
  for (const e of events) {
    if (e.type !== 'reach' || scores[e.actor] >= 1000) continue;
    const need = 1000 - scores[e.actor];
    scores[e.actor] += need;
    scores[scores.indexOf(Math.max(...scores))] -= need;
  }
  return { kyoku: { ...k, scores, events }, ...(dropped.size ? { eventMap } : {}) };
}

/**
 * 半荘を 1 局ずつの牌譜に分ける(天鳳と違うルールで打った半荘。PAIFUL の牌譜)。
 * 局の始まり(本場・供託。点と赤は上のとおり)は牌譜のまま、局末だけ天鳳のルールで付け直し、その後ろに終局するまで局を足す。
 * 局と局のつながり(連荘・終局の条件・点の移動)が天鳳と違っても、1 局ごとなら検算に掛からない。
 * 天鳳のルールで成り立たない局は error にして返す(その局だけ解析できない)。
 */
export function epsilonKyokuSegments(game: Game): EpsilonKyokuSegment[] {
  return game.kyokus.map((original, i) => {
    try {
      const reds = withPhantomReds(original);
      const { kyoku: k, eventMap } = tenhouLegalKyoku(reds.kyoku);
      const ending = tenhouEnding(k);
      const step = nextTable(tableOf(k), ending.outcome);
      const filler = step.over ? [] : fillerKyokus(step.next, false).kyokus;
      const record: MjaiRecordEvent[] = [{ type: 'start_game', names: game.names }, ...[{ ...k, ends: ending.ends }, ...filler].flatMap(kyokuRecord), { type: 'end_game' }];
      return { from: i, count: 1 as const, record, ...(eventMap ? { eventMap } : {}), ...(reds.masks.length ? { masks: reds.masks } : {}) };
    } catch (e) {
      return { from: i, count: 1 as const, error: e instanceof Error ? e.message : String(e) };
    }
  });
}
