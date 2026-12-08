// ============================================================================
// 「その局面で選べる手ぜんぶの確率」を返す AI(Epsilon-Prism・miai)の結果を、
// 共通形式の判断(打牌 / 立直 / 鳴き / 槓)に分ける。NAGA と同じ ID・同じ尺度(0..1 の推奨度)になる。
//   打牌 … 牌の種類ごとに、通常の打牌と立直の打牌の確率を足す
//   立直 … 打牌するとした時の、立直の打牌の割合
//   槓   … 暗槓・加槓の確率と、それ以外(しない)
//   鳴き … スルー / チー(下・中・上)/ ポン / カン
// 実際に選んだ手は、AI の出力ではなく牌譜のイベントから決める。
// ============================================================================
import { judge, argmaxAction } from './judge';
import { idx34, kindOf } from './tiles';
import type { ActionKey, AiEval, Decision, DecisionKind, Game, Kyoku, OptionEval, Tile } from './types';

export type JointType = 'dahai' | 'reach' | 'chi' | 'pon' | 'daiminkan' | 'ankan' | 'kakan' | 'hora' | 'pass' | 'other';

export interface JointOption {
  type: JointType;
  /** dahai / reach の切る牌(reach は分からなければ無し) */
  tile?: Tile;
  /** chi で手から出す2枚(鳴いた牌が混ざっていてもよい) */
  consumed?: Tile[];
  p: number;
}

export interface JointDecision {
  kyoku: number;
  /** この判断をする局面 = events[event] まで進めた状態 */
  event: number;
  seat: number;
  options: JointOption[];
}

export interface PartialDecision {
  id: string;
  kyoku: number;
  event: number;
  seat: number;
  kind: DecisionKind;
  actual: ActionKey;
  actualTile?: Tile;
  eval: AiEval;
}

/** チーの形。鳴いた牌が一番小さければ chi_low、間なら chi_mid、一番大きければ chi_high */
export function chiKey(called: Tile, consumed: Tile[]): ActionKey {
  const n = idx34(called);
  const rest = consumed.map(idx34);
  const i = rest.indexOf(n);
  if (rest.length === 3 && i >= 0) rest.splice(i, 1);
  const lo = Math.min(...rest);
  const hi = Math.max(...rest);
  return n < lo ? 'chi_low' : n > hi ? 'chi_high' : 'chi_mid';
}

export type OwnActual =
  | { type: 'dahai' | 'reach'; tile: Tile }
  | { type: 'ankan' | 'kakan' | 'hora' };

/** 自分の手番(events[event] がその席のツモ・チー・ポン)で、実際にした事 */
export function ownActual(k: Kyoku, event: number, seat: number): OwnActual | null {
  const cause = k.events[event];
  if (!cause || !('actor' in cause) || cause.actor !== seat || !['tsumo', 'chi', 'pon'].includes(cause.type)) return null;
  // 嶺上ツモの後は、打牌の前に槓ドラの表示(dora)が挟まることがある
  let at = event + 1;
  while (k.events[at]?.type === 'dora') at++;
  const n = k.events[at];
  if (!n) return cause.type === 'tsumo' ? { type: 'hora' } : null; // ツモ和了で局が終わった
  if (!('actor' in n) || n.actor !== seat) return null;
  if (n.type === 'dahai') return { type: 'dahai', tile: n.pai };
  if (n.type === 'ankan' || n.type === 'kakan') return { type: n.type };
  if (n.type === 'reach') {
    const d = k.events[at + 1];
    return d && d.type === 'dahai' ? { type: 'reach', tile: d.pai } : null;
  }
  return null;
}

/** 他家の打牌(events[event])に対して、その席が実際にした事。先を越された・局が終わった時は null */
export function reactionActual(k: Kyoku, event: number, seat: number): ActionKey | null {
  const cause = k.events[event];
  if (!cause || cause.type !== 'dahai' || cause.actor === seat) return null;
  let n = k.events[event + 1];
  if (n && n.type === 'reach_accepted') n = k.events[event + 2];
  if (!n) return null; // ロン・流局で終わった
  if (n.type === 'chi' || n.type === 'pon' || n.type === 'daiminkan') {
    if (n.actor !== seat) return n.type === 'chi' ? 'pass' : null; // 他家のポン・カンに先を越された
    return n.type === 'chi' ? chiKey(n.pai, n.consumed) : n.type === 'pon' ? 'pon' : 'kan';
  }
  return 'pass';
}

function reachedBefore(k: Kyoku, event: number, seat: number): boolean {
  for (let i = 0; i <= event && i < k.events.length; i++) {
    const e = k.events[i];
    if (e.type === 'reach_accepted' && e.actor === seat) return true;
  }
  return false;
}

function sum(opts: JointOption[], types: JointType[]): number {
  return opts.filter((o) => types.includes(o.type)).reduce((a, o) => a + o.p, 0);
}

