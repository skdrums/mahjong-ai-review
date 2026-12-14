// Epsilon AI レビュアーを手元で起動して、半荘を解析させる。
// 準備は scripts/setup-epsilon.sh(engines/epsilon/ に JDK・ビルド済みの jar・重みを置く)。
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, openSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { epsilonModelLabel, jointFromEpsilonResult } from '../src/core/epsilon';
import { mergeEngine, partialsFromJoint, type JointDecision } from '../src/core/joint';
import { epsilonKyokuSegments, epsilonSegments } from '../src/core/epsilonSegments';
import { withoutKiriage } from '../src/core/kiriage';
import { gameToMjai, mjaiLines } from '../src/core/mjai';
import type { Game } from '../src/core/types';

const DIR = resolve(process.env.EPSILON_DIR || 'engines/epsilon');
export const EPSILON_DIR = DIR;
const PORT = Number(process.env.EPSILON_PORT || 5188);
// レビュアーの作業用フォルダー。1 つのフォルダーは同時に 1 つのレビュアーしか使えない(確認用に別のものを立てる時は変える)
const DATA = resolve(process.env.EPSILON_DATA_DIR || join(DIR, 'data'));
const BASE = `http://127.0.0.1:${PORT}`;
// 配布版のアプリは、同梱したビルド済みの jar を EPSILON_JAR で渡す
const JAR = process.env.EPSILON_JAR ? resolve(process.env.EPSILON_JAR) : join(DIR, 'src/epsilon-reviewer/backend/target/epsilon-reviewer-1.0-SNAPSHOT-all.jar');
export const EPSILON_JAR = JAR;
const MODEL_ID = 'epsilon-prism';

function javaPath(): string | null {
  for (const p of [join(DIR, 'jdk/Contents/Home/bin/java'), join(DIR, 'jdk/bin/java'), join(DIR, 'jdk/bin/java.exe')]) if (existsSync(p)) return p;
  return null;
}

/** 重みのフォルダー(policy.json を持つもの)。名前の大きい方(新しい版)を使う */
function checkpoint(): { path: string; revision: string } | null {
  const models = join(DIR, 'models');
  if (!existsSync(models)) return null;
  const dirs = readdirSync(models).filter((d) => existsSync(join(models, d, 'policy.json'))).sort();
  const name = dirs[dirs.length - 1];
  return name ? { path: join(models, name), revision: name.replace(/^epsilon-prism-/, '') } : null;
}

export function epsilonStatus(): { available: boolean; reason?: string } {
  if (!javaPath()) return { available: false, reason: 'Java がありません' };
  if (!existsSync(JAR)) return { available: false, reason: 'レビュアーがビルドされていません' };
  if (!checkpoint()) return { available: false, reason: '重みがありません' };
  return { available: true };
}

/**
 * Mac では、PyTorch のライブラリ(libshm.dylib)が隣の libtorch_cpu.dylib をビルド時のパスで探して読み込みに失敗する。
 * DJL がライブラリを展開するフォルダーを DYLD_LIBRARY_PATH で教える。フォルダーは最初の解析の時に作られる
 */
function nativeLibDirs(): string[] {
  if (process.platform !== 'darwin') return [];
  const root = join(process.env.DJL_CACHE_DIR || join(homedir(), '.djl.ai'), 'pytorch');
  if (!existsSync(root)) return [];
  return readdirSync(root).filter((d) => d.includes('-osx-')).map((d) => join(root, d));
}
function nativeLibEnv(): Record<string, string> {
  const dirs = nativeLibDirs();
  startedWithLibs = dirs.length > 0;
  return dirs.length ? { DYLD_LIBRARY_PATH: [...dirs, process.env.DYLD_LIBRARY_PATH].filter(Boolean).join(':') } : {};
}
let startedWithLibs = false;

let child: ChildProcess | null = null;
let starting: Promise<void> | null = null;

