// 点数計算・合法手の判定に使う @kobalab/majiang-core(MIT)との橋渡し。
// こちらの牌の表記は mjai(1m..9s, E S W N P F C, 赤は 5mr)。ライブラリは m1..s9, z1..z7, 赤は m0。
// 画面側(ブラウザ)からは読み込まない(サーバーとテストだけが使う)。
import { createRequire } from 'node:module';
import type { Tile } from '../types';

/* eslint-disable @typescript-eslint/no-explicit-any */
const require = createRequire(import.meta.url);
export const Majiang: any = require('@kobalab/majiang-core');

const JI = ['E', 'S', 'W', 'N', 'P', 'F', 'C'];

/** mjai の牌 → ライブラリの牌(2 文字) */
export function toMj(t: Tile): string {
  const z = JI.indexOf(t);
  if (z >= 0) return `z${z + 1}`;
  return t.length === 3 ? `${t[1]}0` : `${t[1]}${t[0]}`;
}

/** ライブラリの牌(先頭 2 文字だけを見る)→ mjai の牌 */
export function fromMj(p: string): Tile {
  const s = p[0];
  const n = Number(p[1]);
  if (s === 'z') return JI[n - 1];
  return n === 0 ? `5${s}r` : `${n}${s}`;
}

export interface MeldParts {
  kind: 'chi' | 'pon' | 'daiminkan' | 'ankan' | 'kakan';
  /** 鳴いた牌(暗槓は無し。加槓は足した牌) */
  pai?: Tile;
  /** 手から出した牌(加槓は元のポンの 3 枚) */
  consumed: Tile[];
  /** 鳴いた相手が自分から見てどこか(1=下家, 2=対面, 3=上家)。暗槓は 0 */
  from: number;
}

/** ライブラリの面子の文字列(例 m12-3, p550=, z1111+, s5550, m555=0)を分ける */
export function parseMeld(m: string): MeldParts {
  const s = m[0];
  const d = m.match(/[+=-]/)?.[0];
  const from = d ? '_+=-'.indexOf(d) : 0;
  const digits = m.slice(1).replace(/[+=-]/g, '').split('');
  const tile = (n: string) => fromMj(s + n);
  if (!d) return { kind: 'ankan', consumed: digits.map(tile), from: 0 };
  const at = m.indexOf(d) - 2; // 鳴いた牌の位置(数字の並びの中で)
  if (/\d{3}[+=-]\d$/.test(m)) {
    return { kind: 'kakan', pai: tile(digits[3]), consumed: digits.slice(0, 3).map(tile), from };
  }
  const called = digits[at];
  const rest = digits.filter((_, i) => i !== at).map(tile);
  const same = digits.map((n) => (n === '0' ? '5' : n));
  const kind = same.every((n) => n === same[0]) ? (digits.length === 4 ? 'daiminkan' : 'pon') : 'chi';
  return { kind, pai: tile(called), consumed: rest, from };
}

/** 天鳳の役番号(牌譜の yaku と同じ番号)。統計は 1=立直, 2=一発, 21=ダブル立直, 53=裏ドラ を見る */
const YAKU_ID: Record<string, number> = {
  '門前清自摸和': 0, '立直': 1, '一発': 2, '槍槓': 3, '嶺上開花': 4, '海底摸月': 5, '河底撈魚': 6, '平和': 7, '断幺九': 8, '一盃口': 9,
  '自風 東': 10, '自風 南': 11, '自風 西': 12, '自風 北': 13, '場風 東': 14, '場風 南': 15, '場風 西': 16, '場風 北': 17,
  '翻牌 白': 18, '翻牌 發': 19, '翻牌 中': 20, 'ダブル立直': 21, '七対子': 22, '混全帯幺九': 23, '一気通貫': 24, '三色同順': 25,
  '三色同刻': 26, '三槓子': 27, '対々和': 28, '三暗刻': 29, '小三元': 30, '混老頭': 31, '二盃口': 32, '純全帯幺九': 33, '混一色': 34,
  '清一色': 35, '天和': 37, '地和': 38, '大三元': 39, '四暗刻': 40, '四暗刻単騎': 41, '字一色': 42, '緑一色': 43, '清老頭': 44,
  '九蓮宝燈': 45, '純正九蓮宝燈': 46, '国士無双': 47, '国士無双十三面': 48, '大四喜': 49, '小四喜': 50, '四槓子': 51,
  'ドラ': 52, '裏ドラ': 53, '赤ドラ': 54,
};

export function yakuId(name: string): number {
  return YAKU_ID[name] ?? 99;
}

/** 天鳳に合わせたルール(喰いタン・後付けあり、赤 3 枚、ダブロンあり・三家和は流局、ダブル役満なし) */
export const RULE: any = Majiang.rule({ 'ダブル役満あり': false });
