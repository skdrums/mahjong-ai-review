// ============================================================================
// 統計。半荘 1 つを 4 席ぶん「回数」で数え(seatStats)、指標は回数の割り算で出す(METRICS)。
// 回数は足し合わせられるので、対局をまたいだ通算や、相手 3 人をまとめた値も同じ式で出せる。
// 項目と定義はスプシ「NAGA対戦管理」の集計と同じ(元は naga_taisen_sheet/core.gs)。
// ============================================================================
import { isGoodWait, shantenOf } from './shanten';
import { idx34 } from './tiles';
import type { AiModel, Decision, Game, Kyoku } from './types';

export type Counters = Record<string, number>;

/** その判断が何巡目か(その席の打牌の数 + 1) */
export function junOf(k: Kyoku, d: Pick<Decision, 'event' | 'seat'>): number {
  let n = 0;
  for (let i = 0; i <= d.event && i < k.events.length; i++) {
    const e = k.events[i];
    if (e.type === 'dahai' && e.actor === d.seat) n++;
  }
  return n + 1;
}

export const modelKey = (modelId: string, field: string) => `M|${modelId}|${field}`;

/** ノーテン罰符の形の点数移動から聴牌の席を決める。決まらなければ null */
function tenpaisFromDeltas(deltas: number[]): boolean[] | null {
  const pos = deltas.filter((d) => d > 0);
  const neg = deltas.filter((d) => d < 0);
  if (!pos.length || !neg.length) return null;
  const pool = pos.reduce((a, d) => a + d, 0);
  if (![3000, 2000].includes(pool) || pool + neg.reduce((a, d) => a + d, 0) !== 0) return null;
  if (pos.some((d) => d !== pos[0]) || neg.some((d) => d !== neg[0])) return null;
  return deltas.map((d) => d > 0);
}

