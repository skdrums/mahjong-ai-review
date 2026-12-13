// ============================================================================
// 1 局の手順を再生して、局末(和了の点・流局の精算)を天鳳のルールで付け直す。
// Epsilon のレビュアーは天鳳のルールで牌譜を再生して、局末の点まで照合する。団体のルールで打った牌譜
// (PAIFUL。連風牌の符、聴牌の宣言、一発・裏ドラの有無などが違う)はそのままでは通らないので、
// 「誰が・誰から・どの牌で和了ったか」だけを牌譜から読み、点は天鳳のルールで数え直して渡す。
// 手順と、局の始まりの点・本場・供託はそのまま。判断の評価は局面ごとなので、局末の点が違っても変わらない。
// 数え方は対戦(round.ts)と同じ(Epsilon の検算と合うことを確かめてある)。
// ============================================================================
import { doraOf, kindOf, TILE_ORDER } from '../tiles';
import type { Kyoku, KyokuEnd, Tile } from '../types';
import { Majiang, RULE, fromMj, toMj, yakuId } from './mj';
import type { RoundOutcome } from './round';

/* eslint-disable @typescript-eslint/no-explicit-any */

const BAKAZE = ['E', 'S', 'W', 'N'];
const DIR = '_+=-';
/** 天鳳にある途中流局 */
const ABORTIVE = ['九種九牌', '四風連打', '四家立直', '四開槓', '三家和'];

export interface TenhouEnding {
  ends: KyokuEnd[];
  outcome: RoundOutcome;
}

/** 鳴きの面子を、ライブラリの文字列にする(例 m12-3, p550=, z1111+) */
export function meldString(pai: Tile, consumed: Tile[], dir: string): string {
  const called = toMj(pai);
  const own = consumed.map(toMj);
  const num = (p: string) => (p[1] === '0' ? 5 : Number(p[1]));
  const same = own.every((p) => num(p) === num(called));
  let m: string;
  if (same) m = called[0] + own.map((p) => p[1]).join('') + called[1] + dir;
  else {
    const all = [...own.map((p) => ({ p, called: false })), { p: called, called: true }].sort((a, b) => num(a.p) - num(b.p));
    m = called[0] + all.map((x) => x.p[1] + (x.called ? dir : '')).join('');
  }
  const valid = Majiang.Shoupai.valid_mianzi(m);
  if (!valid) throw new Error(`鳴きの形を読めません: ${pai} ${consumed.join(' ')}`);
  return valid;
}

/**
 * 局を再生して、天鳳のルールでの局末を返す。牌譜の局末(k.ends)からは、和了者・放銃者・裏ドラ表示牌・流局の種類だけを使う。
 * 天鳳のルールでは成り立たない局(和了れない形、局が終わらない所で終わっている、など)は理由を投げる。
 */
