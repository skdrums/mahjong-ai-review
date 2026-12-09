// ============================================================================
// 対戦用: 半荘の進行(局の移り方・終わり方)と、AI に渡す牌譜づくり。
// 局の移り方と終局の条件は Epsilon の検算(天鳳の東南戦)に合わせている:
//   - 0 点未満が出たら終わり
//   - 南4局以降: 親が流れた時にトップが 30000 点以上なら終わり。西4局で親が流れたら点に関係なく終わり
//   - 南4局以降で親が連荘(和了・聴牌)した時は、親がトップで 30000 点以上なら終わり
//   - 途中流局は連荘。トップの同点は起家に近い方が上。残った供託はトップへ
// ============================================================================
import { kyokuEndEvents, kyokuEvent, startKyokuEvent, type MjaiRecordEvent } from '../mjai';
import type { Game, Kyoku, Tile } from '../types';
import { Round, allTiles, shuffledWall, type RoundOutcome } from './round';
import { newSeed, seededWall } from './wall';

const BAKAZE: Kyoku['bakaze'][] = ['E', 'S', 'W', 'N'];
const LAST_ROUND = 7; // 南4局
const FINAL_ROUND = 11; // 西4局
const UMA = [20, 10, -10, -20];

export interface TableState {
  /** 0 = 東1局 … 7 = 南4局 … 11 = 西4局。親は round % 4 の席(席 0 が起家) */
  round: number;
  honba: number;
  kyotaku: number;
  scores: number[];
}

/** 順位(席の並び。同点は起家に近い方が上) */
export function placement(scores: number[]): number[] {
  return [0, 1, 2, 3].sort((a, b) => scores[b] - scores[a] || a - b);
}

/** 1 局が終わった後の卓。over なら半荘の終わり */
export function nextTable(t: TableState, o: RoundOutcome): { over: boolean; next: TableState } {
  const oya = t.round % 4;
  const scores = [...o.scores];
  const top = placement(scores)[0];
  // 本場: 親の和了・流局は +1、子だけの和了は 0
  const next: TableState = { round: t.round, honba: o.renchan || !o.hora ? t.honba + 1 : 0, kyotaku: o.kyotaku, scores };
  let over = scores.some((s) => s < 0);
  if (o.renchan) {
    if (t.round >= LAST_ROUND && !o.noGame && top === oya && scores[top] >= 30000) over = true;
  } else {
    next.round = t.round + 1;
    if (t.round >= LAST_ROUND && (scores[top] >= 30000 || t.round === FINAL_ROUND)) over = true;
  }
  return { over, next };
}

/** 終局の点(残った供託はトップへ) */
export function finalScores(t: TableState): number[] {
  const s = [...t.scores];
  s[placement(s)[0]] += t.kyotaku * 1000;
  return s;
}

/** ウマ・オカ込みのスコア(30000 点返し、ウマ 10-20。端数はトップが持つ) */
export function pointsOf(final: number[]): number[] {
  const order = placement(final);
  const points = [0, 0, 0, 0];
  for (let i = 1; i < 4; i++) {
    points[order[i]] = Math.round(((final[order[i]] - 30000) / 1000 + UMA[i]) * 10) / 10;
    points[order[0]] -= points[order[i]];
  }
  points[order[0]] = Math.round(points[order[0]] * 10) / 10;
  return points;
}

function roundInit(t: TableState, wall: Tile[]) {
  return { bakaze: BAKAZE[Math.floor(t.round / 4)], kyoku: (t.round % 4) + 1, honba: t.honba, kyotaku: t.kyotaku, oya: t.round % 4, scores: t.scores, wall };
}

export class Match {
  names: string[];
  table: TableState;
  /** 終わった局 */
  kyokus: Kyoku[] = [];
  round: Round | null = null;
  over = false;
  /** 山の種。局ごとの山はここから作る(wall.ts)。半荘が終わるまで外に出さない(先の山が分かってしまう) */
  readonly seed: string;
  /** テスト・検算用: 渡すと、種の代わりにこの乱数で山を混ぜる */
  private random?: () => number;

  constructor(names: string[], random?: () => number, seed: string = newSeed()) {
    this.names = names;
    this.random = random;
    this.seed = seed;
    this.table = { round: 0, honba: 0, kyotaku: 0, scores: [25000, 25000, 25000, 25000] };
  }

  startRound(wall?: Tile[]): Round {
    // 局の通し番号 = これまでに終わった局の数(保存した半荘の kyokus の位置と同じ)
    const made = wall ?? (this.random ? shuffledWall(this.random) : seededWall(this.seed, this.kyokus.length));
    this.round = new Round(roundInit(this.table, made));
    return this.round;
  }