/** 半荘 1 つを 4 席ぶん数える */
export function seatStats(game: Game): Counters[] {
  const S: Counters[] = [0, 1, 2, 3].map(() => ({}));
  const add = (seat: number, key: string, n = 1) => { S[seat][key] = (S[seat][key] || 0) + n; };
  let lastScores: number[] | null = null;

  for (const k of game.kyokus) {
    const hands = k.tehais.map((t) => { const c = new Array(34).fill(0); for (const p of t) c[idx34(p)]++; return c; });
    const melds = [0, 0, 0, 0], furoN = [0, 0, 0, 0], discards = [0, 0, 0, 0];
    const open = [false, false, false, false], reached = [false, false, false, false];
    const won = [false, false, false, false], dealtIn = [false, false, false, false];
    const tenpaiJun: (number | null)[] = [null, null, null, null], reachJun: (number | null)[] = [null, null, null, null];
    const meldT = [0, 1, 2, 3].map(() => new Array(34).fill(0)); // 副露で使っている牌
    let draws = 0;

    for (let x = 0; x < 4; x++) {
      add(x, 'kyoku');
      if (x === k.oya) add(x, 'oyaKyoku');
      add(x, 'haipaiShanten', shantenOf(hands[x], 0));
      add(x, 'shantenKyoku');
    }

    for (const e of k.events) {
      if (e.type === 'dora') continue;
      const a = e.actor;
      if (e.type === 'tsumo') { hands[a][idx34(e.pai)]++; draws++; }
      else if (e.type === 'dahai') {
        hands[a][idx34(e.pai)]--; discards[a]++;
        if (tenpaiJun[a] == null && shantenOf(hands[a], melds[a]) === 0) {
          tenpaiJun[a] = discards[a];
          if (isGoodWait(hands[a], melds[a], meldT[a])) add(a, 'tenpaiGood');
        }
      } else if (e.type === 'chi' || e.type === 'pon' || e.type === 'daiminkan') {
        for (const p of e.consumed) { hands[a][idx34(p)]--; meldT[a][idx34(p)]++; }
        meldT[a][idx34(e.pai)]++;
        melds[a]++; open[a] = true; furoN[a]++;
      } else if (e.type === 'ankan') {
        for (const p of e.consumed) { hands[a][idx34(p)]--; meldT[a][idx34(p)]++; }
        melds[a]++;
      } else if (e.type === 'kakan') { hands[a][idx34(e.pai)]--; meldT[a][idx34(e.pai)]++; }
      else if (e.type === 'reach') reachJun[a] = discards[a] + 1;
      else if (e.type === 'reach_accepted') {
        reached[a] = true;
        add(a, 'riichi');
        if (isGoodWait(hands[a], melds[a], meldT[a])) add(a, 'riichiGood');
        add(a, 'riichiJun', reachJun[a] ?? discards[a]);
        add(a, reached.some((r, i) => r && i !== a) ? 'riichiOikake' : 'riichiFirst');
      }
    }

    const endScores = k.ends.length ? k.ends[k.ends.length - 1].scores : null;
    const income = [0, 1, 2, 3].map((x) => (endScores ? endScores[x] - k.scores[x] : 0));
    if (endScores) lastScores = endScores;

    for (const e of k.ends) {
      if (e.type === 'hora') {
        const w = e.actor ?? 0, tg = e.target ?? w, isTsumo = w === tg;
        const yaku = (id: number) => e.yakus?.find((y) => y[0] === id);
        const isRiichi = e.yakus ? !!(yaku(1) || yaku(21)) : reached[w];
        won[w] = true;
        add(w, 'hora');
        add(w, 'horaPoint', e.deltas[w]);
        add(w, 'horaJun', discards[w] + 1);
        if (isTsumo) add(w, 'horaTsumo');
        if (isRiichi) {
          add(w, 'horaRiichi');
          // 一発・裏ドラは役の内訳がある牌譜でだけ数える
          if (e.yakus) {
            add(w, 'horaRiichiYaku');
            if (yaku(2)) add(w, 'ippatsu');
            if ((yaku(53)?.[1] ?? 0) > 0) add(w, 'uraHit');
          }
        } else add(w, open[w] ? 'horaFuro' : 'horaDama');
        if (!isTsumo) {
          dealtIn[tg] = true;
          add(tg, 'hoju');
          add(tg, 'hojuPoint', -e.deltas[tg]);
          add(tg, reached[tg] ? 'hojuRiichi' : open[tg] ? 'hojuFuro' : 'hojuMenzen');
        } else {
          for (let y = 0; y < 4; y++) if (y !== w) { add(y, 'hiTsumo'); add(y, 'hiTsumoPoint', -e.deltas[y]); }
        }
      } else {
        if (70 - draws > 0) continue; // 途中流局(九種九牌・四風連打など)
        const tp = tenpaisFromDeltas(e.deltas)
          ?? (e.tenpais?.includes(false) ? e.tenpais : [0, 1, 2, 3].map((z) => shantenOf(hands[z], melds[z]) === 0));
        for (let z = 0; z < 4; z++) { add(z, 'ryukyoku'); if (tp[z]) add(z, 'ryukyokuTenpai'); }
      }
    }

    for (let x = 0; x < 4; x++) {
      add(x, 'income', income[x]);
      if (reached[x]) { add(x, 'riichiIncome', income[x]); if (won[x]) add(x, 'riichiHora'); if (dealtIn[x]) add(x, 'riichiHoju'); }
      if (open[x]) {
        add(x, 'furoKyoku'); add(x, 'furoCount', furoN[x]); add(x, 'furoIncome', income[x]);
        if (won[x]) add(x, 'furoHora');
        if (dealtIn[x]) add(x, 'furoHoju');
      }
      if (tenpaiJun[x] != null) { add(x, 'tenpaiKyoku'); add(x, 'tenpaiJun', tenpaiJun[x]!); add(x, 'tenpaiJunN'); }
      else if (won[x]) add(x, 'tenpaiKyoku');
    }
  }

  // 半荘の結果
  const finals = game.finalScores.some(Boolean) ? game.finalScores : lastScores || [0, 0, 0, 0];
  const order = [0, 1, 2, 3].sort((p, q) => game.points[q] - game.points[p] || finals[q] - finals[p] || p - q);
  order.forEach((seat, r) => {
    add(seat, 'n');
    add(seat, 'rankSum', r + 1);
    add(seat, `r${r + 1}`);
    if (finals[seat] < 0) add(seat, 'tobi');
    add(seat, 'scoreSum', game.points[seat]);
    add(seat, 'finalSum', finals[seat]);
  });

  // AI との比較(評価のある判断だけ)
  for (const d of game.decisions) {
    for (const [id, ev] of Object.entries(d.evals)) {
      const k = (f: string) => modelKey(id, f);
      const v = (action: string) => ev.options.find((o) => o.action === action)?.value ?? 0;
      if (d.kind === 'dahai') {
        add(d.seat, k('dec'));
        if (ev.best !== d.actual) {
          add(d.seat, k('miss'));
          add(d.seat, k('nr'), Math.abs(v(d.actual) - v(ev.best)));
          if (v(d.actual) < 0.05) add(d.seat, k('bad'));
        }
      } else if (d.kind === 'reach') {
        add(d.seat, k('rOpp'));
        if (ev.best !== d.actual) add(d.seat, k('rMiss'));
        if (ev.best === 'reach') add(d.seat, k('rAi'));
        if (d.actual === 'reach') add(d.seat, k('rMe'));
      } else if (d.kind === 'call') {
        add(d.seat, k('hOpp'));
        if (ev.best !== d.actual) add(d.seat, k('hMiss'));
        if (ev.best !== 'pass') add(d.seat, k('hAi'));
        if (d.actual !== 'pass') add(d.seat, k('hMe'));
      }
    }
  }
  return S;
}

