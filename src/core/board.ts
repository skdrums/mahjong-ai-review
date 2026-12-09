// mjai のイベント列から、ある手順までの盤面を作る。
import { sortTiles } from './tiles';
import type { Kyoku, MjaiEvent, Tile } from './types';

export interface Meld {
  type: 'chi' | 'pon' | 'daiminkan' | 'ankan' | 'kakan';
  /** 手牌から出した牌 */
  consumed: Tile[];
  /** 鳴いた牌(暗槓は無し) */
  called?: Tile;
  /** 誰から鳴いたか(席) */
  from?: number;
  /** 加槓で足した牌 */
  added?: Tile;
}

export interface RiverTile {
  pai: Tile;
  tsumogiri: boolean;
  riichi: boolean;
  /** 鳴かれて河から無くなった牌 */
  taken: boolean;
}

export interface Board {
  hands: Tile[][]; // 並べ替え済み。ツモ牌は含まない
  tsumo: (Tile | null)[];
  rivers: RiverTile[][];
  melds: Meld[][];
  doraMarkers: Tile[];
  scores: number[];
  reached: boolean[];
  kyotaku: number;
  left: number; // 山の残り
  last: MjaiEvent | null;
}

function removeOne(arr: Tile[], t: Tile): boolean {
  let i = arr.indexOf(t);
  if (i < 0) i = arr.indexOf('?');
  if (i < 0) return false;
  arr.splice(i, 1);
  return true;
}

/** events[0..upto] まで適用した盤面(upto = -1 で配牌) */
export function boardAt(k: Kyoku, upto: number): Board {
  const b: Board = {
    hands: k.tehais.map((h) => sortTiles(h)),
    tsumo: [null, null, null, null],
    rivers: [[], [], [], []],
    melds: [[], [], [], []],
    doraMarkers: [k.doraMarker],
    scores: [...k.scores],
    reached: [false, false, false, false],
    kyotaku: k.kyotaku,
    left: 70,
    last: null,
  };
  const pendingReach = [false, false, false, false];
  const mergeTsumo = (a: number) => {
    if (b.tsumo[a]) { b.hands[a] = sortTiles([...b.hands[a], b.tsumo[a] as Tile]); b.tsumo[a] = null; }
  };
  const n = Math.min(upto, k.events.length - 1);
  for (let i = 0; i <= n; i++) {
    const e = k.events[i];
    b.last = e;
    switch (e.type) {
      case 'tsumo':
        b.tsumo[e.actor] = e.pai;
        b.left--;
        break;
      case 'dahai': {
        const a = e.actor;
        if (e.tsumogiri && b.tsumo[a] === e.pai) b.tsumo[a] = null;
        else { mergeTsumo(a); removeOne(b.hands[a], e.pai); }
        b.rivers[a].push({ pai: e.pai, tsumogiri: e.tsumogiri, riichi: pendingReach[a], taken: false });
        pendingReach[a] = false;
        break;
      }
      case 'chi': case 'pon': case 'daiminkan': {
        const a = e.actor;
        for (const t of e.consumed) removeOne(b.hands[a], t);
        b.melds[a].push({ type: e.type, consumed: e.consumed, called: e.pai, from: e.target });
        const river = b.rivers[e.target];
        if (river.length) river[river.length - 1].taken = true;
        break;
      }
      case 'ankan': {
        const a = e.actor;
        mergeTsumo(a);
        for (const t of e.consumed) removeOne(b.hands[a], t);
        b.melds[a].push({ type: 'ankan', consumed: e.consumed });
        break;
      }
      case 'kakan': {
        const a = e.actor;
        mergeTsumo(a);
        removeOne(b.hands[a], e.pai);
        const kind = e.pai.slice(0, 2);
        const pon = b.melds[a].find((m) => m.type === 'pon' && (m.called || '').slice(0, 2) === kind);
        if (pon) { pon.type = 'kakan'; pon.added = e.pai; } else b.melds[a].push({ type: 'kakan', consumed: e.consumed, added: e.pai });
        break;
      }
      case 'reach':
        pendingReach[e.actor] = true;
        break;
      case 'reach_accepted':
        b.reached[e.actor] = true;
        b.scores[e.actor] -= 1000;
        b.kyotaku++;
        break;
      case 'dora':
        b.doraMarkers.push(e.dora_marker);
        break;
    }
  }
  return b;
}

/** 手順 i のあと、次に「止まる」手順(ツモ・鳴きの直後 = 誰かの手番)を探す。無ければ最後 */
export function nextStop(k: Kyoku, i: number, dir: 1 | -1): number {
  const last = k.events.length - 1;
  let j = i + dir;
  while (j > -1 && j < last) {
    const t = k.events[j].type;
    if (t === 'dahai' || t === 'tsumo' || t === 'chi' || t === 'pon' || t === 'daiminkan' || t === 'ankan' || t === 'kakan') return j;
    j += dir;
  }
  return Math.max(-1, Math.min(last, j));
}

/**
 * 一巡送り(PAIFUL の Shift+← →): 手順 i から見て、その席の次(前)の切り番 = ツモか鳴きの直後で、これから切る局面。
 * この局にもう無ければ局の端(最後 / 配牌)。すでに端にいれば null(呼ぶ側が隣の局へ進める)
 */
export function junTarget(k: Kyoku, i: number, dir: 1 | -1, seat: number): number | null {
  const last = k.events.length - 1;
  for (let j = i + dir; j >= 0 && j <= last; j += dir) {
    const e = k.events[j];
    if ((e.type === 'tsumo' || e.type === 'chi' || e.type === 'pon') && e.actor === seat) return j;
  }
  const edge = dir === 1 ? last : -1;
  return i === edge ? null : edge;
}
