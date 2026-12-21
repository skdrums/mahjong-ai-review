// pxr を使う準備を、画面のボタンから行う(配布版のアプリ向け。scripts/setup-pxr.sh の「Python ごと入れる」版)。
// PXR_DIR(engines/pxr)の下だけに置く。取得するもの:
//   python/  Python 本体(python-build-standalone の単体配布。OS に Python が入っていなくてよい)
//            その中に pxr-mahjong と依存(PyTorch・riichienv・yamawake・numpy)を pip で入れる
//   wheels/  Windows だけ: pxr-mahjong と yamawake の Windows 向けビルド(作者の配布が無いので、
//            .github/workflows/pxr-wheels.yml で作って Releases の PXR_WHEELS_TAG に置いたもの)
//   models/  pxr の重み(pxr が自分で取得する。CC BY-NC 4.0)
// 入れ終えたら ready.json を書く(途中で止まった時に、半端な Python を使わないため)。
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PXR_DIR as DIR, PXR_MANAGED_DIR, PXR_MANAGED_MODELS, PXR_MANAGED_PYTHON, PXR_MANAGED_READY, pxrManagedEnv, pxrStatus } from './pxr';
import { download, extract } from './setupUtil';

const PXR_VERSION = '1.0.1';
const YAMAWAKE_VERSION = '0.21.1';
/** 作者の配布(Linux・Apple Silicon の Mac の wheel)の一覧 */
const PXR_INDEX = 'https://shintarominami.github.io/pxr-mahjong';

const PYTHON_TAG = '20261215';
const PYTHON_VERSION = '3.12.16';
const PYTHON_BASE = `https://github.com/astral-sh/python-build-standalone/releases/download/${PYTHON_TAG}`;
/** Python 本体(install_only の tar.gz)の、環境ごとの名前と SHA-256 */
const PYTHONS: Record<string, { triple: string; sha256: string }> = {
  'darwin-arm64': { triple: 'aarch64-apple-darwin', sha256: '8f49cf65aeaf5f9e412ba809c8fd298bdd062e51995dcbe68fc566d70495ead4' },
  'win32-x64': { triple: 'x86_64-pc-windows-msvc', sha256: 'b5bd28026facbca690b9bd546d98e638a1fa9351298de0896f0d31073c4e7a81' },
};

/** Windows 向けのビルドの置き場所(このリポジトリの Releases)と SHA-256 */
const PXR_WHEELS_TAG = `pxr-wheels-${PXR_VERSION}`;
const WHEELS_BASE = `https://github.com/${process.env.PXR_WHEELS_REPO || 'skdrums/mahjong-ai-review'}/releases/download/${PXR_WHEELS_TAG}`;
const WINDOWS_WHEELS: { name: string; sha256: string }[] = [
  { name: `yamawake-${YAMAWAKE_VERSION}-cp312-cp312-win_amd64.whl`, sha256: '951acf5fe66d6ecbd5bfba47d856c5e566c774525ac2b638e120a927c6cef7a5' },
  { name: `pxr_mahjong-${PXR_VERSION}-cp312-cp312-win_amd64.whl`, sha256: 'ede96ba49c3921587397f588fdbba2948fae4b256b28cc078795de285a00ee49' },
];

export interface PxrSetupState {
  /** 画面から準備できるか(Apple Silicon の Mac と 64 ビットの Windows) */
  possible: boolean;
  running: boolean;
  step: string;
  percent: number;
  error?: string;
}
const state: PxrSetupState = { possible: false, running: false, step: '', percent: 0 };

function target() {
  return PYTHONS[`${process.platform}-${process.arch}`] ?? null;
}

export function pxrSetupState(): PxrSetupState {
  return { ...state, possible: !!target() };
}

/** 入れた Python でコマンドを走らせる。出力の行を onLine に渡し、失敗したら最後の数行を付けて知らせる */
function runPython(args: string[], what: string, onLine: (line: string) => void = () => {}): Promise<void> {
  return new Promise((done, fail) => {
    const child = spawn(PXR_MANAGED_PYTHON, args, { cwd: DIR, stdio: ['ignore', 'pipe', 'pipe'], env: pxrManagedEnv(), windowsHide: true });
    let tail = '';
    let rest = '';
    const take = (chunk: string) => {
      tail = (tail + chunk).slice(-3000);
      const lines = (rest + chunk).split(/\r?\n/);
      rest = lines.pop() ?? '';
      for (const line of lines) if (line.trim()) onLine(line.trim());
    };
    child.stdout.setEncoding('utf8').on('data', take);
    child.stderr.setEncoding('utf8').on('data', take);
    child.on('error', (e) => fail(new Error(`${what}を始められませんでした: ${e.message}`)));
    child.on('close', (code) => {
      if (code === 0) return done();
      const last = tail.trim().split(/\r?\n/).filter(Boolean).slice(-4).join(' / ');
      fail(new Error(`${what}に失敗しました(終了コード ${code}): ${last.slice(0, 500)}`));
    });
  });
}