export function addCounters(into: Counters, s: Counters): Counters {
  for (const [k, v] of Object.entries(s)) into[k] = (into[k] || 0) + v;
  return into;
}

// ---------------------------------------------------------------------------
// 指標。den が無いものは num がそのまま値。dir: 1=高いほど良い、-1=低いほど良い、0=良し悪しなし
// ---------------------------------------------------------------------------
export type MetricFormat = 'pct' | 'n1' | 'n2' | 'int';
export interface Metric {
  key: string;
  label: string;
  cat: string;
  num: (s: Counters) => number;
  den?: (s: Counters) => number;
  fmt: MetricFormat;
  dir: 1 | -1 | 0;
  note?: string;
}

const g = (k: string) => (s: Counters) => s[k] || 0;
const M = (key: string, label: string, cat: string, num: Metric['num'], den: Metric['den'] | null, fmt: MetricFormat, dir: 1 | -1 | 0, note?: string): Metric =>
  ({ key, label, cat, num, den: den ?? undefined, fmt, dir, note });

export const BASE_METRICS: Metric[] = [
  M('games', '対局数', '戦績', g('n'), null, 'int', 0, '相手は延べ人数'),
  M('kyoku', '局数', '戦績', g('kyoku'), null, 'int', 0, '相手は延べ'),
  M('avgRank', '平均順位', '戦績', g('rankSum'), g('n'), 'n2', -1),
  M('r1', '1位率', '戦績', g('r1'), g('n'), 'pct', 1),
  M('r2', '2位率', '戦績', g('r2'), g('n'), 'pct', 0),
  M('r3', '3位率', '戦績', g('r3'), g('n'), 'pct', 0),
  M('r4', '4位率', '戦績', g('r4'), g('n'), 'pct', -1),
  M('rentai', '連対率', '戦績', (s) => (s.r1 || 0) + (s.r2 || 0), g('n'), 'pct', 1),
  M('lastAvoid', 'ラス回避率', '戦績', (s) => (s.n || 0) - (s.r4 || 0), g('n'), 'pct', 1),
  M('tobi', '飛び率', '戦績', g('tobi'), g('n'), 'pct', -1),
  M('avgScore', '平均スコア', '戦績', g('scoreSum'), g('n'), 'n1', 1, 'ウマ・オカ込み'),
  M('totalScore', '通算スコア', '戦績', g('scoreSum'), null, 'n1', 1, 'ウマ・オカ込み'),
  M('avgFinal', '平均最終持ち点', '戦績', g('finalSum'), g('n'), 'int', 1),

  M('income', '局収支', '局', g('income'), g('kyoku'), 'int', 1, '1局あたりの点数の増減'),
  M('horaRate', '和了率', '和了', g('hora'), g('kyoku'), 'pct', 1),
  M('horaPoint', '平均和了点', '和了', g('horaPoint'), g('hora'), 'int', 1, '供託・本場込み'),
  M('horaJun', '平均和了巡目', '和了', g('horaJun'), g('hora'), 'n1', -1),
  M('tsumoShare', 'ツモ和了の割合', '和了', g('horaTsumo'), g('hora'), 'pct', 0),
  M('horaRiichiShare', '立直和了の割合', '和了', g('horaRiichi'), g('hora'), 'pct', 0),
  M('horaFuroShare', '副露和了の割合', '和了', g('horaFuro'), g('hora'), 'pct', 0),
  M('horaDamaShare', 'ダマ和了の割合', '和了', g('horaDama'), g('hora'), 'pct', 0),
  M('ippatsu', '一発率', '和了', g('ippatsu'), g('horaRiichiYaku'), 'pct', 0, '立直和了のうち'),
  M('ura', '裏ドラ率', '和了', g('uraHit'), g('horaRiichiYaku'), 'pct', 0, '立直和了のうち'),

  M('hojuRate', '放銃率', '放銃', g('hoju'), g('kyoku'), 'pct', -1),
  M('hojuPoint', '平均放銃点', '放銃', g('hojuPoint'), g('hoju'), 'int', -1),
  M('hojuRiichiShare', '放銃時 立直中の割合', '放銃', g('hojuRiichi'), g('hoju'), 'pct', 0),
  M('hojuFuroShare', '放銃時 副露中の割合', '放銃', g('hojuFuro'), g('hoju'), 'pct', 0),
  M('hojuMenzenShare', '放銃時 門前(非立直)の割合', '放銃', g('hojuMenzen'), g('hoju'), 'pct', 0),
  M('hiTsumoRate', '被ツモ率', '放銃', g('hiTsumo'), g('kyoku'), 'pct', -1),
  M('hiTsumoPoint', '平均被ツモ点', '放銃', g('hiTsumoPoint'), g('hiTsumo'), 'int', -1),

  M('riichiRate', '立直率', '立直', g('riichi'), g('kyoku'), 'pct', 0),
  M('riichiJun', '平均立直巡目', '立直', g('riichiJun'), g('riichi'), 'n1', -1),
  M('riichiGood', '立直時好形率', '立直', g('riichiGood'), g('riichi'), 'pct', 1, '待ち2種以上かつ自分で使っていない待ち牌5枚以上'),
  M('riichiFirst', '先制立直率', '立直', g('riichiFirst'), g('riichi'), 'pct', 1, '立直のうち'),
  M('riichiOikake', '追っかけ立直率', '立直', g('riichiOikake'), g('riichi'), 'pct', 0, '立直のうち'),
  M('riichiHora', '立直後の和了率', '立直', g('riichiHora'), g('riichi'), 'pct', 1),
  M('riichiHoju', '立直後の放銃率', '立直', g('riichiHoju'), g('riichi'), 'pct', -1),
  M('riichiIncome', '立直収支', '立直', g('riichiIncome'), g('riichi'), 'int', 1, '立直した局の平均収支'),

  M('furoRate', '副露率', '副露', g('furoKyoku'), g('kyoku'), 'pct', 0),
  M('furoCount', '平均副露数', '副露', g('furoCount'), g('furoKyoku'), 'n2', 0, '副露した局あたり'),
  M('furoHora', '副露後の和了率', '副露', g('furoHora'), g('furoKyoku'), 'pct', 1),
  M('furoHoju', '副露後の放銃率', '副露', g('furoHoju'), g('furoKyoku'), 'pct', -1),
  M('furoIncome', '副露収支', '副露', g('furoIncome'), g('furoKyoku'), 'int', 1, '副露した局の平均収支'),

  M('ryukyokuRate', '流局率', '流局・聴牌', g('ryukyoku'), g('kyoku'), 'pct', 0, '途中流局を除く'),
  M('ryukyokuTenpai', '流局時聴牌率', '流局・聴牌', g('ryukyokuTenpai'), g('ryukyoku'), 'pct', 1),
  M('tenpaiRate', '聴牌率', '流局・聴牌', g('tenpaiKyoku'), g('kyoku'), 'pct', 1, '局中に一度でも聴牌した割合'),
  M('tenpaiGood', '聴牌時好形率', '流局・聴牌', g('tenpaiGood'), g('tenpaiJunN'), 'pct', 1, '最初に聴牌した時の待ちが好形'),
  M('tenpaiJun', '平均聴牌巡目', '流局・聴牌', g('tenpaiJun'), g('tenpaiJunN'), 'n1', -1),
  M('haipaiShanten', '配牌向聴数', '流局・聴牌', g('haipaiShanten'), g('shantenKyoku'), 'n2', 0),
];

