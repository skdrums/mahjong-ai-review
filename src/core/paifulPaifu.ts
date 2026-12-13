// ============================================================================
// PAIFUL の牌譜(電脳麻将の牌譜形式の JSON)→ 共通形式。
// AI の評価は入らない(models・decisions は空)。あとから Epsilon の結果を入れる。
//   - 席は起家を 0 にそろえる(天鳳と同じ。Epsilon は「親 = 局の番号 % 4 の席」として読む)。
//     牌譜の l は「その局の親から数えた席」なので、席 = (局の番号 + l) % 4。player・defen・point は選手の番号順で、
//     qijia が起家の選手の番号
//   - 手順の並びは対戦(play/round.ts)と同じ: 立直は reach → dahai → reach_accepted、
//     槓ドラは暗槓なら嶺上ツモの直後、明槓(大明槓・加槓)なら次の打牌か次の槓の直後。牌譜の kaigang の位置は使わない
//   - 局末の点・役は牌譜に書かれた実際のもの(団体のルール)をそのまま持つ。Epsilon に渡す時だけ天鳳のルールで
//     付け直す(play/tenhouEnd.ts)
// サーバーとテストだけが使う(@kobalab/majiang-core の橋渡しを読むので、画面からは読み込まない)。
// ============================================================================
import { paifulGameId, paifulSource, type PaifulRef } from './paiful';
import { fromMj, parseMeld, yakuId } from './play/mj';
import type { Game, Kyoku, KyokuEnd, MjaiEvent, Tile } from './types';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Raw = any;

const BAKAZE: Kyoku['bakaze'][] = ['E', 'S', 'W', 'N'];

/** 手牌の文字列(例 m123p0s55z11,z555=)の、副露を除いた部分の牌 */
function tilesOf(shoupai: string): Tile[] {
  const out: Tile[] = [];
  let suit = '';
  for (const c of String(shoupai || '').split(',')[0]) {
    if ('mpsz'.includes(c)) suit = c;
    else if (/\d/.test(c) && suit) out.push(fromMj(suit + c));
  }
  return out;
}

