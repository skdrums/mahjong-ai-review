// 天鳳の牌譜(mjlog)はリポジトリに置かない(天鳳の決まりで牌譜ファイルは再配布できない)。
// 手元の test/fixtures/local/(git 管理外)に置いた時だけ、牌譜を読むテストが走る。
// 置き方: 自分の対局の https://tenhou.net/0/log/?<牌譜ID> を保存して gzip し、下の名前にする。
// 中身は test/fixtures/naga-report-1204-1.json.gz と同じ半荘(牌譜 ID は test/tenhou.test.ts の ID)。
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const FILE = new URL('./fixtures/local/tenhou-log-1204-1.xml.gz', import.meta.url);

export function localTenhouLog(): string | null {
  return existsSync(FILE) ? gunzipSync(readFileSync(FILE)).toString('utf8') : null;
}
