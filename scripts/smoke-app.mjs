// electron-builder が作ったアプリ(release/ の下の、インストール前の形)を起動して、画面と API が返るかを確かめる。
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const exe = [
  'release/mac-arm64/Mahjong AI Review.app/Contents/MacOS/Mahjong AI Review',
  'release/win-unpacked/Mahjong AI Review.exe',
].map((p) => resolve(p)).find(existsSync);
if (!exe) throw new Error('release/ にアプリがありません(先に npm run app:dist)');

const port = process.env.SMOKE_APP_PORT || '5997';
const child = spawn(exe, [], {
  env: { ...process.env, MAR_USER_DATA: mkdtempSync(join(tmpdir(), 'mar-app-')), API_PORT: port },
  stdio: 'inherit',
});
let exited = false;
child.on('exit', () => { exited = true; });

let ok = false;
try {
  for (let i = 0; i < 120 && !exited; i++) {
    await new Promise((r) => setTimeout(r, 500));
    try {
      const engines = await (await fetch(`http://127.0.0.1:${port}/api/engines`)).json();
      const page = await (await fetch(`http://127.0.0.1:${port}/`)).text();
      if (!engines.epsilon.setup.possible) throw new Error('同梱した Epsilon のレビュアーが見つかっていません');
      if (!page.includes('<div id="root">')) throw new Error('画面が返りません');
      // 対戦(合法手・点数のライブラリを読む)も始められるか
      const play = await (await fetch(`http://127.0.0.1:${port}/api/play`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ opponents: ['simple', 'simple', 'simple'] }) })).json();
      if (!play.id) throw new Error(`対戦を始められません: ${JSON.stringify(play)}`);
      console.log(`起動できました: ${exe}`);
      ok = true;
      break;
    } catch (e) {
      if (e instanceof Error && !/fetch failed/.test(e.message)) { console.error(e.message); break; }
    }
  }
} finally {
  child.kill();
}
process.exit(ok ? 0 : 1);
