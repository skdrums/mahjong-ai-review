// 使い方: npm run import -- <NAGA の解析レポート URL>...
import { importNaga } from './store';

const inputs = process.argv.slice(2);
if (!inputs.length) {
  console.error('使い方: npm run import -- <NAGA の解析レポート URL>...');
  process.exit(1);
}
const results = await importNaga(inputs);
for (const r of results) console.log(r.ok ? `OK  ${r.gameId}` : `NG  ${r.input}: ${r.error}`);
process.exit(results.every((r) => r.ok) ? 0 : 1);