export function tenhouEnding(k: Kyoku): TenhouEnding {
  const sp: any[] = k.tehais.map((h) => new Majiang.Shoupai(h.map(toMj)));
  const menfeng = (seat: number) => (seat - k.oya + 4) % 4;
  const scores = [...k.scores];
  let kyotaku = k.kyotaku;
  const markers: Tile[] = [k.doraMarker];
  const river: { p: string; called: boolean }[][] = [[], [], [], []];
  const lizhi = [0, 0, 0, 0];
  const yifa = [false, false, false, false];
  const nGang = [0, 0, 0, 0];
  let nDraw = 0;
  let nKanDraw = 0;
  let diyizimo = true;
  let fengpai = true;
  let firstDiscard: string | null = null;
  let kanPending = false; // 槓の後、嶺上ツモを待っている
  let rinshan = false; // 今持っているツモ牌が嶺上牌
  let reaching = -1; // 立直を宣言して、まだ切っていない席
  /** ロンできる牌(最後の打牌か、加槓の牌)。暗槓・ツモの後は無し */
  let claimable: { actor: number; p: string; kakan: boolean } | null = null;
  let lastActor = -1;
  let lastType = '';

  for (const e of k.events) {
    lastType = e.type;
    if (e.type === 'tsumo') {
      sp[e.actor].zimo(toMj(e.pai));
      if (kanPending) {
        nKanDraw++;
        kanPending = false;
        rinshan = true;
        diyizimo = false;
        yifa.fill(false);
      } else {
        nDraw++;
        rinshan = false;
      }
      claimable = null;
      lastActor = e.actor;
    } else if (e.type === 'reach') {
      reaching = e.actor;
    } else if (e.type === 'dahai') {
      const s = e.actor;
      const riichi = reaching === s;
      reaching = -1;
      const p = toMj(e.pai);
      yifa[s] = false;
      sp[s].dapai(p + (e.tsumogiri ? '_' : '') + (riichi ? '*' : ''));
      river[s].push({ p: p.replace('0', '5'), called: false });
      if (diyizimo) {
        if (!/^z[1234]/.test(p)) fengpai = false;
        if (firstDiscard && firstDiscard !== p) fengpai = false;
        firstDiscard = p;
      } else fengpai = false;
      if (riichi) { lizhi[s] = diyizimo ? 2 : 1; yifa[s] = true; }
      if (diyizimo && menfeng(s) === 3) diyizimo = false;
      rinshan = false;
      claimable = { actor: s, p, kakan: false };
      lastActor = s;
    } else if (e.type === 'reach_accepted') {
      scores[e.actor] -= 1000;
      kyotaku++;
    } else if (e.type === 'chi' || e.type === 'pon' || e.type === 'daiminkan') {
      diyizimo = false;
      yifa.fill(false);
      const from = river[e.target];
      if (from.length) from[from.length - 1].called = true;
      sp[e.actor].fulou(meldString(e.pai, e.consumed, DIR[(4 + e.target - e.actor) % 4]));
      if (e.type === 'daiminkan') { kanPending = true; nGang[e.actor]++; }
      claimable = null;
      lastActor = e.actor;
    } else if (e.type === 'ankan') {
      const own = e.consumed.map(toMj);
      const m = Majiang.Shoupai.valid_mianzi(own[0][0] + own.map((p) => p[1]).join(''));
      if (!m) throw new Error(`暗槓の形を読めません: ${e.consumed.join(' ')}`);
      sp[e.actor].gang(m);
      kanPending = true;
      nGang[e.actor]++;
      claimable = null;
      lastActor = e.actor;
    } else if (e.type === 'kakan') {
      const p = toMj(e.pai);
      const kind = p.replace('0', '5');
      const pon: string | undefined = (sp[e.actor]._fulou as string[]).find((f) => /^[mpsz]\d{3}[+=-]$/.test(f) && f.replace(/0/g, '5').slice(0, 2) === kind);
      if (!pon) throw new Error(`加槓の元のポンがありません: ${e.pai}`);
      sp[e.actor].gang(pon + p[1]);
      kanPending = true;
      nGang[e.actor]++;
      claimable = { actor: e.actor, p, kakan: true };
      lastActor = e.actor;
    } else if (e.type === 'dora') {
      markers.push(e.dora_marker);
    }
  }

  const left = 70 - nDraw - nKanDraw;
  const zhuangfeng = BAKAZE.indexOf(k.bakaze);
  const ends: KyokuEnd[] = [];
  const horas = k.ends.filter((e) => e.type === 'hora' && e.actor != null);

  const pingju = (name: string, tenpais?: boolean[], deltas = [0, 0, 0, 0]): TenhouEnding => {
    for (let i = 0; i < 4; i++) scores[i] += deltas[i];
    const end: KyokuEnd = { type: 'ryukyoku', deltas, scores: [...scores], ryukyokuName: name };
    if (tenpais) end.tenpais = tenpais;
    const noGame = name !== '荒牌平局' && name !== '流し満貫';
    return { ends: [end], outcome: { renchan: tenpais ? tenpais[k.oya] : true, noGame, hora: false, scores: [...scores], kyotaku } };
  };

  if (horas.length) {
    const tsumo = horas[0].target == null || horas[0].target === horas[0].actor;
    const from = tsumo ? horas[0].actor! : horas[0].target!;
    if (!tsumo && (!claimable || claimable.actor !== from)) throw new Error('ロンされた牌が、最後の打牌(か加槓の牌)ではありません');
    if (tsumo && (lastType !== 'tsumo' && lastType !== 'dora' || lastActor !== from)) throw new Error('ツモ和了の前にツモがありません');
    // ロンは放銃者に近い順。本場と供託は 1 人目だけが受け取る
    const winners = tsumo ? [from] : [...new Set(horas.map((e) => e.actor!))].sort((a, b) => ((a - from + 4) % 4) - ((b - from + 4) % 4));
    if (winners.length === 3) return pingju('三家和');
    const riichiWin = winners.some((w) => lizhi[w] > 0);
    const ura = riichiWin ? uraMarkers(k, horas, markers, winners.filter((w) => lizhi[w] > 0).map((w) => sp[w])) : [];
    let honba = k.honba;
    for (const w of winners) {
      const hand = sp[w].clone();
      const rongpai = tsumo ? null : claimable!.p.slice(0, 2) + DIR[(4 + from - w) % 4];
      const qianggang = !tsumo && claimable!.kakan;
      const lingshang = tsumo && rinshan;
      const h = Majiang.Util.hule(hand, rongpai, {
        rule: RULE,
        zhuangfeng,
        menfeng: menfeng(w),
        hupai: {
          lizhi: lizhi[w],
          yifa: yifa[w],
          qianggang,
          lingshang,
          haidi: left > 0 || lingshang ? 0 : tsumo ? 1 : 2,
          tianhu: !(diyizimo && tsumo) ? 0 : menfeng(w) === 0 ? 1 : 2,
        },
        baopai: markers.map(toMj),
        fubaopai: lizhi[w] ? ura.map(toMj) : null,
        jicun: { changbang: honba, lizhibang: kyotaku },
      });
      if (!h || !h.defen) throw new Error('天鳳のルールでは和了れない形です(役がありません)');
      const deltas = [0, 0, 0, 0];
      for (let l = 0; l < 4; l++) deltas[(k.oya + l) % 4] = h.fenpei[l];
      for (let i = 0; i < 4; i++) scores[i] += deltas[i];
      const end: KyokuEnd = {
        type: 'hora', actor: w, target: from, pai: tsumo ? fromMj(hand._zimo) : fromMj(rongpai!), deltas, scores: [...scores],
        fan: h.damanguan ? 13 * h.damanguan : h.fanshu, hu: h.fu ?? 0,
        yakus: (h.hupai as any[]).map((y) => [yakuId(y.name), y.fanshu === '*' || y.fanshu === '**' ? 13 : Number(y.fanshu)] as [number, number]),
        yakuNames: (h.hupai as any[]).map((y) => String(y.name)),
      };
      if (lizhi[w]) end.uradoraMarkers = ura;
      ends.push(end);
      honba = 0;
      kyotaku = 0;
    }
    return { ends, outcome: { renchan: winners.includes(k.oya), noGame: false, hora: true, scores: [...scores], kyotaku } };
  }

  // 流局。山を引き切って最後の打牌で終わっていれば荒牌平局(聴牌と流し満貫はこちらで数える)
  if (left === 0 && claimable && !claimable.kakan) {
    const tenpais = sp.map((s) => !s._zimo && Majiang.Util.xiangting(s) === 0 && Majiang.Util.tingpai(s).length > 0);
    const deltas = [0, 0, 0, 0];
    let nagashi = false;
    for (let s = 0; s < 4; s++) {
      if (!river[s].every((r) => !r.called && /^(z|[mps][19])/.test(r.p))) continue;
      nagashi = true;
      const oya = s === k.oya;
      for (let i = 0; i < 4; i++) deltas[i] += i === s ? (oya ? 12000 : 8000) : oya || i === k.oya ? -4000 : -2000;
    }
    const n = tenpais.filter((t) => t).length;
    if (!nagashi && n > 0 && n < 4) for (let s = 0; s < 4; s++) deltas[s] = tenpais[s] ? 3000 / n : -3000 / (4 - n);
    return pingju(nagashi ? '流し満貫' : '荒牌平局', tenpais, deltas);
  }

  // 途中流局。牌譜に種類が書いてあればそれを、無ければ局面から決める
  const named = k.ends.find((e) => e.type === 'ryukyoku')?.ryukyokuName;
  if (named && ABORTIVE.includes(named)) return pingju(named);
  if (lastType === 'tsumo' && diyizimo) return pingju('九種九牌');
  if (lizhi.every((x) => x > 0)) return pingju('四家立直');
  if (nGang.reduce((a, b) => a + b, 0) === 4 && Math.max(...nGang) < 4) return pingju('四開槓');
  if (fengpai && river.every((r) => r.length === 1)) return pingju('四風連打');
  throw new Error('天鳳のルールでは局が終わらない所で終わっています(山が残っている流局)');
}