async function up(): Promise<boolean> {
  try {
    const res = await fetch(`${BASE}/api/models`);
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureServer(): Promise<void> {
  if (await up()) return;
  if (starting) return starting;
  const st = epsilonStatus();
  if (!st.available) throw new Error(`Epsilon を使う準備ができていません(${st.reason})。scripts/setup-epsilon.sh を実行してください`);
  const cp = checkpoint()!;
  const modelsFile = join(DIR, 'models.local.json');
  writeFileSync(modelsFile, JSON.stringify({
    models: [{
      modelId: MODEL_ID, revision: cp.revision, displayName: 'Epsilon-Prism', version: cp.revision,
      series: 'epsilon-prism', variant: 'TENHOU_4P', checkpoint: cp.path, options: { device: 'cpu' },
    }],
    defaultModels: [{ modelId: MODEL_ID, revision: cp.revision }],
  }, null, 2));
  mkdirSync(join(DIR, 'data'), { recursive: true });
  const log = openSync(join(DIR, 'server.log'), 'a');
  child = spawn(javaPath()!, ['-jar', JAR, 'serve', '--host', '127.0.0.1', '--port', String(PORT), '--models', modelsFile, '--data-dir', DATA], {
    cwd: DIR, stdio: ['ignore', log, log], env: { ...process.env, ...nativeLibEnv() },
  });
  child.on('exit', () => { child = null; });
  starting = (async () => {
    for (let i = 0; i < 120; i++) {
      if (await up()) return;
      if (!child) break;
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error(`Epsilon のサーバーが起動しませんでした(${join(DIR, 'server.log')} を見てください)`);
  })().finally(() => { starting = null; });
  return starting;
}

export function stopEpsilon() {
  // Mac では Java の終了処理(Metal の後片付け)が落ちてクラッシュ記録を残すので、後片付けをさせずに止める
  if (child) child.kill('SIGKILL');
}
process.on('exit', stopEpsilon);

/** 解析の途中で Java ごと落ちた時 */
class ServerGone extends Error {}

/** Epsilon が牌譜を読めないと断った時(HTTP 422。検算の食い違い、牌の枚数が合わない、など) */
class RecordRejected extends Error {}

/** Epsilon は持ち主ごとに解析を 1 本ずつしか受けないので、対戦中の問い合わせ(play)は局後の解析(main)と別の持ち主にする */
type Owner = 'main' | 'play';

function ownerCookie(owner: Owner = 'main'): string {
  const file = join(DIR, owner === 'main' ? 'owner.key' : 'owner-play.key');
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('base64url'));
  return `epsilon_reviewer_owner=${readFileSync(file, 'utf8').trim()}`;
}

async function call(method: string, path: string, body?: { json?: unknown; bytes?: Buffer }, owner: Owner = 'main'): Promise<any> {
  const headers: Record<string, string> = { cookie: ownerCookie(owner) };
  let payload: BodyInit | undefined;
  if (body?.json !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body.json); }
  if (body?.bytes) { headers['content-type'] = 'application/octet-stream'; payload = new Uint8Array(body.bytes); }
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { method, headers, body: payload });
  } catch {
    // 解析の途中で Java ごと落ちた時。Mac で scripts/epsilon-mac.patch を当てずにビルドした jar だと、入力を転送する所で落ちる
    throw new ServerGone(`Epsilon のサーバーが応答しなくなりました。Mac の場合は bash scripts/setup-epsilon.sh をもう一度実行してください(Mac 向けの修正を当ててビルドし直します)。ログ: ${join(DIR, 'server.log')}`);
  }
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* JSON でない応答 */ }
  if (!res.ok) {
    const message = `Epsilon: ${data?.message || data?.code || data?.error?.message || text.slice(0, 200) || `HTTP ${res.status}`}`;
    throw res.status === 422 ? new RecordRejected(message) : new Error(message);
  }
  return data;
}

/**
 * 半荘を Epsilon-Prism に解析させて、結果を入れた半荘を返す(全席ぶん)。
 * onNote: 一部の局だけ解析できなかった時などの、失敗ではない知らせ
 */
export async function analyzeWithEpsilon(game: Game, onProgress: (percent: number) => void, onNote: (note: string) => void = () => {}): Promise<Game> {
  let retried = false;
  for (;;) {
    try {
      return game.sources.paiful ? await analyzeKyokus(game, onProgress, onNote) : await analyzeOnce(game, onProgress, onNote);
    } catch (e) {
      // Mac の初回: ライブラリのフォルダーができた後に、場所を教えて起動し直すと通る
      if (child && !startedWithLibs && nativeLibDirs().length) { await restart(); continue; }
      // Java ごと落ちた時(Mac でまれに起きる)は、起動し直して 1 回だけやり直す
      if (e instanceof ServerGone && !retried) { retried = true; await restart(); continue; }
      throw e;
    }
  }
}

async function restart(): Promise<void> {
  const old = child;
  if (old) {
    await new Promise<void>((done) => { old.once('exit', () => done()); old.kill('SIGKILL'); });
  }
}

