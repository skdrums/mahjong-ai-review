// ============================================================================
// 天鳳の牌譜(mjlog の XML。https://tenhou.net/0/log/?<牌譜ID>)→ 共通形式。
// AI の評価は入らない(models・decisions は空)。あとから Epsilon や miai の結果を入れる。
// 手順の並びは NAGA のレポートと同じになるようにしている(同じ半荘を後から NAGA で取り込んでも判断の位置がずれない)。
//   - 牌は 0..135 の番号。種類 = 番号 / 4、赤は 16(5m)・52(5p)・88(5s)
//   - T/U/V/W + 番号 = 席 0..3 のツモ、D/E/F/G + 番号 = 打牌、N = 鳴き(m が面子のビット列)
// ============================================================================
import { TILE_ORDER } from './tiles';
import type { Game, Kyoku, KyokuEnd, MjaiEvent, Tile } from './types';

// 牌譜 ID: 日時(10 桁)gm-卓の種類(4 桁)-ロビー番号-乱数(8 桁)。ロビー番号はふつう 4 桁(0000 など)だが、個室は 5 桁になる(例: 12531)
const ID_RE = /\d{10}gm-[0-9a-f]{4}-[0-9a-f]{4,8}-[0-9a-f]{8}/;

/** 天鳳の牌譜リンク(または牌譜 ID そのもの)から牌譜 ID を取り出す。違えば null */
export function tenhouLogIdFromInput(input: string): string | null {
  const s = input.trim();
  const m = s.match(ID_RE);
  if (!m) return null;
  return /tenhou\.net/.test(s) || s === m[0] ? m[0] : null;
}

export function tenhouLogUrl(id: string): string {
  return `https://tenhou.net/0/log/?${id}`;
}

export function tenhouViewerUrl(id: string, seat?: number): string {
  return `https://tenhou.net/0/?log=${id}${seat != null ? `&tw=${seat}` : ''}`;
}

function tile(n: number, aka: boolean): Tile {
  if (aka) {
    if (n === 16) return '5mr';
    if (n === 52) return '5pr';
    if (n === 88) return '5sr';
  }
  const t = TILE_ORDER[n >> 2];
  if (!t) throw new Error(`牌の番号が範囲外です: ${n}`);
  return t;
}

interface Meld {
  type: 'chi' | 'pon' | 'daiminkan' | 'ankan' | 'kakan';
  /** 鳴いた相手(自分から見て 1=下家 2=対面 3=上家。暗槓は 0) */
  from: number;
  /** 鳴いた牌(加槓は加えた牌) */
  called?: number;
  /** 自分の手から出した牌(加槓は元のポンの 3 枚) */
  consumed: number[];
}

/** 面子のビット列を読む */
export function decodeMeld(m: number): Meld {
  const from = m & 3;
  if (m & 0x4) {
    let t = (m & 0xfc00) >> 10;
    const r = t % 3;
    t = Math.floor(t / 3);
    t = (Math.floor(t / 7) * 9 + (t % 7)) * 4;
    const h = [t + ((m & 0x18) >> 3), t + 4 + ((m & 0x60) >> 5), t + 8 + ((m & 0x180) >> 7)];
    return { type: 'chi', from, called: h[r], consumed: h.filter((_, i) => i !== r) };
  }
  if (m & 0x18) {
    const unused = (m & 0x60) >> 5;
    let t = (m & 0xfe00) >> 9;
    const r = t % 3;
    t = Math.floor(t / 3) * 4;
    const three = [t, t + 1, t + 2, t + 3].filter((_, i) => i !== unused);
    if (m & 0x10) return { type: 'kakan', from, called: t + unused, consumed: three };
    return { type: 'pon', from, called: three[r], consumed: three.filter((_, i) => i !== r) };
  }
  const hai = (m & 0xff00) >> 8;
  const t = hai & ~3;
  const four = [t, t + 1, t + 2, t + 3];
  if (!from) return { type: 'ankan', from, consumed: four };
  return { type: 'daiminkan', from, called: hai, consumed: four.filter((x) => x !== hai) };
}

function attrs(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of text.matchAll(/([A-Za-z0-9]+)="([^"]*)"/g)) out[m[1]] = m[2];
  return out;
}
const nums = (s: string | undefined) => (s ? s.split(',').map(Number) : []);