/** AI 1 つぶんの指標(その AI の評価がある判断の中での値) */
export function modelMetrics(model: AiModel): Metric[] {
  const k = (f: string) => g(modelKey(model.id, f));
  const cat = `AIとの一致 ${model.label}`;
  const L = model.label;
  return [
    M(`match|${model.id}`, `打牌の一致率(${L})`, cat, (s) => k('dec')(s) - k('miss')(s), k('dec'), 'pct', 1, 'AI の最善手と同じ牌を切った割合'),
    M(`bad|${model.id}`, `悪手率(${L})`, cat, k('bad'), k('dec'), 'pct', -1, '切った牌の推奨度が 5% 未満'),
    M(`sim|${model.id}`, `類似度(${L})`, cat, (s) => 100 * (k('dec')(s) - k('nr')(s)), k('dec'), 'n1', 1, '100 −(最善手との推奨度の差の平均)'),
    M(`reachMatch|${model.id}`, `立直判断の一致率(${L})`, cat, (s) => k('rOpp')(s) - k('rMiss')(s), k('rOpp'), 'pct', 1, '立直できる手番のうち'),
    M(`callMatch|${model.id}`, `鳴き判断の一致率(${L})`, cat, (s) => k('hOpp')(s) - k('hMiss')(s), k('hOpp'), 'pct', 1, '鳴ける場面のうち'),
  ];
}

