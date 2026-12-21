// AI との対戦(このプロセスの中だけ。再起動すると打ちかけの対戦は消える。終わった局までは半荘として保存してある)。
//   - 相手は Epsilon-Prism(手元で動かす)か、かんたん bot。miai は評価用 API が「ライブ対戦には使わない」と明記しているので相手にはしない
//   - Epsilon には 1 手ごとに「今の局面までの牌譜」を完結させて渡し、その局面の判断を読む(src/core/play/match.ts)
//   - 局が終わるたびに半荘を保存する。設定によって、その局を Epsilon と miai で解析する
import { carryEngine } from '../src/core/joint';
import { mjaiLines } from '../src/core/mjai';
import { choiceFromJoint, simpleChoice } from '../src/core/play/bot';
import { Match, placement, pointsOf, recordForDecision, recordForReview } from '../src/core/play/match';
import type { Action, Request } from '../src/core/play/round';
import { secureInt } from '../src/core/play/wall';
import type { Kyoku, MjaiEvent } from '../src/core/types';
import { analyzeRecordWithEpsilon, epsilonJoints, epsilonStatus } from './epsilon';
import { startCustomJob } from './jobs';
import { analyzeWithMiai } from './miai';
import { analyzeWithPxr } from './pxr';
import { getGame, getSettings, saveGame } from './store';

export type Opponent = 'epsilon' | 'epsilon-sample' | 'simple';
export type Speed = 'fast' | 'normal' | 'slow';
export type ReviewMode = 'kyoku' | 'game';
export interface PlayConfig { opponents: Opponent[]; speed: Speed; review: ReviewMode; }
export interface PlayAuto { win: boolean; noCalls: boolean; tsumogiri: boolean; }

export const OPPONENT_LABEL: Record<Opponent, string> = { epsilon: 'Epsilon', 'epsilon-sample': 'Epsilon(ゆらぎ)', simple: 'かんたんbot' };
/** AI が 1 手にかける時間(ミリ秒。考える時間を含めてこの長さになるまで待つ) */
const SPEED_MS: Record<Speed, number> = { fast: 350, normal: 900, slow: 1800 };

type Phase = 'playing' | 'kyoku_end' | 'finished';

interface Session {
  id: string;
  date: string;
  config: PlayConfig;
  auto: PlayAuto;
  humanSeat: number;
  kinds: (Opponent | 'human')[];
  match: Match;
  phase: Phase;
  version: number;
  /** 自分が今選べる手(待っている間だけ) */
  request: Request | null;
  answer: ((a: Action | undefined) => void) | null;
  thinking: number | null;
  lastKyoku: Kyoku | null;
  notice: string;
  error: string;
  stopped: boolean;
  waiters: (() => void)[];
  /** miai で解析し終えた(か、解析に出した)局の数 */
  miaiFrom: number;
}

const sessions = new Map<string, Session>();
let current: string | null = null;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pad = (n: number) => String(n).padStart(2, '0');

function bump(s: Session) {
  s.version++;
  for (const w of s.waiters.splice(0)) w();
}

export function createPlay(input: Partial<PlayConfig>): Session {
  const eps = epsilonStatus().available;
  const opponents = [0, 1, 2].map((i) => {
    const o = input.opponents?.[i];
    const kind: Opponent = o === 'epsilon' || o === 'epsilon-sample' || o === 'simple' ? o : 'epsilon';
    return !eps && kind !== 'simple' ? 'simple' : kind;
  });
  const config: PlayConfig = {
    opponents,
    speed: input.speed === 'fast' || input.speed === 'slow' ? input.speed : 'normal',
    review: input.review === 'game' ? 'game' : 'kyoku',
  };
  // 前の対戦が残っていたら止める
  for (const old of sessions.values()) { old.stopped = true; old.answer?.(undefined); bump(old); }
  sessions.clear();

  const now = new Date();
  const id = `play-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const humanSeat = secureInt(4);
  const kinds: (Opponent | 'human')[] = [];
  const names: string[] = [];
  const self = getSettings().selfName || 'あなた';
  let at = 0;
  for (let seat = 0; seat < 4; seat++) {
    if (seat === humanSeat) { kinds.push('human'); names.push(self); continue; }
    const kind = opponents[at++];
    kinds.push(kind);
    names.push(`${OPPONENT_LABEL[kind]} ${'ABC'[at - 1]}`);
  }
  const s: Session = {
    id, date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}`,
    config, auto: { win: false, noCalls: false, tsumogiri: false }, humanSeat, kinds, match: new Match(names),
    phase: 'playing', version: 0, request: null, answer: null, thinking: null, lastKyoku: null,
    notice: !eps && (input.opponents || []).some((o) => o !== 'simple') ? 'Epsilon の準備ができていないので、相手はかんたん bot にしました' : '',
    error: '', stopped: false, waiters: [], miaiFrom: 0,
  };
  sessions.set(id, s);
  current = id;
  s.match.startRound();
  void run(s);
  return s;
}

