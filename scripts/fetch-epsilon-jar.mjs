// 配布版のアプリに同梱する、ビルド済みの Epsilon AI レビュアー一式(jar・ライセンス・ソースの場所・Mac 向けの修正)を vendor/epsilon/ に置く。
// 置いてあるのはこのリポジトリの Releases(タグは下の TAG)。作り方はそのリリースの説明と、zip の中の SOURCE.txt。
// 取得には gh(GitHub CLI)を使う(非公開のリポジトリでも読めるように)。
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const TAG = 'epsilon-reviewer-107d297';
const ZIP = `${TAG}.zip`;
const SHA256 = '46d2fe1d1565bb6f8d2d55e8fb780dd3ec1b576915405c735b21170094dce88c';
const REPO = process.env.GITHUB_REPOSITORY || 'skdrums/mahjong-ai-review';

if (existsSync('vendor/epsilon/epsilon-reviewer.jar')) {
  console.log('vendor/epsilon はもうあります');
  process.exit(0);
}
mkdirSync('vendor', { recursive: true });
const file = join('vendor', ZIP);
execFileSync('gh', ['release', 'download', TAG, '--repo', REPO, '--pattern', ZIP, '--dir', 'vendor', '--clobber'], { stdio: 'inherit' });
const sum = createHash('sha256').update(readFileSync(file)).digest('hex');
if (sum !== SHA256) {
  rmSync(file);
  throw new Error(`チェックサムが合いません: ${sum}`);
}
// Mac と Windows の tar は zip も開ける(Windows は Git などの別の tar を拾わないよう場所を決め打つ)
const tar = process.platform === 'win32' ? join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe') : 'tar';
if (process.platform === 'linux') execFileSync('unzip', ['-q', '-o', file, '-d', 'vendor'], { stdio: 'inherit' });
else execFileSync(tar, ['-xf', file, '-C', 'vendor'], { stdio: 'inherit' });
rmSync(file);
console.log('vendor/epsilon に置きました');
