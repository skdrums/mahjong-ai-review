// 向聴数(一般形・七対子・国士無双の最小)と、待ちの好形の判定。
// c は純手牌 34 種の枚数、melds は副露(暗槓を含む)の数。
const YAOCHU = [0, 8, 9, 17, 18, 26, 27, 28, 29, 30, 31, 32, 33];

function shantenNormal(c: number[], melds: number): number {
  let best = 8;
  const need = 4 - melds; // 手の中で作る面子の数
  const cut = (start: number, mentsu: number, taatsu: number, pair: number) => {
    let i = start;
    while (i < 34 && !c[i]) i++;
    if (i >= 34) {
      const t = mentsu + taatsu > need ? need - mentsu : taatsu;
      best = Math.min(best, 8 - 2 * (mentsu + melds) - t - pair);
      return;
    }
    if (mentsu < need) {
      if (c[i] >= 3) { c[i] -= 3; cut(i, mentsu + 1, taatsu, pair); c[i] += 3; }
      if (i < 27 && i % 9 <= 6 && c[i + 1] && c[i + 2]) {
        c[i]--; c[i + 1]--; c[i + 2]--; cut(i, mentsu + 1, taatsu, pair); c[i]++; c[i + 1]++; c[i + 2]++;
      }
    }
    if (!pair && c[i] >= 2) { c[i] -= 2; cut(i, mentsu, taatsu, 1); c[i] += 2; }
    if (mentsu + taatsu < need) {
      if (c[i] >= 2) { c[i] -= 2; cut(i, mentsu, taatsu + 1, pair); c[i] += 2; }
      if (i < 27 && i % 9 <= 7 && c[i + 1]) { c[i]--; c[i + 1]--; cut(i, mentsu, taatsu + 1, pair); c[i]++; c[i + 1]++; }
      if (i < 27 && i % 9 <= 6 && c[i + 2]) { c[i]--; c[i + 2]--; cut(i, mentsu, taatsu + 1, pair); c[i]++; c[i + 2]++; }
    }
    const keep = c[i]; c[i] = 0; cut(i + 1, mentsu, taatsu, pair); c[i] = keep;
  };
  cut(0, 0, 0, 0);
  return best;
}

export function shantenOf(c: number[], melds: number): number {
  let best = shantenNormal(c, melds);
  if (melds === 0) {
    let pairs = 0, kinds = 0;
    for (let i = 0; i < 34; i++) { if (c[i] >= 2) pairs++; if (c[i] >= 1) kinds++; }
    best = Math.min(best, 6 - pairs + Math.max(0, 7 - kinds));
    let yk = 0, yp = 0;
    for (const y of YAOCHU) { if (c[y] >= 1) yk++; if (c[y] >= 2) yp = 1; }
    best = Math.min(best, 13 - yk - yp);
  }
  return best;
}

/**
 * 聴牌の待ちが好形か。好形 = 待ちが 2 種類以上、かつ自分の手牌・副露で使っていない待ち牌が 5 枚以上
 * (両面・三面張・ノベタンなど)。場に見えている枚数は引かない
 */
export function isGoodWait(c: number[], melds: number, used: number[]): boolean {
  let kinds = 0, left = 0;
  for (let w = 0; w < 34; w++) {
    if (c[w] >= 4) continue;
    c[w]++;
    const agari = shantenOf(c, melds) === -1;
    c[w]--;
    if (agari) { kinds++; left += 4 - c[w] - (used[w] || 0); }
  }
  return kinds >= 2 && left >= 5;
}
