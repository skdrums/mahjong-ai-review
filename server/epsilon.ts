// Epsilon AI レビュアーを手元で起動して、半荘を解析させる。
// 準備は scripts/setup-epsilon.sh(engines/epsilon/ に JDK・ビルド済みの jar・重みを置く)。
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync, openSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { epsilonModelLabel, jointFromEpsilonResult } from '../src/core/epsilon';
import { mergeEngine, partialsFromJoint } from '../src/core/joint';
import { withoutKiriage } from '../src/core/kiriage';
import { gameToMjai, mjaiLines } from '../src/core/mjai';
import type { Game } from '../src/core/types';

const DIR = resolve(process.env.EPSILON_DIR || 'engines/epsilon');
const PORT = Number(process.env.EPSILON_PORT || 5188);
const BASE = `http://127.0.0.1:${PORT}`;
const JAR = join(DIR, 'src/epsilon-reviewer/backend/target/epsilon-reviewer-1.0-SNAPSHOT-all.jar');
const MODEL_ID = 'epsilon-prism';

function javaPath(): string | null {
  for (const p of [join(DIR, 'jdk/Contents/Home/bin/java'), join(DIR, 'jdk/bin/java')]) if (existsSync(p)) return p;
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
  if (!javaPath()) return { available: false, reason: 'JDK がありません' };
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
  child = spawn(javaPath()!, ['-jar', JAR, 'serve', '--host', '127.0.0.1', '--port', String(PORT), '--models', modelsFile, '--data-dir', join(DIR, 'data')], {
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

function ownerCookie(): string {
  const file = join(DIR, 'owner.key');
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('base64url'));
  return `epsilon_reviewer_owner=${readFileSync(file, 'utf8').trim()}`;
}

async function call(method: string, path: string, body?: { json?: unknown; bytes?: Buffer }): Promise<any> {
  const headers: Record<string, string> = { cookie: ownerCookie() };
  let payload: BodyInit | undefined;
  if (body?.json !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body.json); }
  if (body?.bytes) { headers['content-type'] = 'application/octet-stream'; payload = new Uint8Array(body.bytes); }
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { method, headers, body: payload });
  } catch {
    // 解析の途中で Java ごと落ちた時。Mac で scripts/epsilon-mac.patch を当てずにビルドした jar だと、入力を転送する所で落ちる
    throw new Error(`Epsilon のサーバーが応答しなくなりました。Mac の場合は bash scripts/setup-epsilon.sh をもう一度実行してください(Mac 向けの修正を当ててビルドし直します)。ログ: ${join(DIR, 'server.log')}`);
  }
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* JSON でない応答 */ }
  if (!res.ok) throw new Error(`Epsilon: ${data?.message || data?.code || data?.error?.message || text.slice(0, 200) || `HTTP ${res.status}`}`);
  return data;
}

/** 半荘を Epsilon-Prism に解析させて、結果を入れた半荘を返す(全席ぶん) */
export async function analyzeWithEpsilon(game: Game, onProgress: (percent: number) => void): Promise<Game> {
  try {
    return await analyzeOnce(game, onProgress);
  } catch (e) {
    // Mac の初回: ライブラリのフォルダーができた後に、場所を教えて起動し直すと通る
    if (child && !startedWithLibs && nativeLibDirs().length) {
      await restart();
      return analyzeOnce(game, onProgress);
    }
    throw e;
  }
}

async function restart(): Promise<void> {
  const old = child;
  if (old) {
    await new Promise<void>((done) => { old.once('exit', () => done()); old.kill('SIGKILL'); });
  }
}

async function analyzeOnce(game: Game, onProgress: (percent: number) => void): Promise<Game> {
  await ensureServer();
  const catalog = await call('GET', '/api/models');
  const model = (catalog.models as any[]).find((m) => m.modelId === MODEL_ID);
  if (!model?.available) throw new Error(`Epsilon のモデルを開けません(${join(DIR, 'server.log')} を見てください)`);
  // Epsilon は切り上げ満貫なしで検算するので、切り上げ満貫の和了は標準の点数に直して渡す(手順は同じ)
  const record = await call('POST', '/api/records', { bytes: Buffer.from(mjaiLines(gameToMjai(withoutKiriage(game).game)), 'utf8') });
  const started = await call('POST', '/api/analyses', { json: { recordId: record.recordId, modelId: model.modelId, revision: model.revision } });
  let resultId = '';
  for (;;) {
    const job = await call('GET', `/api/jobs/${encodeURIComponent(started.jobId)}`);
    onProgress(Number(job.progress) || 0);
    if (job.status === 'completed') { resultId = job.resultId; break; }
    if (job.status === 'failed' || job.status === 'cancelled') throw new Error(`Epsilon の解析に失敗しました(${job.error?.code || job.status})`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  const doc = await call('GET', `/api/results/${encodeURIComponent(resultId)}`);
  const partials = partialsFromJoint(game, jointFromEpsilonResult(doc));
  return mergeEngine(game, 'epsilon', [{ model: { id: `epsilon:${model.revision}`, label: epsilonModelLabel(doc) }, partials }], resultId);
}