export function allMetrics(models: AiModel[]): Metric[] {
  const senseki = BASE_METRICS.filter((m) => m.cat === '戦績');
  return [...senseki, ...models.flatMap(modelMetrics), ...BASE_METRICS.filter((m) => m.cat !== '戦績')];
}

/** 回数から指標の値。分母が 0 なら null */
export function metricValue(m: Metric, s: Counters | undefined): number | null {
  if (!s) return null;
  const n = m.num(s);
  if (!m.den) return n;
  const d = m.den(s);
  return d ? n / d : null;
}

export function formatMetric(m: Pick<Metric, 'fmt'>, v: number | null): string {
  if (v == null || Number.isNaN(v)) return '—';
  if (m.fmt === 'pct') return `${(v * 100).toFixed(1)}%`;
  if (m.fmt === 'n1') return v.toFixed(1);
  if (m.fmt === 'n2') return v.toFixed(2);
  return Math.round(v).toLocaleString();
}

// ---------------------------------------------------------------------------
// 対局ごとの回数と、まとめ方
// ---------------------------------------------------------------------------
export interface GameStats {
  id: string;
  date: string;
  names: string[];
  selfSeat: number;
  seats: Counters[];
}

/** 相手のまとめ方。NAGA の bot は名前に NAGA を含む(天鳳の ◯NAGA04 など) */
export type GroupKey = 'self' | 'naga' | 'human';
export const GROUP_LABEL: Record<GroupKey, string> = { self: '自分', naga: '相手NAGA', human: '相手(人間)' };
export const isNagaName = (name: string) => /NAGA/i.test(name);
export function groupOf(gs: GameStats, seat: number): GroupKey {
  return seat === gs.selfSeat ? 'self' : isNagaName(gs.names[seat]) ? 'naga' : 'human';
}

/** 対局 1 つの中で、列(まとめ方)ごとに回数を足す。byName なら相手は名前ごと */
export function columnsOf(gs: GameStats, byName: boolean): Record<string, Counters> {
  const out: Record<string, Counters> = {};
  gs.seats.forEach((s, seat) => {
    const grp = groupOf(gs, seat);
    const key = grp === 'self' || !byName ? grp : `name:${gs.names[seat]}`;
    out[key] = addCounters(out[key] ?? {}, s);
  });
  return out;
}

export function totalColumns(games: GameStats[], byName: boolean): Record<string, Counters> {
  const out: Record<string, Counters> = {};
  for (const gs of games) for (const [key, s] of Object.entries(columnsOf(gs, byName))) out[key] = addCounters(out[key] ?? {}, s);
  return out;
}

/** AI の打ち筋: 自分の手番・鳴ける場面で、AI なら立直する/鳴く割合と、同じ場面での自分の実際 */
export interface Tendency {
  model: AiModel;
  reachOpp: number; reachAi: number | null; reachMe: number | null;
  callOpp: number; callAi: number | null; callMe: number | null;
}
export function tendencies(self: Counters | undefined, models: AiModel[]): Tendency[] {
  const s = self ?? {};
  const rate = (n: number, d: number) => (d ? n / d : null);
  return models.map((model) => {
    const v = (f: string) => s[modelKey(model.id, f)] || 0;
    return {
      model,
      reachOpp: v('rOpp'), reachAi: rate(v('rAi'), v('rOpp')), reachMe: rate(v('rMe'), v('rOpp')),
      callOpp: v('hOpp'), callAi: rate(v('hAi'), v('hOpp')), callMe: rate(v('hMe'), v('hOpp')),
    };
  });
}