/**
 * 立直した人の和了の裏ドラ表示牌。牌譜にあればそれを使う。
 * 無い時(裏ドラなしのルールなど)は、裏ドラが乗らない牌を表示牌として置く。書かずに渡すと、Epsilon が残りの牌から
 * 勝手に置いて裏ドラが乗ることがあり、こちらで数えた点と合わなくなる。
 */
function uraMarkers(k: Kyoku, horas: KyokuEnd[], markers: Tile[], hands: any[]): Tile[] {
  const recorded = horas.find((e) => e.uradoraMarkers?.length)?.uradoraMarkers;
  if (recorded && recorded.length >= markers.length) return recorded.slice(0, markers.length);
  // 見えている牌の枚数(配牌・ツモ・表示牌)。4 枚見えている種類は表示牌に置けない
  const seen = new Map<string, number>();
  const see = (t: Tile) => seen.set(kindOf(t), (seen.get(kindOf(t)) || 0) + 1);
  for (const h of k.tehais) h.forEach(see);
  for (const e of k.events) if (e.type === 'tsumo') see(e.pai);
  markers.forEach(see);
  // 立直した和了者が持っている種類(手牌と暗槓)
  const held = new Set<string>();
  for (const hand of hands) {
    for (const s of ['m', 'p', 's', 'z']) {
      const b = hand._bingpai[s];
      for (let n = 1; n < b.length; n++) if (b[n] > 0) held.add(kindOf(fromMj(`${s}${n}`)));
    }
    for (const m of hand._fulou as string[]) for (const d of m.match(/\d/g) || []) held.add(kindOf(fromMj(m[0] + d)));
  }
  const out: Tile[] = [];
  for (const t of TILE_ORDER) {
    if (out.length >= markers.length) break;
    if ((seen.get(t) || 0) >= 4 || held.has(doraOf(t))) continue;
    out.push(t);
    see(t);
  }
  if (out.length < markers.length) throw new Error('裏ドラ表示牌を置けません');
  return out;
}