  /** 終わった局を積んで、次の卓へ進める */
  finishRound() {
    const r = this.round;
    if (!r || !r.outcome) throw new Error('局が終わっていません');
    this.kyokus.push(r.k);
    const { over, next } = nextTable(this.table, r.outcome);
    this.table = next;
    this.over = over;
    this.round = null;
  }

  finalScores(): number[] { return finalScores(this.table); }

  /** 共通形式の半荘にする(終わった局まで。打ちかけの局は入れない)。種は半荘が終わってから書く */
  toGame(id: string, date: string): Game {
    const final = this.over ? this.finalScores() : [...this.table.scores];
    return {
      ...(this.over && !this.random ? { playSeed: this.seed } : {}),
      id, date, names: this.names, finalScores: final, points: this.over ? pointsOf(final) : [0, 0, 0, 0],
      kyokus: this.kyokus, models: [], decisions: [], sources: { play: id }, hanchan: true, importedAt: new Date().toISOString(),
    };
  }
}

// ---------------------------------------------------------------------------
// Epsilon に渡す牌譜。Epsilon のレビュアーは「ルール上きちんと終わった半荘」しか読まないので、
//   1. 打ちかけの局は、全員ツモ切り・全員見送りで最後まで進めて終わらせる
//   2. その後は、半荘が終わるまで「親が天和で和了る局」を足す(手順は 3 つで、解析の手間がほぼ増えない)
// 足した部分の判断は読まない。
// ---------------------------------------------------------------------------

/** 親の配牌 13 枚 + 第一ツモで天和になる山 */
function tenhouWall(oya: number): Tile[] {
  const hand = ['1m', '2m', '3m', '4m', '5m', '6m', '7p', '8p', '9p', '2s', '3s', '4s', '6s'];
  const draw = '6s';
  const rest = allTiles();
  for (const t of [...hand, draw]) rest.splice(rest.indexOf(t), 1);
  const wall: Tile[] = new Array(136);
  for (let i = 0; i < 13; i++) wall[oya * 13 + i] = hand[i];
  wall[52] = draw;
  let at = 0;
  for (let i = 0; i < 136; i++) if (wall[i] === undefined) wall[i] = rest[at++];
  return wall;
}

/** 半荘が終わるまで足す局 */
export function fillerKyokus(table: TableState, over: boolean): { kyokus: Kyoku[]; table: TableState } {
  const kyokus: Kyoku[] = [];
  let t = table;
  for (let guard = 0; !over && guard < 40; guard++) {
    const oya = t.round % 4;
    const r = new Round(roundInit(t, tenhouWall(oya)));
    r.act(new Map([[oya, { type: 'hora' }]]));
    if (!r.outcome?.hora) throw new Error('天和の局を作れませんでした');
    kyokus.push(r.k);
    ({ over, next: t } = nextTable(t, r.outcome));
  }
  return { kyokus, table: t };
}

function kyokuRecord(k: Kyoku): MjaiRecordEvent[] {
  return [startKyokuEvent(k), ...k.events.map((_, i) => kyokuEvent(k, i)), ...kyokuEndEvents(k)];
}

function wholeRecord(names: string[], kyokus: Kyoku[], table: TableState): MjaiRecordEvent[] {
  return [{ type: 'start_game', names }, ...kyokus.flatMap(kyokuRecord), { type: 'end_game', scores: finalScores(table) }];
}

/**
 * 打ちかけの局の「今の局面」を Epsilon に聞くための牌譜。
 * 牌譜の 0 局目が今の局で、event が今の局面(最後のイベント)の位置。
 */
export function recordForDecision(match: Match): { record: MjaiRecordEvent[]; event: number } {
  const live = match.round;
  if (!live || live.over) throw new Error('打ちかけの局がありません');
  const event = live.k.events.length - 1;
  const r = live.clone();
  for (let guard = 0; !r.over && guard < 400; guard++) r.act();
  if (!r.outcome) throw new Error('局を最後まで進められませんでした');
  const step = nextTable(match.table, r.outcome);
  const filler = fillerKyokus(step.next, step.over);
  return { record: wholeRecord(match.names, [r.k, ...filler.kyokus], filler.table), event };
}

/** 終わった局まで(半荘の途中でもよい)を Epsilon に解析させるための牌譜。先頭 count 局が本物 */
export function recordForReview(match: Match): { record: MjaiRecordEvent[]; count: number } {
  const filler = fillerKyokus(match.table, match.over);
  return { record: wholeRecord(match.names, [...match.kyokus, ...filler.kyokus], filler.table), count: match.kyokus.length };
}
