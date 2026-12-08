import type { Tile } from './types';

export const TILE_ORDER = [
  '1m', '2m', '3m', '4m', '5m', '6m', '7m', '8m', '9m',
  '1p', '2p', '3p', '4p', '5p', '6p', '7p', '8p', '9p',
  '1s', '2s', '3s', '4s', '5s', '6s', '7s', '8s', '9s',
  'E', 'S', 'W', 'N', 'P', 'F', 'C',
];
export const HAI37 = [...TILE_ORDER, '5mr', '5pr', '5sr'];

/** 牌 → 0..33(赤は同じ種類)。伏せ牌・不明は 34 */
export function idx34(t: Tile | null | undefined): number {
  if (!t || t === '?') return 34;
  const i = TILE_ORDER.indexOf(String(t).slice(0, 2));
  return i < 0 ? 34 : i;
}

/** 赤を通常の5にまとめた種類名(例 5mr → 5m) */
export function kindOf(t: Tile): string {
  const i = idx34(t);
  return i < 34 ? TILE_ORDER[i] : '?';
}

export function isRed(t: Tile): boolean {
  return t.length === 3 && t[2] === 'r';
}

/** 並べ替え用の値(萬→筒→索→字、赤5は通常の5の直前) */
export function sortKey(t: Tile): number {
  return idx34(t) * 2 + (isRed(t) ? 0 : 1);
}

export function sortTiles(ts: Tile[]): Tile[] {
  return [...ts].sort((a, b) => sortKey(a) - sortKey(b));
}

/** ドラ表示牌 → ドラ(種類名) */
export function doraOf(marker: Tile): string {
  const i = idx34(marker);
  if (i >= 34) return '?';
  if (i < 27) return TILE_ORDER[Math.floor(i / 9) * 9 + ((i % 9) + 1) % 9];
  if (i < 31) return TILE_ORDER[27 + ((i - 27 + 1) % 4)];
  return TILE_ORDER[31 + ((i - 31 + 1) % 3)];
}

const JI_LABEL: Record<string, string> = { E: '東', S: '南', W: '西', N: '北', P: '白', F: '發', C: '中' };
const SUIT_LABEL: Record<string, string> = { m: '萬', p: '筒', s: '索' };

/** 文章用の牌名(例 5mr → 赤5萬) */
export function tileLabel(t: Tile): string {
  if (JI_LABEL[t]) return JI_LABEL[t];
  const k = kindOf(t);
  if (k === '?') return '?';
  return `${isRed(t) ? '赤' : ''}${k[0]}${SUIT_LABEL[k[1]]}`;
}

export const BAKAZE_LABEL: Record<string, string> = { E: '東', S: '南', W: '西', N: '北' };
