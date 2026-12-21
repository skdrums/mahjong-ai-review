// pxr-mahjong(https://github.com/ShintaroMinami/pxr-mahjong)を手元の Python で動かして、全員ぶんの判断を聞く。
//   - 準備は画面の「pxr を準備する」(server/pxrSetup.ts。engines/pxr/python に Python ごと入れる)か、
//     scripts/setup-pxr.sh(engines/pxr/venv に入れる)。別の Python を使う時は PXR_PYTHON
//   - 解析のたびに server/pxr_review.py を 1 回走らせる(常駐させない)。重みは pxr が最初の 1 回だけ取得する
//   - 局面は手元で計算するだけで、外には送らない
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mergeEngine, partialsFromJoint } from '../src/core/joint';
import { kyokuEndEvents, kyokuEvent, startKyokuEvent } from '../src/core/mjai';
import { PXR_ENGINE, jointsFromPxr, pxrModelId, pxrModelLabel } from '../src/core/pxr';
import type { Game } from '../src/core/types';

export const PXR_DIR = resolve(process.env.PXR_DIR || join('engines', 'pxr'));
const SCRIPT = process.env.PXR_SCRIPT || join(dirname(fileURLToPath(import.meta.url)), 'pxr_review.py');

const WIN = process.platform === 'win32';
/** 「pxr を準備する」で入れる Python(server/pxrSetup.ts)。READY は、pxr-mahjong と重みまで入れ終えた印 */
export const PXR_MANAGED_DIR = join(PXR_DIR, 'python');
export const PXR_MANAGED_PYTHON = WIN ? join(PXR_MANAGED_DIR, 'python.exe') : join(PXR_MANAGED_DIR, 'bin', 'python3');
export const PXR_MANAGED_READY = join(PXR_DIR, 'ready.json');
/** 「pxr を準備する」で取得した重みの置き場所 */
export const PXR_MANAGED_MODELS = join(PXR_DIR, 'models');

/** 使う Python。PXR_PYTHON → scripts/setup-pxr.sh の仮想環境 →「pxr を準備する」で入れたもの、の順 */
function python(): { path: string; managed: boolean } | null {
  if (process.env.PXR_PYTHON) return { path: process.env.PXR_PYTHON, managed: false };
  const venv = WIN ? join(PXR_DIR, 'venv', 'Scripts', 'python.exe') : join(PXR_DIR, 'venv', 'bin', 'python');
  if (existsSync(venv)) return { path: venv, managed: false };
  if (existsSync(PXR_MANAGED_READY) && existsSync(PXR_MANAGED_PYTHON)) return { path: PXR_MANAGED_PYTHON, managed: true };
  return null;
}

/** 入れた Python を動かす時の環境変数(利用者の Python の設定に引きずられないようにする) */
export function pxrManagedEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', PYTHONNOUSERSITE: '1', PXR_MODELS: process.env.PXR_MODELS || PXR_MANAGED_MODELS };
  delete env.PYTHONHOME;
  delete env.PYTHONPATH;
  return env;
}

export function pxrStatus(): { available: boolean; reason?: string } {
  if (!python()) return { available: false, reason: 'pxr-mahjong を入れた Python がありません。「pxr を準備する」を押すか、scripts/setup-pxr.sh を実行してください' };
  if (!existsSync(SCRIPT)) return { available: false, reason: 'pxr_review.py がありません' };
  return { available: true };
}

interface PxrResult {
  model: string;
  device: string;
  decisions: unknown[];
  errors: { kyoku: number; error: string }[];
}

/** pxr_review.py を走らせる。標準出力の "@@" で始まる行だけを読む(ほかは pxr や PyTorch の知らせ) */
function run(input: unknown, onProgress: (percent: number) => void): Promise<PxrResult> {
  return new Promise((done, fail) => {
    const py = python()!;
    const child = spawn(py.path, [SCRIPT], { stdio: ['pipe', 'pipe', 'pipe'], env: py.managed ? pxrManagedEnv() : { ...process.env, PYTHONIOENCODING: 'utf-8' }, windowsHide: true });
    let result: PxrResult | null = null;
    let rest = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.startsWith('@@')) continue;
        try {
          const msg = JSON.parse(line.slice(2));
          if (msg.result) result = msg.result;
          else if (msg.total) onProgress(Math.floor((msg.progress / msg.total) * 100));
        } catch { /* 途中で切れた行は読まない */ }
      }
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => { stderr = (stderr + chunk).slice(-4000); });
    child.on('error', (e) => fail(new Error(`pxr を起動できませんでした: ${e.message}`)));
    child.on('close', (code) => {
      if (result) return done(result);
      const last = stderr.trim().split('\n').filter(Boolean).slice(-3).join(' / ');
      fail(new Error(`pxr の解析が失敗しました(終了コード ${code})${last ? `: ${last.slice(0, 400)}` : ''}`));
    });
    child.stdin.on('error', () => {}); // 起動に失敗した時の書き込みエラーは close 側で伝える
    child.stdin.end(JSON.stringify(input));
  });
}

/**
 * 全員ぶんの判断を pxr に聞いて、結果を入れた半荘を返す。
 * pxr は天鳳ルール(4 人・赤あり)で局を再生するので、再生できない局は、再生できた所までの結果になる(onNote で知らせる)。
 */
export async function analyzeWithPxr(game: Game, onProgress: (percent: number) => void, onNote: (note: string) => void = () => {}): Promise<Game> {
  const st = pxrStatus();
  if (!st.available) throw new Error(`pxr を使う準備ができていません(${st.reason})`);
  const kyokus = game.kyokus.map((k) => [startKyokuEvent(k), ...k.events.map((_, i) => kyokuEvent(k, i)), ...kyokuEndEvents(k)]);
  const input: Record<string, unknown> = { kyokus };
  if (process.env.PXR_DEVICE) input.device = process.env.PXR_DEVICE;
  if (process.env.PXR_WEIGHTS) input.weights = process.env.PXR_WEIGHTS;
  const res = await run(input, onProgress);
  const partials = partialsFromJoint(game, jointsFromPxr(res.decisions));
  if (!partials.length) throw new Error(`pxr から判断を 1 つも取れませんでした${res.errors.length ? `(${res.errors[0].error.slice(0, 200)})` : ''}`);
  if (res.errors.length) {
    const where = res.errors.map((e) => `${e.kyoku + 1}局目`).join('・');
    onNote(`pxr が再生できなかった局は、途中までの結果です(${where}: ${res.errors[0].error.slice(0, 160)})`);
  }
  return mergeEngine(game, PXR_ENGINE, [{ model: { id: pxrModelId(res.model), label: pxrModelLabel(res.model) }, partials }], res.model);
}