export function currentPlay(): Session | null {
  return current ? sessions.get(current) ?? null : null;
}
export function getPlay(id: string): Session | null {
  return sessions.get(id) ?? null;
}

// ---------------------------------------------------------------- 画面に渡す形
function maskKyoku(k: Kyoku, seat: number): Kyoku {
  return {
    ...k,
    tehais: k.tehais.map((h, s) => (s === seat ? h : h.map(() => '?'))),
    events: k.events.map((e): MjaiEvent => (e.type === 'tsumo' && e.actor !== seat ? { ...e, pai: '?' } : e)),
    ends: [],
  };
}

export function playView(s: Session) {
  const r = s.match.round;
  // 打っている間は他家の手とツモを伏せる。局が終わったら全部見せる
  const kyoku = r ? maskKyoku(r.k, s.humanSeat) : s.lastKyoku;
  const final = s.match.over ? s.match.finalScores() : null;
  return {
    id: s.id, version: s.version, phase: s.phase, config: s.config, auto: s.auto, humanSeat: s.humanSeat, names: s.match.names,
    kinds: s.kinds, kyoku, kyokuIndex: r ? s.match.kyokus.length : s.match.kyokus.length - 1,
    request: s.request ? { kind: s.request.kind, actions: s.request.actions } : null,
    thinking: s.thinking, scores: s.match.table.scores, notice: s.notice, error: s.error,
    final: final ? { scores: final, points: pointsOf(final), order: placement(final) } : null,
  };
}

/** version が進むまで待つ(最長 25 秒) */
export function waitPlay(s: Session, version: number): Promise<void> {
  if (s.version > version || s.stopped) return Promise.resolve();
  return new Promise((done) => {
    const timer = setTimeout(done, 25000);
    s.waiters.push(() => { clearTimeout(timer); done(); });
  });
}

// ---------------------------------------------------------------- 自分の手
export function actPlay(s: Session, input: { type?: string; mj?: string }): boolean {
  if (!s.request || !s.answer) return false;
  const a = s.request.actions.find((x) => x.type === input.type && (!('mj' in x) || x.mj === input.mj));
  if (!a) return false;
  const answer = s.answer;
  s.request = null;
  s.answer = null;
  answer(a);
  return true;
}

export function setAuto(s: Session, patch: Partial<PlayAuto>) {
  s.auto = { win: !!(patch.win ?? s.auto.win), noCalls: !!(patch.noCalls ?? s.auto.noCalls), tsumogiri: !!(patch.tsumogiri ?? s.auto.tsumogiri) };
  // 待っている最中に切り替えた時は、今の選択にもすぐ効かせる
  if (s.request && s.answer) {
    const auto = autoChoice(s, s.request);
    if (auto) actPlay(s, auto as { type: string; mj?: string });
  }
  bump(s);
}

/** 自動で決まる手(自動和了・鳴きなし・ツモ切り・立直後)。人に聞く時は null */
function autoChoice(s: Session, req: Request): Action | null {
  const has = (t: string) => req.actions.find((a) => a.type === t);
  if (s.auto.win && has('hora')) return has('hora')!;
  if (req.kind === 'react') {
    const left = req.actions.filter((a) => a.type === 'hora' || (!s.auto.noCalls && a.type !== 'pass'));
    return left.length ? null : has('pass')!;
  }
  const discards = req.actions.filter((a) => a.type === 'dahai');
  const others = req.actions.filter((a) => a.type !== 'dahai');
  const tsumogiri = discards.find((a) => a.type === 'dahai' && a.tsumogiri);
  // 立直後: 和了も槓も無ければツモ切りしかない
  if (!others.length && discards.length === 1) return discards[0];
  if (s.auto.tsumogiri && tsumogiri && !has('hora')) return tsumogiri;
  return null;
}

function askHuman(s: Session, req: Request): Promise<Action | undefined> {
  const auto = autoChoice(s, req);
  if (auto) return sleep(req.kind === 'turn' ? SPEED_MS[s.config.speed] / 2 : 0).then(() => auto);
  // 鳴きなしの時は、鳴きの選択肢を出さない
  const actions = req.kind === 'react' && s.auto.noCalls ? req.actions.filter((a) => a.type === 'hora' || a.type === 'pass') : req.actions;
  return new Promise((resolve) => {
    s.request = { ...req, actions };
    s.answer = resolve;
    bump(s);
  });
}

