// 共通形式の半荘を mjai のイベント列にする(他の AI に渡すため)。
//   seat を渡すと、その席から見えない牌(他家の配牌とツモ)を '?' にする。
import type { Game, Kyoku, KyokuEnd } from './types';

export type MjaiRecordEvent = Record<string, unknown>;

export function startGameEvent(game: Game, opt: { seat?: number; names?: boolean } = {}): MjaiRecordEvent {
  const ev: MjaiRecordEvent = { type: 'start_game' };
  if (opt.seat != null) { ev.id = opt.seat; ev.aka_flag = true; ev.num_players = 4; }
  if (opt.names) ev.names = game.names;
  return ev;
}

export function startKyokuEvent(k: Kyoku, seat?: number): MjaiRecordEvent {
  return {
    type: 'start_kyoku',
    bakaze: k.bakaze,
    kyoku: k.kyoku,
    honba: k.honba,
    kyotaku: k.kyotaku,
    oya: k.oya,
    dora_marker: k.doraMarker,
    scores: k.scores,
    tehais: k.tehais.map((h, s) => (seat == null || s === seat ? h : h.map(() => '?'))),
  };
}

/** 局の途中のイベント(events[i] に対応) */
export function kyokuEvent(k: Kyoku, i: number, seat?: number): MjaiRecordEvent {
  const e = k.events[i];
  if (e.type === 'tsumo' && seat != null && e.actor !== seat) return { ...e, pai: '?' };
  return { ...e };
}

const RYUKYOKU_REASON: Record<string, string> = {
  '荒牌平局': 'exhaustive_draw', '流し満貫': 'nagashimangan', '九種九牌': 'kyushukyuhai', '四風連打': 'sufonrenta', '四家立直': 'suchareach', '四開槓': 'sukaikan', '三家和': 'sanchaho',
};

function endEvent(e: KyokuEnd): MjaiRecordEvent {
  if (e.type === 'hora') {
    const ev: MjaiRecordEvent = { type: 'hora', actor: e.actor, target: e.target, deltas: e.deltas };
    if (e.pai) ev.pai = e.pai;
    if (e.uradoraMarkers) ev.uradora_markers = e.uradoraMarkers;
    return ev;
  }
  const ev: MjaiRecordEvent = { type: 'ryukyoku', deltas: e.deltas };
  if (e.tenpais) ev.tenpais = e.tenpais;
  // 対戦で打った局は流局の種類が分かるので書く(Epsilon が結果の種類まで照合する)
  const reason = e.ryukyokuName ? RYUKYOKU_REASON[e.ryukyokuName] : undefined;
  if (reason) ev.reason = reason;
  return ev;
}

/** 局末(和了・流局)と end_kyoku */
export function kyokuEndEvents(k: Kyoku): MjaiRecordEvent[] {
  return [...k.ends.map(endEvent), { type: 'end_kyoku' }];
}

/** 半荘まるごと(全員の手が見える形)。1行1イベントの JSON にして渡す */
export function gameToMjai(game: Game): MjaiRecordEvent[] {
  const out: MjaiRecordEvent[] = [startGameEvent(game, { names: true })];
  for (const k of game.kyokus) {
    out.push(startKyokuEvent(k));
    for (let i = 0; i < k.events.length; i++) out.push(kyokuEvent(k, i));
    out.push(...kyokuEndEvents(k));
  }
  out.push({ type: 'end_game', scores: game.finalScores });
  return out;
}

export function mjaiLines(events: MjaiRecordEvent[]): string {
  return events.map((e) => JSON.stringify(e)).join('\n') + '\n';
}