function dateOf(fileName: string | undefined): string {
  const m = (fileName || '').match(/^(\d{4})(\d{2})(\d{2})(\d{2})\d{2}/);
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}` : '';
}

/** 1 局ぶん。seatOf は l → 席 */
function kyokuFrom(log: Raw[], at: number): Kyoku {
  const q = log[0]?.qipai;
  if (!q) throw new Error(`${at + 1} 局目に配牌がありません`);
  const seatOf = (l: number) => (q.jushu + l) % 4;
  const bySeat = <T>(byL: T[]): T[] => {
    const out: T[] = new Array(4);
    for (let l = 0; l < 4; l++) out[seatOf(l)] = byL[l];
    return out;
  };
  const oya = seatOf(0);
  const k: Kyoku = {
    bakaze: BAKAZE[q.zhuangfeng] ?? 'N',
    kyoku: q.jushu + 1,
    honba: q.changbang,
    kyotaku: q.lizhibang,
    oya,
    doraMarker: fromMj(q.baopai),
    tehais: bySeat((q.shoupai as string[]).map(tilesOf)),
    scores: bySeat(q.defen as number[]),
    events: [],
    ends: [],
  };
  if (k.tehais.some((h) => h.length !== 13)) throw new Error(`${at + 1} 局目の配牌が 13 枚ではありません`);

  const ev: MjaiEvent[] = k.events;
  const scores = [...k.scores];
  // 槓ドラ: 牌譜に書かれた順に、こちらの決まった位置でめくる
  const doras: Tile[] = log.filter((e) => e.kaigang).map((e) => fromMj(e.kaigang.baopai));
  let openKan = false; // 明槓のドラをまだめくっていない
  const flip = () => { const d = doras.shift(); if (d) ev.push({ type: 'dora', dora_marker: d }); };
  let afterAnkan = false;
  let lastDiscard: { actor: number; pai: Tile } | null = null;
  let lastDraw: Tile | null = null;
  let lastKakan: { actor: number; pai: Tile } | null = null;

  for (let i = 1; i < log.length; i++) {
    const e = log[i];
    if (e.zimo || e.gangzimo) {
      const z = e.zimo || e.gangzimo;
      const actor = seatOf(z.l);
      lastDraw = fromMj(z.p);
      lastKakan = null;
      ev.push({ type: 'tsumo', actor, pai: lastDraw });
      if (afterAnkan) { flip(); afterAnkan = false; }
    } else if (e.dapai) {
      const actor = seatOf(e.dapai.l);
      const p: string = e.dapai.p;
      const riichi = p.includes('*');
      const pai = fromMj(p);
      if (riichi) ev.push({ type: 'reach', actor });
      ev.push({ type: 'dahai', actor, pai, tsumogiri: p.includes('_') });
      lastDiscard = { actor, pai };
      if (openKan) { flip(); openKan = false; }
      if (riichi) {
        // 宣言牌でロンされた立直は成立しない(供託を出さない)
        const next = log[i + 1];
        const ronned = next?.hule && next.hule.baojia != null && seatOf(next.hule.baojia) === actor;
        if (!ronned) { ev.push({ type: 'reach_accepted', actor }); scores[actor] -= 1000; }
      }
    } else if (e.fulou) {
      const actor = seatOf(e.fulou.l);
      const parts = parseMeld(e.fulou.m);
      if (parts.kind === 'ankan' || parts.kind === 'kakan' || !parts.pai) throw new Error(`${at + 1} 局目の副露を読めません: ${e.fulou.m}`);
      ev.push({ type: parts.kind, actor, target: (actor + parts.from) % 4, pai: parts.pai, consumed: parts.consumed });
      if (parts.kind === 'daiminkan') openKan = true;
    } else if (e.gang) {
      const actor = seatOf(e.gang.l);
      const parts = parseMeld(e.gang.m);
      if (parts.kind === 'ankan') ev.push({ type: 'ankan', actor, consumed: parts.consumed });
      else if (parts.kind === 'kakan' && parts.pai) {
        ev.push({ type: 'kakan', actor, pai: parts.pai, consumed: parts.consumed });
        lastKakan = { actor, pai: parts.pai };
      } else throw new Error(`${at + 1} 局目の槓を読めません: ${e.gang.m}`);
      if (openKan) flip();
      openKan = parts.kind === 'kakan';
      afterAnkan = parts.kind === 'ankan';
    } else if (e.hule) {
      const h = e.hule;
      const actor = seatOf(h.l);
      const tsumo = h.baojia == null;
      const target = tsumo ? actor : seatOf(h.baojia);
      const deltas = bySeat(h.fenpei as number[]);
      for (let s = 0; s < 4; s++) scores[s] += deltas[s];
      const hupai: Raw[] = Array.isArray(h.hupai) ? h.hupai : [];
      const yakuman = Number(h.damanguan) || 0;
      const fanOf = (y: Raw) => (typeof y.fanshu === 'number' ? y.fanshu : 13 * String(y.fanshu).length);
      const pai = tsumo ? lastDraw : lastKakan && lastKakan.actor === target ? lastKakan.pai : lastDiscard?.pai;
      const end: KyokuEnd = {
        type: 'hora', actor, target, deltas, scores: [...scores],
        fan: yakuman ? 13 * yakuman : Number(h.fanshu) || 0,
        hu: Number(h.fu) || 0,
        yakus: hupai.map((y) => [yakuId(String(y.name)), fanOf(y)] as [number, number]),
        yakuNames: hupai.map((y) => String(y.name)),
        horaTehais: tilesOf(h.shoupai),
      };
      if (pai) end.pai = pai;
      if (Array.isArray(h.fubaopai) && h.fubaopai.length) end.uradoraMarkers = h.fubaopai.map((p: string) => fromMj(p));
      k.ends.push(end);
    } else if (e.pingju) {
      const deltas = bySeat((e.pingju.fenpei as number[]) || [0, 0, 0, 0]);
      for (let s = 0; s < 4; s++) scores[s] += deltas[s];
      const end: KyokuEnd = { type: 'ryukyoku', deltas, scores: [...scores], ryukyokuName: String(e.pingju.name || '荒牌平局') };
      // 手牌を開けた席が聴牌(流し満貫などでは開けないので、荒牌平局の時だけ)
      if (end.ryukyokuName === '荒牌平局' && Array.isArray(e.pingju.shoupai)) end.tenpais = bySeat((e.pingju.shoupai as string[]).map((s) => !!s));
      k.ends.push(end);
    }
    // kaigang は上でまとめて読んだ。それ以外の知らない項目は読み飛ばす
  }
  if (!k.ends.length) throw new Error(`${at + 1} 局目が終わっていません(和了も流局もありません)`);
  return k;
}

/** PAIFUL の牌譜 1 件を共通形式にする。ref はリンクから取り込んだ時の試合 ID とファイル名(ファイルから取り込んだ時は無し) */
export function gameFromPaifulPaifu(doc: Raw, ref?: Partial<PaifulRef>, now = new Date()): Game {
  if (!doc || !Array.isArray(doc.log) || !Array.isArray(doc.player) || !doc.log.length) throw new Error('PAIFUL の牌譜ではありません');
  if (doc.player.length !== 4 || doc.rule?.isSanma) throw new Error('4人打ち以外の牌譜には対応していません');
  const gameId = String(ref?.gameId || doc.id || '');
  if (!gameId) throw new Error('牌譜に試合の ID がありません');
  const qijia = Number(doc.qijia) || 0;
  const fromId = <T>(byId: T[]): T[] => [0, 1, 2, 3].map((seat) => byId[(qijia + seat) % 4]);
  const kyokus = (doc.log as Raw[][]).map(kyokuFrom);
  const lastEnds = kyokus[kyokus.length - 1].ends;
  const lastScores = lastEnds[lastEnds.length - 1].scores;
  // 外側の defen・point は、起家が 0 番でない牌譜(外部のツールで編集したもの)だと、選手の番号順のものと起家順のものがある。
  // 最後の局の結果に近い方の並びとして読む(終局時の供託の分だけ違うことがある)
  const defen: number[] | null = Array.isArray(doc.defen) && doc.defen.length === 4 ? (doc.defen as unknown[]).map(Number) : null;
  const far = (scores: number[]) => scores.reduce((sum, v, i) => sum + Math.abs(v - lastScores[i]), 0);
  const outer = <T>(list: T[]): T[] => (defen && far(fromId(defen)) > far(defen) ? list : fromId(list));
  const title = String(doc.title || '').trim();
  return {
    id: paifulGameId(gameId),
    date: dateOf(ref?.fileName) || now.toISOString().slice(0, 13).replace('T', ' '),
    names: fromId((doc.player as unknown[]).map((n) => String(n))),
    finalScores: defen ? outer(defen) : lastScores,
    points: Array.isArray(doc.point) && doc.point.length === 4 ? outer((doc.point as unknown[]).map((p) => Number(p) || 0)) : [0, 0, 0, 0],
    kyokus,
    models: [],
    decisions: [],
    sources: { paiful: ref?.fileName ? paifulSource({ gameId, fileName: ref.fileName }) : gameId },
    hanchan: true,
    ...(title ? { title } : {}),
    importedAt: now.toISOString(),
  };
}