async function setupPython() {
  if (existsSync(PXR_MANAGED_PYTHON)) return;
  const t = target()!;
  state.step = 'Python を取得';
  const name = `cpython-${PYTHON_VERSION}+${PYTHON_TAG}-${t.triple}-install_only.tar.gz`;
  const file = join(DIR, 'python.tar.gz');
  const sum = await download(`${PYTHON_BASE}/${encodeURIComponent(name)}`, file, (f) => { state.percent = Math.round(8 * f); });
  if (sum !== t.sha256) { rmSync(file, { force: true }); throw new Error('Python の配布物のチェックサムが合いません'); }
  state.step = 'Python を展開';
  const tmp = join(DIR, 'python.tmp');
  rmSync(tmp, { recursive: true, force: true });
  rmSync(PXR_MANAGED_DIR, { recursive: true, force: true });
  await extract(file, tmp, 1); // 中身は python/ の下にある
  renameSync(tmp, PXR_MANAGED_DIR);
  rmSync(file, { force: true });
  state.percent = 10;
}

/** Windows 向けのビルドを取得して、置いたフォルダーを返す(ほかの OS は作者の配布を pip が取るので null) */
async function setupWheels(): Promise<string | null> {
  if (process.platform !== 'win32') return null;
  const dir = join(DIR, 'wheels');
  mkdirSync(dir, { recursive: true });
  state.step = 'pxr の Windows 向けビルドを取得';
  for (const w of WINDOWS_WHEELS) {
    const file = join(dir, w.name);
    const sum = await download(`${WHEELS_BASE}/${w.name}`, file);
    if (sum !== w.sha256) { rmSync(file, { force: true }); throw new Error(`${w.name} のチェックサムが合いません`); }
  }
  state.percent = 12;
  return dir;
}

async function installPackages(wheels: string | null) {
  state.step = 'pxr-mahjong と PyTorch を入れる';
  // pip の出力から進み具合を出す(取得する物の数はおよそ決まっているので、行の数で 12 → 88 に進める)
  let seen = 0;
  const onLine = (line: string) => {
    const m = line.match(/^(Collecting|Downloading|Installing collected packages)\b\s*(\S*)/);
    if (!m) return;
    seen++;
    state.percent = Math.min(88, 12 + seen * 2);
    if (m[1] === 'Installing collected packages') { state.step = '取得したものを入れる(PyTorch が大きいので少し待ちます)'; state.percent = 80; }
    else if (m[1] === 'Collecting') state.step = `${m[2].replace(/[=<>!~].*$/, '')} を取得`;
  };
  await runPython([
    '-m', 'pip', 'install', '--no-input', '--disable-pip-version-check', '--no-warn-script-location', '--progress-bar', 'off',
    '--only-binary', ':all:', '--find-links', wheels ?? PXR_INDEX, `pxr-mahjong==${PXR_VERSION}`,
  ], 'pxr-mahjong のインストール', onLine);
  state.percent = 90;
}

async function setupWeights() {
  state.step = 'pxr の重みを取得';
  mkdirSync(PXR_MANAGED_MODELS, { recursive: true });
  await runPython(['-c', 'from pxr_mahjong.paths import checkpoint, default_model; import torch, yamawake, riichienv; print(checkpoint(default_model()))'], 'pxr の重みの取得');
  state.percent = 99;
}

let current: Promise<void> | null = null;

/** 準備を始める(もう走っていればそれを返す)。Python の取得が済んでいれば、その先からやり直す */
export function startPxrSetup(): Promise<void> {
  if (current) return current;
  if (!target()) return Promise.reject(new Error(`この環境では画面から準備できません(${process.platform}-${process.arch})。scripts/setup-pxr.sh を使ってください`));
  Object.assign(state, { running: true, step: '', percent: 0, error: undefined });
  current = (async () => {
    try {
      mkdirSync(DIR, { recursive: true });
      rmSync(PXR_MANAGED_READY, { force: true });
      await setupPython();
      const wheels = await setupWheels();
      await installPackages(wheels);
      await setupWeights();
      writeFileSync(PXR_MANAGED_READY, JSON.stringify({ pxr: PXR_VERSION, python: PYTHON_VERSION, at: new Date().toISOString() }));
      const st = pxrStatus();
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
