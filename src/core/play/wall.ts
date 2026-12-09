// 対戦の山を、半荘ごとの種から作る。
//   - 種は暗号用の乱数(256 ビット)。先の山を予測できない
//   - 局ごとの山は「種 + 局の通し番号」を SHA-512 に通した乱数列で混ぜる。種があれば、後から同じ山を作り直せる(天鳳と同じ性質)
//   - 混ぜ方は Fisher–Yates。添字は、範囲からはみ出た値を捨てて引き直す(割った余りを使うと偏るため)
import { createHash, randomBytes, randomInt } from 'node:crypto';
import type { Game, Tile } from '../types';
import { allTiles } from './round';

/** 半荘の種(16 進 64 文字) */
export function newSeed(): string {
  return randomBytes(32).toString('hex');
}

/** 0 以上 n 未満の整数(暗号用の乱数。席決めなど、後から再現しなくてよいもの) */
export function secureInt(n: number): number {
  return randomInt(n);
}

/** 種と通し番号から、1 バイトずつ取り出せる乱数列を作る */
function byteStream(seed: string, index: number): () => number {
  let block = Buffer.alloc(0);
  let at = 0;
  let counter = 0;
  return () => {
    if (at >= block.length) {
      block = createHash('sha512').update(`${seed}:${index}:${counter++}`).digest();
      at = 0;
    }
    return block[at++];
  };
}

/** 種から、index 番目に始めた局の山(136 枚)を作る。同じ種と番号なら必ず同じ山 */
export function seededWall(seed: string, index: number): Tile[] {
  const next = byteStream(seed, index);
  const w = allTiles();
  for (let i = w.length - 1; i > 0; i--) {
    const n = i + 1; // 0..i から 1 つ選ぶ(n は 136 以下なので 1 バイトで足りる)
    const limit = 256 - (256 % n);
    let b = next();
    while (b >= limit) b = next();
    const j = b % n;
    [w[i], w[j]] = [w[j], w[i]];
  }
  return w;
}

/** 山のうち、配牌(席ごと 13 枚)とツモ・嶺上・ドラ表示の並び。保存した半荘と照らす時に使う */
export function wallParts(wall: Tile[]) {
  return {
    tehais: [0, 1, 2, 3].map((s) => wall.slice(s * 13, s * 13 + 13)),
    tsumo: wall.slice(52, 122),
    rinshan: wall.slice(122, 126),
    dora: wall.slice(126, 131),
    ura: wall.slice(131, 136),
  };
}

/**
 * 保存した対戦の半荘を、種から作り直した山と照らす。局ごとに、配牌・ドラ表示・ツモ(嶺上を含む)の順が合うかを返す。
 * 合わない局があれば、種か牌譜のどちらかが書き換わっている
 */
export function verifyWalls(game: Game): { kyoku: number; ok: boolean; reason?: string }[] {
  if (!game.playSeed) throw new Error('この半荘には山の種がありません(対戦で最後まで打った半荘にだけ入ります)');
  return game.kyokus.map((k, i) => {
    const p = wallParts(seededWall(game.playSeed as string, i));
    const same = (a: Tile[], b: Tile[]) => a.length === b.length && a.every((t, j) => t === b[j]);
    for (let s = 0; s < 4; s++) if (!same([...k.tehais[s]].sort(), [...p.tehais[s]].sort())) return { kyoku: i, ok: false, reason: `席 ${s} の配牌が違う` };
    if (k.doraMarker !== p.dora[0]) return { kyoku: i, ok: false, reason: 'ドラ表示が違う' };
    let draw = 0;
    let kanDraw = 0;
    let nDora = 1;
    let afterKan = false;
    for (const e of k.events) {
      if (e.type === 'tsumo') {
        const want = afterKan ? p.rinshan[kanDraw++] : p.tsumo[draw++];
        if (e.pai !== want) return { kyoku: i, ok: false, reason: `${afterKan ? '嶺上' : 'ツモ'} ${afterKan ? kanDraw : draw} 枚目が違う` };
        afterKan = false;
      } else if (e.type === 'ankan' || e.type === 'kakan' || e.type === 'daiminkan') afterKan = true;
      else if (e.type === 'dora' && e.dora_marker !== p.dora[nDora++]) return { kyoku: i, ok: false, reason: '槓ドラ表示が違う' };
    }
    return { kyoku: i, ok: true };
  });
}
