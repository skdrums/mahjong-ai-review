// 配布版のアプリと同じ流れを、まっさらな置き場所で通す確認(Mac / Windows のビルドの時に走らせる)。
//   Java と重みの取得(server/epsilonSetup.ts)→ Epsilon の起動 → 1 半荘の解析
// 使い方: npm run smoke(先に node scripts/fetch-epsilon-jar.mjs)。SMOKE_DIR で置き場所を決められる
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';

const dir = process.env.SMOKE_DIR ? resolve(process.env.SMOKE_DIR) : mkdtempSync(join(tmpdir(), 'mar-smoke-'));
process.env.DATA_DIR = join(dir, 'data');
process.env.EPSILON_DIR = join(dir, 'epsilon');
process.env.EPSILON_JAR ??= resolve('vendor/epsilon/epsilon-reviewer.jar');
process.env.EPSILON_PORT ??= '5198';
console.log(`置き場所: ${dir}`);

const { startEpsilonSetup, epsilonSetupState } = await import('../server/epsilonSetup');
const { analyzeWithEpsilon, epsilonStatus, stopEpsilon } = await import('../server/epsilon');
const { gameFromNagaReport } = await import('../src/core/naga');

let last = '';
const timer = setInterval(() => {
  const s = epsilonSetupState();
  const line = `${s.step} ${Math.floor(s.percent / 20) * 20}%`;
  if (s.running && line !== last) console.log(`準備: ${(last = line)}`);
}, 500);
const t0 = Date.now();
await startEpsilonSetup();
clearInterval(timer);
console.log(`準備できました(${Math.round((Date.now() - t0) / 1000)} 秒): ${JSON.stringify(epsilonStatus())}`);

// NAGA のレポートから手順だけの半荘を作り、Epsilon に解析させる
const report = JSON.parse(gunzipSync(readFileSync(new URL('../test/fixtures/naga-report-1204-1.json.gz', import.meta.url))).toString('utf8'));
const game = { ...gameFromNagaReport(report, 'smoke'), models: [], decisions: [], sources: {} };
const t1 = Date.now();
let code = 0;
try {
  const out = await analyzeWithEpsilon(game, () => {});
  const evaluated = out.decisions.filter((d) => Object.keys(d.evals).some((k) => k.startsWith('epsilon:'))).length;
  console.log(`解析できました(${Math.round((Date.now() - t1) / 1000)} 秒): ${out.models.map((m) => m.label).join(', ')} / 判断 ${evaluated} 件`);
  if (!out.models.some((m) => m.id.startsWith('epsilon:')) || evaluated < 300) throw new Error('解析結果が足りません');
} catch (e) {
  console.error(e);
  try { console.error(readFileSync(join(process.env.EPSILON_DIR, 'server.log'), 'utf8').slice(-4000)); } catch { /* ログ無し */ }
  code = 1;
}
stopEpsilon();
process.exit(code);
