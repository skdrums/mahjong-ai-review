// Epsilon を使う準備を、画面のボタンから行う(配布版のアプリ向け。scripts/setup-epsilon.sh の「取得するだけ」の版)。
// 取得するのは Java の実行環境(Temurin 21 の JRE)と Epsilon-Prism の重み。レビュアーの jar はビルド済みのもの(EPSILON_JAR)を使う。
// PyTorch 本体は、最初の解析の時に Epsilon(DJL)が自分で取得する。
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { EPSILON_DIR as DIR, EPSILON_JAR, epsilonStatus } from './epsilon';

const MODEL_TAG = process.env.EPSILON_MODEL_TAG || 'epsilon-prism-v760';
const MODEL_BASE = `https://github.com/KoutaChan/Epsilon/releases/download/${MODEL_TAG}`;

export interface SetupState {
  /** 画面から準備できるか(ビルド済みの jar がある時だけ) */
  possible: boolean;
  running: boolean;
  step: string;
  percent: number;
  error?: string;
}
const state: SetupState = { possible: false, running: false, step: '', percent: 0 };

export function epsilonSetupState(): SetupState {
  return { ...state, possible: existsSync(EPSILON_JAR) };
}

function platform(): { os: string; arch: string } {
  const os = process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'windows' : process.platform === 'linux' ? 'linux' : '';
  const arch = process.arch === 'arm64' ? 'aarch64' : process.arch === 'x64' ? 'x64' : '';
  if (!os || !arch) throw new Error(`対応していない環境です(${process.platform}-${process.arch})`);
  // PyTorch が Intel の Mac 向けの配布をやめているので、Epsilon は動かない
  if (os === 'mac' && arch === 'x64') throw new Error('Intel の Mac では Epsilon を動かせません(PyTorch が対応していません)');
  return { os, arch };
}

/** 取得しながら進み具合を出し、SHA-256 を返す */
async function download(url: string, file: string, from: number, to: number): Promise<string> {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok || !res.body) throw new Error(`取得できませんでした(HTTP ${res.status}): ${url}`);
  const total = Number(res.headers.get('content-length')) || 0;
  const hash = createHash('sha256');
  const out = createWriteStream(file);
  let got = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    hash.update(chunk);
    if (!out.write(chunk)) await new Promise<void>((r) => out.once('drain', () => r()));
    got += chunk.length;
    if (total) state.percent = Math.round(from + ((to - from) * got) / total);
  }
  await new Promise<void>((done, fail) => { out.on('error', fail); out.end(() => done()); });
  return hash.digest('hex');
}

/** tar.gz も zip も tar で開く(Mac と Windows の tar は zip も読める。Windows は Git などの別の tar を拾わないよう場所を決め打つ) */
function extract(file: string, into: string, strip: number): Promise<void> {
  const tar = process.platform === 'win32' ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
  mkdirSync(into, { recursive: true });
  return new Promise((done, fail) => {
    execFile(tar, ['-xf', file, '-C', into, ...(strip ? ['--strip-components', String(strip)] : [])], (err, _out, stderr) => {
      if (err) fail(new Error(`展開できませんでした: ${stderr || err.message}`)); else done();
    });
  });
}

async function setupJava() {
  if (existsSync(join(DIR, 'jdk'))) return;
  const { os, arch } = platform();
  state.step = 'Java の実行環境を取得';
  const res = await fetch(`https://api.adoptium.net/v3/assets/latest/21/hotspot?architecture=${arch}&image_type=jre&os=${os}&vendor=eclipse`);
  if (!res.ok) throw new Error(`Java の配布元に問い合わせできませんでした(HTTP ${res.status})`);
  const pkg = ((await res.json()) as any[])[0]?.binary?.package;
  if (!pkg?.link || !pkg?.checksum) throw new Error('Java の配布物が見つかりませんでした');
  const file = join(DIR, pkg.name);
  const sum = await download(pkg.link, file, 0, 60);
  if (sum !== pkg.checksum) { rmSync(file, { force: true }); throw new Error('Java の配布物のチェックサムが合いません'); }
  state.step = 'Java の実行環境を展開';
  const tmp = join(DIR, 'jdk.tmp');
  rmSync(tmp, { recursive: true, force: true });
  await extract(file, tmp, 1);
  renameSync(tmp, join(DIR, 'jdk'));
  rmSync(file, { force: true });
}

async function setupModel() {
  const models = join(DIR, 'models');
  if (existsSync(join(models, MODEL_TAG, 'policy.json'))) return;
  state.step = '重みを取得';
  mkdirSync(models, { recursive: true });
  const zip = `${MODEL_TAG}.zip`;
  const file = join(models, zip);
  const sum = await download(`${MODEL_BASE}/${zip}`, file, 60, 95);
  const sumsFile = join(models, 'SHA256SUMS.txt');
  await download(`${MODEL_BASE}/SHA256SUMS.txt`, sumsFile, 95, 96);
  const line = readFileSync(sumsFile, 'utf8').split(/\r?\n/).find((l) => l.trim().endsWith(zip));
  if (!line || line.trim().split(/\s+/)[0].toLowerCase() !== sum) { rmSync(file, { force: true }); throw new Error('重みのチェックサムが合いません'); }
  state.step = '重みを展開';
  await extract(file, models, 0);
  rmSync(file, { force: true });
}

let current: Promise<void> | null = null;

/** 準備を始める(もう走っていればそれを返す)。済んだ所は飛ばす */
export function startEpsilonSetup(): Promise<void> {
  if (current) return current;
  if (!existsSync(EPSILON_JAR)) return Promise.reject(new Error('ビルド済みのレビュアーがありません。scripts/setup-epsilon.sh を実行してください'));
  Object.assign(state, { running: true, step: '', percent: 0, error: undefined });
  current = (async () => {
    try {
      mkdirSync(DIR, { recursive: true });
      await setupJava();
      await setupModel();
      const st = epsilonStatus();
      if (!st.available) throw new Error(st.reason);
      state.percent = 100;
      state.step = '';
    } catch (e) {
      state.error = e instanceof Error ? e.message : String(e);
      throw e;
    } finally {
      state.running = false;
      current = null;
    }
  })();
  current.catch(() => {});
  return current;
}