/** mjai の牌譜(1 行 1 イベント)を解析させて、結果の文書を返す */
async function analyzeRecord(lines: string, model: any, onProgress: (percent: number) => void, pollMs: number, owner: Owner = 'main'): Promise<{ doc: any; resultId: string }> {
  const record = await call('POST', '/api/records', { bytes: Buffer.from(lines, 'utf8') }, owner);
  const started = await call('POST', '/api/analyses', { json: { recordId: record.recordId, modelId: model.modelId, revision: model.revision } }, owner);
  let resultId = '';
  for (;;) {
    const job = await call('GET', `/api/jobs/${encodeURIComponent(started.jobId)}`, undefined, owner);
    onProgress(Number(job.progress) || 0);
    if (job.status === 'completed') { resultId = job.resultId; break; }
    if (job.status === 'failed' || job.status === 'cancelled') throw new Error(`Epsilon の解析に失敗しました(${job.error?.code || job.status})`);
    await new Promise((r) => setTimeout(r, pollMs));
  }
  const doc = await call('GET', `/api/results/${encodeURIComponent(resultId)}`, undefined, owner);
  return { doc, resultId };
}

async function availableModel(): Promise<any> {
  await ensureServer();
  const catalog = await call('GET', '/api/models');
  const model = (catalog.models as any[]).find((m) => m.modelId === MODEL_ID);
  if (!model?.available) throw new Error(`Epsilon のモデルを開けません(${join(DIR, 'server.log')} を見てください)`);
  return model;
}

/** 実験・対戦用: mjai の牌譜をそのまま解析させて、局面ごとの選択肢を返す */
export async function epsilonJoints(lines: string): Promise<JointDecision[]> {
  const model = await availableModel();
  const { doc, resultId } = await analyzeRecord(lines, model, () => {}, 40, 'play');
  // 対戦中は 1 手ごとに結果が増えるので、読んだら消す
  call('DELETE', `/api/results/${encodeURIComponent(resultId)}`, undefined, 'play').catch(() => {});
  return jointFromEpsilonResult(doc);
}

/**
 * 牌譜が Epsilon の検算(再生して点数まで照合する)を通るかだけを確かめる。通らなければ理由を投げる。
 * 読み込んだ牌譜は解析しないと 30 分残り、1 人 4 件・全体 64 件までなので、毎回別の持ち主として送り、上限に当たったら起動し直す。
 */
export async function epsilonCheckRecord(lines: string): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    await ensureServer();
    const res = await fetch(`${BASE}/api/records`, {
      method: 'POST',
      headers: { cookie: `epsilon_reviewer_owner=${randomBytes(32).toString('base64url')}`, 'content-type': 'application/octet-stream' },
      body: new Uint8Array(Buffer.from(lines, 'utf8')),
    });
    if (res.ok) return;
    const text = await res.text();
    if (res.status === 429 && attempt < 2) { await restart(); continue; }
    let message = text.slice(0, 600);
    try { message = JSON.parse(text).message || message; } catch { /* JSON でない応答 */ }
    throw new Error(`Epsilon: ${message}`);
  }
}

/**
 * 対戦の途中の半荘など、牌譜を別に用意して解析させる。lines の先頭 count 局が game の局で、
 * その後ろ(半荘を終わらせるために足した局)の判断は捨てる。
 */
export async function analyzeRecordWithEpsilon(game: Game, lines: string, count: number, onProgress: (percent: number) => void): Promise<Game> {
  const model = await availableModel();
  const { doc, resultId } = await analyzeRecord(lines, model, onProgress, 500);
  const joints = jointFromEpsilonResult(doc).filter((j) => j.kyoku < count);
  return mergeEngine(game, 'epsilon', [{ model: { id: `epsilon:${model.revision}`, label: epsilonModelLabel(doc) }, partials: partialsFromJoint(game, joints) }], resultId);
}

async function analyzeOnce(game: Game, onProgress: (percent: number) => void, onNote: (note: string) => void): Promise<Game> {
  const model = await availableModel();
  // Epsilon は切り上げ満貫なしで検算するので、切り上げ満貫の和了は標準の点数に直して渡す(手順は同じ)
  const fixed = withoutKiriage(game).game;
  let doc: any;
  let resultId = '';
  let joints: JointDecision[] = [];
  try {
    ({ doc, resultId } = await analyzeRecord(mjaiLines(gameToMjai(fixed)), model, onProgress, 1000));
    joints = jointFromEpsilonResult(doc);
  } catch (e) {
    // 検算で断られた時(トビなしの卓で 0 点未満の後も続く半荘など): Epsilon が終局と見なす所で区切って解析する
    if (!(e instanceof Error) || !/Record replay failed/.test(e.message)) throw e;
    try {
      ({ doc, resultId, joints } = await analyzeSegments(fixed, model, onProgress, undefined));
    } catch (e2) {
      // 最後の局が流局で、親の連荘かどうかを読み取れなかった場合は、逆の仮定でもう一度
      if (!(e2 instanceof Error) || !/Record replay failed/.test(e2.message)) throw e2;
      try {
        ({ doc, resultId, joints } = await analyzeSegments(fixed, model, onProgress, false));
      } catch {
        // 区切っても通らない: 天鳳の標準ルールでは成り立たない局がある(途中流局なしの個室で、四風連打などの後も続いた局)。
        // 1 局ずつ渡して、断られた局だけ飛ばす。1 局も通らなければ元の理由を出す
        try {
          return await analyzeKyokus(game, onProgress, onNote);
        } catch (e3) {
          throw e3 instanceof RecordRejected || (e3 instanceof Error && /解析できる局がありません/.test(e3.message)) ? e : e3;
        }
      }
    }
  }
  const partials = partialsFromJoint(game, joints);
  return mergeEngine(game, 'epsilon', [{ model: { id: `epsilon:${model.revision}`, label: epsilonModelLabel(doc) }, partials }], resultId);
}

