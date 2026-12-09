// 対戦で打った半荘の山を、保存してある種から作り直して牌譜と照らす。
//   npx tsx scripts/play-verify-wall.mts <対局ID(play-…)>
import { verifyWalls } from '../src/core/play/wall';
import { getGame } from '../server/store';

const id = process.argv[2];
const game = id ? getGame(id) : null;
if (!game) { console.error('対局が見つかりません。使い方: npx tsx scripts/play-verify-wall.mts play-YYYYMMDDHHMMSS'); process.exit(1); }
const result = verifyWalls(game);
for (const r of result) console.log(`局 ${r.kyoku + 1}: ${r.ok ? '一致' : `不一致(${r.reason})`}`);
console.log(result.every((r) => r.ok) ? `全 ${result.length} 局の山が種と一致しました` : '種と合わない局があります');
process.exit(result.every((r) => r.ok) ? 0 : 1);
