// 使い方:
//   npm run import -- <天鳳の牌譜リンク | NAGA の解析レポート URL | 極雀の検討ページのリンク | PAIFUL の牌譜のリンク>...
//   npm run analyze -- <epsilon|miai|pxr> <牌譜ID|all>
import { ENGINES, listJobs, startJob, waitJobs, type Engine } from './jobs';
import { importGames, listGames } from './store';

const [command, ...args] = process.argv.slice(2);

if (command === 'import' && args.length) {
  const results = await importGames(args);
  for (const r of results) console.log(r.ok ? `OK  ${r.gameId}` : `NG  ${r.input}: ${r.error}`);
  process.exit(results.every((r) => r.ok) ? 0 : 1);
}

if (command === 'analyze' && ENGINES.includes(args[0] as Engine) && args[1]) {
  const engine = args[0] as Engine;
  const ids = args[1] === 'all' ? listGames().filter((g) => !g.models.some((m) => m.engine === engine)).map((g) => g.id) : [args[1]];
  if (!ids.length) { console.log('解析する対局がありません(all は、その AI でまだ解析していない対局が対象)'); process.exit(0); }
  for (const id of ids) startJob(id, engine);
  const timer = setInterval(() => {
    const line = listJobs().filter((j) => j.status === 'running').map((j) => `${j.gameId} ${j.progress}%`).join('  ');
    if (line) console.log(line);
  }, 10000);
  await waitJobs();
  clearInterval(timer);
  for (const j of listJobs()) console.log(j.status === 'done' ? `OK  ${j.gameId}` : `NG  ${j.gameId}: ${j.error}`);
  process.exit(listJobs().every((j) => j.status === 'done') ? 0 : 1);
}

console.error('使い方:\n  npm run import -- <天鳳の牌譜リンク | NAGA の解析レポート URL | 極雀の検討ページのリンク | PAIFUL の牌譜のリンク>...\n  npm run analyze -- <epsilon|miai|pxr> <牌譜ID|all>');
process.exit(1);