/** 区切りごとに解析して、判断を半荘の局の番号に直してつなぐ。途中の結果は Epsilon 側から消す(最後の 1 つだけ残す) */
async function analyzeSegments(game: Game, model: any, onProgress: (percent: number) => void, lastRenchan: boolean | undefined): Promise<{ doc: any; resultId: string; joints: JointDecision[] }> {
  const segments = epsilonSegments(game, lastRenchan);
  const joints: JointDecision[] = [];
  let doc: any;
  let resultId = '';
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (resultId) call('DELETE', `/api/results/${encodeURIComponent(resultId)}`).catch(() => {});
    ({ doc, resultId } = await analyzeRecord(mjaiLines(seg.record), model, (p) => onProgress((i * 100 + p) / segments.length), 300));
    for (const j of jointFromEpsilonResult(doc)) if (j.kyoku < seg.count) joints.push({ ...j, kyoku: j.kyoku + seg.from });
  }
  return { doc, resultId, joints };
}

/**
 * 天鳳と違うルールで打った半荘(PAIFUL の牌譜、途中流局なしの個室の天鳳の牌譜): 1 局ずつ、局末を天鳳のルールで付け直した牌譜にして解析する。
 * 天鳳のルールで成り立たない局(途中流局なしのルールで続いた局など)は飛ばして、残りの局の結果を入れる。
 */
async function analyzeKyokus(game: Game, onProgress: (percent: number) => void, onNote: (note: string) => void): Promise<Game> {
  const model = await availableModel();
  const segments = epsilonKyokuSegments(game);
  const joints: JointDecision[] = [];
  const skipped: { kyoku: number; reason: string }[] = [];
  let doc: any;
  let resultId = '';
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if ('error' in seg) { skipped.push({ kyoku: seg.from, reason: seg.error }); continue; }
    try {
      if (resultId) call('DELETE', `/api/results/${encodeURIComponent(resultId)}`).catch(() => {});
      const done = await analyzeRecord(mjaiLines(seg.record), model, (p) => onProgress((i * 100 + p) / segments.length), 300);
      ({ doc, resultId } = done);
      for (const j of jointFromEpsilonResult(doc)) {
        if (j.kyoku >= seg.count) continue;
        const event = seg.eventMap ? seg.eventMap[j.event] : j.event;
        if (seg.masks?.some((m) => m.seat === j.seat && event >= m.from && event <= m.to)) continue;
        joints.push({ ...j, kyoku: j.kyoku + seg.from, event });
      }
    } catch (e) {
      // 牌譜を断られた局だけ飛ばす。サーバーが落ちた時などは、そのまま失敗にする(外側でやり直す)
      if (!(e instanceof RecordRejected)) throw e;
      skipped.push({ kyoku: seg.from, reason: e.message });
    }
  }
  if (!doc) throw new Error(`Epsilon で解析できる局がありませんでした(${skipped[0]?.reason || '局がありません'})`);
  if (skipped.length) {
    const WIND: Record<string, string> = { E: '東', S: '南', W: '西', N: '北' };
    const names = skipped.map(({ kyoku }) => { const k = game.kyokus[kyoku]; return `${WIND[k.bakaze]}${k.kyoku}局${k.honba}本場`; });
    onNote(`${names.join('・')} は解析できませんでした(天鳳のルールで再生できない局。${skipped[0].reason})`);
  }
  const partials = partialsFromJoint(game, joints);
  return mergeEngine(game, 'epsilon', [{ model: { id: `epsilon:${model.revision}`, label: epsilonModelLabel(doc) }, partials }], resultId);
}
