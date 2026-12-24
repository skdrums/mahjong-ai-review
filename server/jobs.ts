// 解析のジョブ(このプロセスの中だけ。再起動すると消える)。
// 終わったら、その時点で保存されている半荘に自分の AI の結果だけを入れる(他の AI の解析と同時に走ってもよい)。
import { carryEngine } from '../src/core/joint';
import { analyzeWithEpsilon, epsilonStatus } from './epsilon';
import { epsilonSetupState } from './epsilonSetup';
import { analyzeWithMiai } from './miai';
import { analyzeWithPxr, pxrStatus } from './pxr';
import { pxrSetupState } from './pxrSetup';
import { getGame, getSettings, saveGame, selfSeatOfGame } from './store';
import type { Game } from '../src/core/types';

export type Engine = 'epsilon' | 'miai' | 'pxr';
export const ENGINES: Engine[] = ['epsilon', 'miai', 'pxr'];

export interface Job {
  id: string;
  gameId: string;
  engine: Engine;
  status: 'queued' | 'running' | 'done' | 'failed';
  progress: number;
  error?: string;
  /** 失敗ではない知らせ(一部の局だけ解析できなかった、など) */
  note?: string;
  startedAt: string;
  finishedAt?: string;
}

const jobs = new Map<string, Job>();
// miai は送信元ごとに 2 秒に 1 回までなので 1 本ずつ。Epsilon と pxr も CPU / GPU を使い切るので 1 本ずつ
const chains: Record<Engine, Promise<void>> = { epsilon: Promise.resolve(), miai: Promise.resolve(), pxr: Promise.resolve() };

export function listJobs(): Job[] {
  return [...jobs.values()];
}

export function engineInfo() {
  return { epsilon: { ...epsilonStatus(), setup: epsilonSetupState() }, miai: { available: true }, pxr: { ...pxrStatus(), setup: pxrSetupState() } };
}

export function startJob(gameId: string, engine: Engine): Job {
  const id = `${gameId}:${engine}`;
  const running = jobs.get(id);
  if (running && (running.status === 'running' || running.status === 'queued')) return running;
  const target = getGame(gameId);
  if (!target) throw new Error('対局がありません');
  // miai は局面を外のサーバーに送って、送った内容が残る。PAIFUL の牌譜は外に出さない
  if (engine === 'miai' && target.sources.paiful) throw new Error('PAIFUL の牌譜は miai では解析しません(局面を外部のサーバーに送るため)');
  if (engine === 'epsilon') {
    const st = epsilonStatus();
    if (!st.available) throw new Error(`Epsilon を使う準備ができていません(${st.reason})。scripts/setup-epsilon.sh を実行してください`);
  }
  if (engine === 'pxr') {
    const st = pxrStatus();
    if (!st.available) throw new Error(`pxr を使う準備ができていません(${st.reason})`);
  }
  const job: Job = { id, gameId, engine, status: 'queued', progress: 0, startedAt: new Date().toISOString() };
  jobs.set(id, job);
  chains[engine] = chains[engine].then(async () => {
    job.status = 'running';
    try {
      const game = getGame(gameId);
      if (!game) throw new Error('対局がありません');
      const onProgress = (p: number) => { job.progress = Math.max(job.progress, Math.min(99, p)); };
      const onNote = (note: string) => { job.note = note; };
      const analyzed = engine === 'epsilon'
        ? await analyzeWithEpsilon(game, onProgress, onNote)
        : engine === 'pxr' ? await analyzeWithPxr(game, onProgress, onNote)
        : await analyzeWithMiai(game, selfSeatOfGame(game), getSettings().miaiModes, onProgress);
      const latest = getGame(gameId);
      if (latest) saveGame(carryEngine(latest, analyzed, engine));
      job.progress = 100;
      job.status = 'done';
    } catch (e) {
      job.status = 'failed';
      job.error = e instanceof Error ? e.message : String(e);
    }
    job.finishedAt = new Date().toISOString();
  });
  return job;
}

/**
 * 解析のやり方を渡して走らせる(対戦の途中の半荘など、ふつうの解析に乗らないもの)。
 * 同じ半荘・同じ AI のジョブが走っていても、その後ろに並ぶ。
 */
export function startCustomJob(gameId: string, engine: Engine, run: (game: Game, onProgress: (percent: number) => void) => Promise<Game>): Job {
  const job: Job = { id: `${gameId}:${engine}`, gameId, engine, status: 'queued', progress: 0, startedAt: new Date().toISOString() };
  jobs.set(job.id, job);
  chains[engine] = chains[engine].then(async () => {
    job.status = 'running';
    try {
      const game = getGame(gameId);
      if (!game) throw new Error('対局がありません');
      const analyzed = await run(game, (p) => { job.progress = Math.max(job.progress, Math.min(99, p)); });
      const latest = getGame(gameId);
      if (latest) saveGame(carryEngine(latest, analyzed, engine));
      job.progress = 100;
      job.status = 'done';
    } catch (e) {
      job.status = 'failed';
      job.error = e instanceof Error ? e.message : String(e);
    }
    job.finishedAt = new Date().toISOString();
  });
  return job;
}

/** 走っているジョブが終わるまで待つ(CLI 用) */
export async function waitJobs(): Promise<void> {
  await Promise.all(Object.values(chains));
}