// ---------------------------------------------------------------- AI の手
async function decideAI(s: Session, reqs: Request[]): Promise<Map<number, Action>> {
  const r = s.match.round!;
  const out = new Map<number, Action>();
  const ask: Request[] = [];
  for (const q of reqs) {
    const kind = s.kinds[q.seat];
    if (q.actions.length === 1) out.set(q.seat, q.actions[0]);
    else if (kind === 'simple') out.set(q.seat, simpleChoice(r, q));
    else ask.push(q);
  }
  if (!ask.length) return out;
  let failed = '';
  try {
    const { record, event } = recordForDecision(s.match);
    const joints = await epsilonJoints(mjaiLines(record));
    const cause = r.k.events[event];
    const causeTile = cause && 'pai' in cause ? cause.pai : undefined;
    for (const q of ask) {
      const j = joints.find((x) => x.kyoku === 0 && x.event === event && x.seat === q.seat);
      const a = j ? choiceFromJoint(q, j.options, causeTile, s.kinds[q.seat] === 'epsilon-sample') : null;
      if (a) out.set(q.seat, a);
    }
  } catch (e) {
    failed = e instanceof Error ? e.message : String(e);
  }
  for (const q of ask) {
    if (out.has(q.seat)) continue;
    // Epsilon から答えを取れなかった手は、かんたん bot が代わりに打つ
    out.set(q.seat, simpleChoice(r, q));
    s.notice = failed ? `Epsilon が答えられなかった手を、かんたん bot が代わりに打ちました(${failed.slice(0, 160)})` : s.notice;
  }
  return out;
}

// ---------------------------------------------------------------- 進行
async function run(s: Session) {
  try {
    while (!s.stopped && s.phase === 'playing') {
      const r = s.match.round!;
      if (r.over) { endKyoku(s); break; }
      const reqs = r.requests();
      if (!reqs.length) { r.act(); bump(s); continue; }
      const started = Date.now();
      const mine = reqs.find((q) => q.seat === s.humanSeat);
      const theirs = reqs.filter((q) => q.seat !== s.humanSeat);
      const aiTurn = theirs.find((q) => q.kind === 'turn');
      s.thinking = aiTurn ? aiTurn.seat : null;
      if (aiTurn) bump(s);
      const [me, ai] = await Promise.all([mine ? askHuman(s, mine) : Promise.resolve(undefined), decideAI(s, theirs)]);
      if (s.stopped) return;
      if (aiTurn) {
        const wait = SPEED_MS[s.config.speed] - (Date.now() - started);
        if (wait > 0) await sleep(wait);
      }
      if (me) ai.set(s.humanSeat, me);
      s.thinking = null;
      s.request = null;
      s.answer = null;
      r.act(ai);
      bump(s);
    }
  } catch (e) {
    s.error = e instanceof Error ? e.message : String(e);
    console.error('[play]', e);
    bump(s);
  }
}

function endKyoku(s: Session) {
  const r = s.match.round!;
  s.lastKyoku = r.k;
  s.match.finishRound();
  s.phase = s.match.over ? 'finished' : 'kyoku_end';
  // 終わった局までを半荘として保存する(前の局までの解析結果は残す)
  let game = s.match.toGame(s.id, s.date);
  const old = getGame(s.id);
  if (old) for (const engine of ['epsilon', 'miai', 'pxr']) game = carryEngine(game, old, engine);
  saveGame(game);
  if (s.config.review === 'kyoku' || s.match.over) startReview(s);
  bump(s);
}

/** 終わった局までを Epsilon(全員ぶん)と miai(自分の席。まだ聞いていない局だけ)で解析する */
function startReview(s: Session) {
  if (epsilonStatus().available) reviewPlay(s, 'epsilon');
  reviewPlay(s, 'miai');
}

/**
 * 対戦の半荘を解析する(打ちかけでもよい)。miai は、all を渡さなければまだ聞いていない局だけ。
 * 画面の「解析し直す」からも呼ぶ(半荘が終わっていないと、ふつうの解析は Epsilon に断られるため)。
 */
export function reviewPlay(s: Session, engine: 'epsilon' | 'miai' | 'pxr', all = false) {
  // pxr は局ごとに再生するので、打ちかけの半荘でも終わった局までをそのまま渡せる
  if (engine === 'pxr') return startCustomJob(s.id, 'pxr', (game, onProgress) => analyzeWithPxr(game, onProgress));
  if (engine === 'epsilon') {
    const { record, count } = recordForReview(s.match);
    const lines = mjaiLines(record);
    return startCustomJob(s.id, 'epsilon', (game, onProgress) => analyzeRecordWithEpsilon(game, lines, count, onProgress));
  }
  const from = all ? 0 : s.miaiFrom;
  s.miaiFrom = s.match.kyokus.length;
  const seat = s.humanSeat;
  return startCustomJob(s.id, 'miai', (game, onProgress) => analyzeWithMiai(game, seat, getSettings().miaiModes, onProgress, from));
}

export function nextKyoku(s: Session): boolean {
  if (s.phase !== 'kyoku_end') return false;
  s.match.startRound();
  s.phase = 'playing';
  s.notice = '';
  bump(s);
  void run(s);
  return true;
}