function dateFromId(id: string): string {
  const m = id.match(/^(\d{4})(\d{2})(\d{2})(\d{2})gm/);
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}` : '';
}

/** 牌譜 1 件を共通形式にする */
export function gameFromTenhouLog(xml: string, id: string, now = new Date()): Game {
  if (!/<mjloggm/.test(xml)) throw new Error('天鳳の牌譜ではありません(牌譜 ID を確かめてください)');
  let aka = true;
  let hanchan: boolean | undefined;
  let names: string[] = [];
  const kyokus: Kyoku[] = [];
  let k: Kyoku | null = null;
  let lastDraw = [-1, -1, -1, -1];
  let finalScores: number[] | null = null;
  let points = [0, 0, 0, 0];

  for (const tag of xml.matchAll(/<([A-Za-z]+\d*)\b([^>]*?)\/?>/g)) {
    const name = tag[1];
    const a = attrs(tag[2]);
    if (name === 'GO') {
      const type = Number(a.type);
      if (type & 0x10) throw new Error('4人打ち以外の牌譜には対応していません');
      aka = !(type & 0x2);
      hanchan = !!(type & 0x8);
      continue;
    }
    if (name === 'UN') {
      // 対局の途中の再接続でも UN が出る(その時は名前が 1 人ぶんだけ)。最初の 4 人ぶんを使う
      if (!names.length && a.n0 != null && a.n3 != null) names = [a.n0, a.n1, a.n2, a.n3].map((n) => decodeURIComponent(n || ''));
      continue;
    }
    if (name === 'INIT') {
      const seed = nums(a.seed);
      k = {
        bakaze: (['E', 'S', 'W', 'N'] as const)[seed[0] >> 2] ?? 'N',
        kyoku: (seed[0] % 4) + 1,
        honba: seed[1],
        kyotaku: seed[2],
        oya: Number(a.oya),
        doraMarker: tile(seed[5], aka),
        tehais: [a.hai0, a.hai1, a.hai2, a.hai3].map((h) => nums(h).map((n) => tile(n, aka))),
        scores: nums(a.ten).map((x) => x * 100),
        events: [],
        ends: [],
      };
      kyokus.push(k);
      lastDraw = [-1, -1, -1, -1];
      continue;
    }
    if (!k) continue;
    const ev: MjaiEvent[] = k.events;
    const draw = name.match(/^([T-W])(\d+)$/);
    if (draw) {
      const actor = draw[1].charCodeAt(0) - 84;
      lastDraw[actor] = Number(draw[2]);
      ev.push({ type: 'tsumo', actor, pai: tile(lastDraw[actor], aka) });
      continue;
    }
    const discard = name.match(/^([D-G])(\d+)$/);
    if (discard) {
      const actor = discard[1].charCodeAt(0) - 68;
      const n = Number(discard[2]);
      ev.push({ type: 'dahai', actor, pai: tile(n, aka), tsumogiri: n === lastDraw[actor] });
      lastDraw[actor] = -1;
      continue;
    }
    if (name === 'N') {
      const actor = Number(a.who);
      const m = decodeMeld(Number(a.m));
      const consumed = m.consumed.map((n) => tile(n, aka));
      const target = (actor + m.from) % 4;
      if (m.type === 'ankan') ev.push({ type: 'ankan', actor, consumed });
      else if (m.type === 'kakan') ev.push({ type: 'kakan', actor, pai: tile(m.called!, aka), consumed });
      else ev.push({ type: m.type, actor, target, pai: tile(m.called!, aka), consumed });
      lastDraw[actor] = -1;
      continue;
    }
    if (name === 'REACH') {
      ev.push({ type: a.step === '1' ? 'reach' : 'reach_accepted', actor: Number(a.who) });
      continue;
    }
    if (name === 'DORA') {
      ev.push({ type: 'dora', dora_marker: tile(Number(a.hai), aka) });
      continue;
    }
    if (name === 'AGARI' || name === 'RYUUKYOKU') {
      const sc = nums(a.sc);
      const before = [0, 1, 2, 3].map((i) => sc[i * 2] * 100);
      const deltas = [0, 1, 2, 3].map((i) => sc[i * 2 + 1] * 100);
      const end: KyokuEnd = { type: name === 'AGARI' ? 'hora' : 'ryukyoku', deltas, scores: before.map((s, i) => s + deltas[i]) };
      if (name === 'AGARI') {
        end.actor = Number(a.who);
        end.target = Number(a.fromWho);
        end.pai = tile(Number(a.machi), aka);
        end.hu = nums(a.ten)[0];
        // yaku は「役の番号, 翻」の並び。役満(yakuman)の時は翻を出さない
        const yaku = nums(a.yaku);
        if (yaku.length) end.fan = yaku.reduce((sum, v, i) => (i % 2 ? sum + v : sum), 0);
        end.uradoraMarkers = nums(a.doraHaiUra).map((n) => tile(n, aka));
        if (yaku.length) end.yakus = yaku.reduce<[number, number][]>((list, v, i) => (i % 2 ? list : [...list, [v, yaku[i + 1]]]), []);
        end.horaTehais = nums(a.hai).map((n) => tile(n, aka));
      } else {
        end.tenpais = [0, 1, 2, 3].map((i) => a[`hai${i}`] != null);
      }
      k.ends.push(end);
      if (a.owari) {
        const o = a.owari.split(',').map(Number);
        finalScores = [0, 1, 2, 3].map((i) => o[i * 2] * 100);
        points = [0, 1, 2, 3].map((i) => o[i * 2 + 1]);
      }
    }
  }
  if (names.length !== 4 || !kyokus.length) throw new Error('牌譜を読めませんでした');
  const lastEnds = kyokus[kyokus.length - 1].ends;
  return {
    id,
    date: dateFromId(id),
    names,
    finalScores: finalScores || (lastEnds.length ? lastEnds[lastEnds.length - 1].scores : [0, 0, 0, 0]),
    points,
    kyokus,
    models: [],
    decisions: [],
    sources: { tenhou: id },
    hanchan,
    importedAt: now.toISOString(),
  };
}