/** 1つの局面の出力を、判断(0〜3個)に分ける */
export function splitJoint(game: Game, j: JointDecision): PartialDecision[] {
  const k = game.kyokus[j.kyoku];
  const cause = k?.events[j.event];
  if (!cause) return [];
  const out: PartialDecision[] = [];
  const push = (kind: DecisionKind, actual: ActionKey, options: OptionEval[], actualTile?: Tile) => {
    if (!options.some((o) => o.action === actual)) options.push({ action: actual, value: 0 });
    out.push({ id: `${j.kyoku}:${j.event}:${j.seat}:${kind}`, kyoku: j.kyoku, event: j.event, seat: j.seat, kind, actual, actualTile, eval: judge(actual, argmaxAction(options), options) });
  };

  // --- 他家の打牌への反応 ---
  if (cause.type === 'dahai' && cause.actor !== j.seat) {
    if (j.options.some((o) => o.type === 'hora')) return []; // ロンできる場面は鳴きとして比べない
    const actual = reactionActual(k, j.event, j.seat);
    if (actual == null) return [];
    const values: Record<string, number> = {};
    for (const o of j.options) {
      const key = o.type === 'pass' ? 'pass' : o.type === 'pon' ? 'pon' : o.type === 'daiminkan' ? 'kan' : o.type === 'chi' && o.consumed ? chiKey(cause.pai, o.consumed) : null;
      if (key) values[key] = (values[key] || 0) + o.p;
    }
    const options = Object.keys(values).map((action) => ({ action, value: values[action] }));
    if (options.length >= 2) push('call', actual, options, cause.pai);
    return out;
  }

  // --- 自分の手番 ---
  const actual = ownActual(k, j.event, j.seat);
  if (!actual) return [];
  const discards = j.options.filter((o) => o.type === 'dahai' || o.type === 'reach');
  const total = discards.reduce((a, o) => a + o.p, 0);
  const isDiscard = actual.type === 'dahai' || actual.type === 'reach';

  if (isDiscard && discards.length && !reachedBefore(k, j.event, j.seat)) {
    const byKind: Record<string, number> = {};
    for (const o of discards) if (o.tile) byKind[kindOf(o.tile)] = (byKind[kindOf(o.tile)] || 0) + o.p;
    const options = Object.keys(byKind).map((action) => ({ action, value: byKind[action] }));
    const others = j.options.filter((o) => !['dahai', 'reach', 'pass'].includes(o.type)).map((o) => o.p);
    const top = Math.max(0, ...options.map((o) => o.value));
    // 最善が和了・槓などの局面は、打牌として比べない(NAGA と同じ扱い)
    if (options.length && !others.some((p) => p > top)) push('dahai', kindOf(actual.tile), options, actual.tile);
  }

  if (isDiscard && j.options.some((o) => o.type === 'reach') && total > 0) {
    const rp = sum(j.options, ['reach']) / total;
    push('reach', actual.type === 'reach' ? 'reach' : 'dama', [{ action: 'reach', value: rp }, { action: 'dama', value: 1 - rp }]);
  }

  if (j.options.some((o) => o.type === 'ankan' || o.type === 'kakan') && actual.type !== 'hora') {
    const a = sum(j.options, ['ankan']);
    const b = sum(j.options, ['kakan']);
    const options: OptionEval[] = [{ action: 'nokan', value: Math.max(0, 1 - a - b) }];
    if (a > 0 || actual.type === 'ankan') options.push({ action: 'ankan', value: a });
    if (b > 0 || actual.type === 'kakan') options.push({ action: 'kakan', value: b });
    push('kan', actual.type === 'ankan' ? 'ankan' : actual.type === 'kakan' ? 'kakan' : 'nokan', options);
  }
  return out;
}

/** 1モデルぶんの結果を、判断ごとの評価にする */
export function partialsFromJoint(game: Game, joints: JointDecision[]): PartialDecision[] {
  const seen = new Set<string>();
  const out: PartialDecision[] = [];
  for (const j of joints) {
    for (const p of splitJoint(game, j)) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      out.push(p);
    }
  }
  return out;
}

/** 半荘に、ある AI(engine)のモデルぶんの評価を入れる。同じ engine の前の結果は置き換える */
export function mergeEngine(game: Game, engine: string, results: { model: { id: string; label: string }; partials: PartialDecision[] }[], source: string): Game {
  const byId = new Map<string, Decision>();
  for (const d of game.decisions) {
    const evals = Object.fromEntries(Object.entries(d.evals).filter(([id]) => !id.startsWith(`${engine}:`)));
    byId.set(d.id, { ...d, evals });
  }
  for (const r of results) {
    for (const p of r.partials) {
      let d = byId.get(p.id);
      if (!d) {
        d = { id: p.id, kyoku: p.kyoku, event: p.event, seat: p.seat, kind: p.kind, actual: p.actual, actualTile: p.actualTile, evals: {} };
        byId.set(p.id, d);
      }
      // 実際の手の読みが食い違う判断は入れない(先に入っている方を正とする)
      if (d.actual !== p.actual) continue;
      d.evals[r.model.id] = p.eval;
    }
  }
  const kindOrder: DecisionKind[] = ['dahai', 'reach', 'kan', 'call'];
  const decisions = [...byId.values()]
    .filter((d) => Object.keys(d.evals).length)
    .sort((a, b) => a.kyoku - b.kyoku || a.event - b.event || a.seat - b.seat || kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind));
  const models = [
    ...game.models.filter((m) => m.engine !== engine),
    ...results.map((r) => ({ id: r.model.id, engine, label: r.model.label })),
  ];
  return { ...game, decisions, models, sources: { ...game.sources, [engine]: source } };
}

/** 半荘から、ある AI(engine)の結果だけを取り出す(別の半荘へ移す時に使う) */
export function extractEngine(game: Game, engine: string): { model: { id: string; label: string }; partials: PartialDecision[] }[] {
  return game.models
    .filter((m) => m.engine === engine)
    .map((m) => ({
      model: { id: m.id, label: m.label },
      partials: game.decisions
        .filter((d) => d.evals[m.id])
        .map((d) => ({ id: d.id, kyoku: d.kyoku, event: d.event, seat: d.seat, kind: d.kind, actual: d.actual, actualTile: d.actualTile, eval: d.evals[m.id] })),
    }));
}

/** from にある engine の結果を into へ入れる(into の同じ engine の結果は置き換える) */
export function carryEngine(into: Game, from: Game, engine: string): Game {
  const results = extractEngine(from, engine);
  return results.length ? mergeEngine(into, engine, results, from.sources[engine] ?? '') : into;
}
