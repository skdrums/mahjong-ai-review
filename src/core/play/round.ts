// ============================================================================
// 対戦用: 1 局の進行。手順は mjai のイベント列(Kyoku)にそのまま積む。
// 流れは @kobalab/majiang-core の Game と同じ順(合法手・フリテン・途中流局の判定も同じ関数を使う)。
//   requests() … 今だれが何を選べるか
//   act(choices) … 選んだ手を当てて、次に誰かが選ぶ所(か局の終わり)まで進める。
//                  何も渡さなければ、手番の人はツモ切り、他家は見送り
// ============================================================================
import type { Kyoku, KyokuEnd, MjaiEvent, Tile } from '../types';
import { Majiang, RULE, fromMj, parseMeld, toMj, yakuId } from './mj';

/* eslint-disable @typescript-eslint/no-explicit-any */

export type Action =
  | { type: 'dahai' | 'reach'; pai: Tile; tsumogiri: boolean; mj: string }
  | { type: 'ankan'; consumed: Tile[]; mj: string }
  | { type: 'kakan'; pai: Tile; consumed: Tile[]; mj: string }
  | { type: 'chi' | 'pon' | 'daiminkan'; pai: Tile; consumed: Tile[]; mj: string }
  | { type: 'hora' | 'ryukyoku' | 'pass' };

export interface Request {
  seat: number;
  /** 'turn' = 自分の手番(ツモ・鳴きの後)、'react' = 他家の打牌・加槓に対して */
  kind: 'turn' | 'react';
  actions: Action[];
}

export interface RoundInit {
  bakaze: Kyoku['bakaze'];
  kyoku: number; // 1..4
  honba: number;
  kyotaku: number;
  oya: number;
  scores: number[];
  /** 136 枚。[0,52) 配牌(席 s は s*13 から 13 枚)、[52,122) ツモ、[122,126) 嶺上、[126,131) ドラ表示、[131,136) 裏ドラ表示 */
  wall: Tile[];
}

export interface RoundOutcome {
  /** 親が続ける(和了連荘・聴牌連荘・途中流局) */
  renchan: boolean;
  /** 途中流局 */
  noGame: boolean;
  hora: boolean;
  scores: number[];
  kyotaku: number;
}

type Status = 'zimo' | 'gangzimo' | 'fulou' | 'dapai' | 'gang' | 'over';

const BAKAZE = ['E', 'S', 'W', 'N'];
const DIR = '_+=-';

/** 136 枚の牌(赤は各 1 枚) */
export function allTiles(): Tile[] {
  const out: Tile[] = [];
  for (const s of ['m', 'p', 's']) {
    for (let n = 1; n <= 9; n++) for (let i = 0; i < 4; i++) out.push(n === 5 && i === 0 ? `5${s}r` : `${n}${s}`);
  }
  for (const z of ['E', 'S', 'W', 'N', 'P', 'F', 'C']) for (let i = 0; i < 4; i++) out.push(z);
  return out;
}

/** 乱数(0 以上 1 未満)で山を混ぜる。テストと検算用(種を固定した乱数を渡す)。対戦の山は wall.ts の seededWall */
export function shuffledWall(random: () => number): Tile[] {
  const w = allTiles();
  for (let i = w.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [w[i], w[j]] = [w[j], w[i]];
  }
  return w;
}

export class Round {
  k: Kyoku;
  status: Status = 'zimo';
  outcome: RoundOutcome | null = null;
  scores: number[];
  kyotaku: number;

  private wall: Tile[];
  private nDraw = 0;
  private nKanDraw = 0;
  private nDora = 1;
  private shoupai: any[];
  /** 河(フリテンと流し満貫の判定用)。鳴かれた牌は called に印 */
  private river: { p: string; called: boolean }[][] = [[], [], [], []];
  private lunban: number;
  private dapaiP: string | null = null;
  private gangM: string | null = null;
  private lizhi = [0, 0, 0, 0];
  private yifa = [false, false, false, false];
  private nGang = [0, 0, 0, 0];
  private nengRong = [true, true, true, true];
  private diyizimo = true;
  private fengpai = true;
  private huleOption: 'qianggang' | 'lingshang' | null = null;

  constructor(init: RoundInit) {
    this.wall = init.wall;
    const tehais = [0, 1, 2, 3].map((s) => init.wall.slice(s * 13, s * 13 + 13));
    this.k = {
      bakaze: init.bakaze, kyoku: init.kyoku, honba: init.honba, kyotaku: init.kyotaku, oya: init.oya,
      doraMarker: init.wall[126], tehais, scores: [...init.scores], events: [], ends: [],
    };
    this.scores = [...init.scores];
    this.kyotaku = init.kyotaku;
    this.shoupai = tehais.map((h) => new Majiang.Shoupai(h.map(toMj)));
    this.lunban = (init.oya + 3) % 4;
    this.zimo();
  }

  clone(): Round {
    const c: Round = Object.create(Round.prototype);
    Object.assign(c, this);
    c.k = { ...this.k, events: [...this.k.events], ends: [...this.k.ends] };
    c.scores = [...this.scores];
    c.shoupai = this.shoupai.map((s) => s.clone());
    c.river = this.river.map((r) => r.map((x) => ({ ...x })));
    c.lizhi = [...this.lizhi];
    c.yifa = [...this.yifa];
    c.nGang = [...this.nGang];
    c.nengRong = [...this.nengRong];
    return c;
  }

  get over(): boolean { return this.status === 'over'; }
  /** 山の残り */
  get left(): number { return 70 - this.nDraw - this.nKanDraw; }
  /** その席の手牌(mjai。ツモ牌を含む) */
  hand(seat: number): Tile[] {
    const sp = this.shoupai[seat];
    const out: Tile[] = [];
    for (const s of ['m', 'p', 's', 'z']) {
      const b = sp._bingpai[s];
      let red = s === 'z' ? 0 : b[0];
      for (let n = 1; n < b.length; n++) for (let i = 0; i < b[n]; i++) {
        if (n === 5 && red > 0) { out.push(fromMj(`${s}0`)); red--; } else out.push(fromMj(`${s}${n}`));
      }
    }
    return out;
  }
  /** 聴牌か(流局時の判定と同じ) */
  tenpai(seat: number): boolean {
    const sp = this.shoupai[seat];
    if (sp._zimo) return false;
    return Majiang.Util.xiangting(sp) === 0 && Majiang.Util.tingpai(sp).length > 0;
  }
  /** 向聴数(ツモ牌を持っている時は 14 枚で数える) */
  shanten(seat: number): number { return Majiang.Util.xiangting(this.shoupai[seat]); }
  shoupaiOf(seat: number): any { return this.shoupai[seat]; }

  private menfeng(seat: number): number { return (seat - this.k.oya + 4) % 4; }
  private zhuangfeng(): number { return BAKAZE.indexOf(this.k.bakaze); }
  private push(e: MjaiEvent) { this.k.events.push(e); }
  private doraMarkersMj(): string[] { return this.wall.slice(126, 126 + this.nDora).map(toMj); }
  private uraMarkers(): Tile[] { return this.wall.slice(131, 131 + this.nDora); }
  private dirFrom(target: number, actor: number): string { return DIR[(4 + target - actor) % 4]; }

  // ---------------------------------------------------------------- 進行
  private zimo() {
    this.lunban = (this.lunban + 1) % 4;
    const pai = this.wall[52 + this.nDraw++];
    this.shoupai[this.lunban].zimo(toMj(pai));
    this.push({ type: 'tsumo', actor: this.lunban, pai });
    this.status = 'zimo';
  }

  private kaigang() {
    this.gangM = null;
    const marker = this.wall[126 + this.nDora++];
    this.push({ type: 'dora', dora_marker: marker });
  }

  private dapai(p: string) {
    const s = this.lunban;
    const sp = this.shoupai[s];
    this.yifa[s] = false;
    if (!sp.lizhi) this.nengRong[s] = true;
    const riichi = p.endsWith('*');
    const tile = fromMj(p);
    if (riichi) this.push({ type: 'reach', actor: s });
    sp.dapai(p);
    this.river[s].push({ p: p.slice(0, 2).replace('0', '5'), called: false });
    this.push({ type: 'dahai', actor: s, pai: tile, tsumogiri: p.includes('_') });
    if (this.diyizimo) {
      if (!/^z[1234]/.test(p)) this.fengpai = false;
      if (this.dapaiP && this.dapaiP.slice(0, 2) !== p.slice(0, 2)) this.fengpai = false;
    } else this.fengpai = false;
    if (riichi) {
      this.lizhi[s] = this.diyizimo ? 2 : 1;
      this.yifa[s] = true;
    }
    if (Majiang.Util.xiangting(sp) === 0 && Majiang.Util.tingpai(sp).some((t: string) => this.river[s].some((r) => r.p === t))) {
      this.nengRong[s] = false;
    }
    this.dapaiP = p;
    if (this.gangM) this.kaigang();
    this.status = 'dapai';
  }

  private fulou(seat: number, m: string) {
    this.diyizimo = false;
    this.yifa = [false, false, false, false];
    const from = this.lunban;
    this.river[from][this.river[from].length - 1].called = true;
    this.lunban = seat;
    this.shoupai[seat].fulou(m);
    const parts = parseMeld(m);
    this.push({ type: parts.kind as 'chi' | 'pon' | 'daiminkan', actor: seat, target: from, pai: parts.pai!, consumed: parts.consumed });
    if (parts.kind === 'daiminkan') {
      this.gangM = m;
      this.nGang[seat]++;
      this.gangzimo();
    } else this.status = 'fulou';
  }

  private gang(m: string) {
    const s = this.lunban;
    this.shoupai[s].gang(m);
    const parts = parseMeld(m);
    if (parts.kind === 'ankan') this.push({ type: 'ankan', actor: s, consumed: parts.consumed });
    else this.push({ type: 'kakan', actor: s, pai: parts.pai!, consumed: parts.consumed });
    if (this.gangM) this.kaigang();
    this.gangM = m;
    this.nGang[s]++;
    this.status = 'gang';
    // 暗槓は他家が反応できない。加槓も、槍槓できる人が居なければそのまま嶺上へ
    if (parts.kind === 'ankan' || !this.requests().length) this.afterGang(new Map());
  }

  private gangzimo() {
    this.diyizimo = false;
    this.yifa = [false, false, false, false];
    const s = this.lunban;
    const pai = this.wall[122 + this.nKanDraw++];
    this.shoupai[s].zimo(toMj(pai));
    this.push({ type: 'tsumo', actor: s, pai });
    if (this.gangM && /^[mpsz]\d{4}$/.test(this.gangM)) this.kaigang(); // 暗槓はすぐめくる。明槓は次の打牌か槓の時
    this.status = 'gangzimo';
  }

  // ---------------------------------------------------------------- 合法手
  private allowTsumo(): boolean {
    const s = this.lunban;
    const sp = this.shoupai[s];
    const hupai = !!sp.lizhi || this.status === 'gangzimo' || this.left === 0;
    return Majiang.Game.allow_hule(RULE, sp, null, this.zhuangfeng(), this.menfeng(s), hupai);
  }

  private rongPai(seat: number): string {
    const p = this.status === 'gang' ? this.gangM![0] + this.gangM!.slice(-1) : this.dapaiP!.slice(0, 2);
    return p + this.dirFrom(this.lunban, seat);
  }

  private allowRon(seat: number): boolean {
    const sp = this.shoupai[seat];
    const hupai = !!sp.lizhi || this.status === 'gang' || this.left === 0;
    return Majiang.Game.allow_hule(RULE, sp, this.rongPai(seat), this.zhuangfeng(), this.menfeng(seat), hupai, this.nengRong[seat]);
  }

  /** 打牌の後、誰もロンしなければ(鳴きを待たずに)局が終わるか・途中流局になるか */
  private endsAfterDapai(): boolean {
    if (this.dapaiP!.endsWith('*') && this.lizhi.filter((x) => x).length === 4) return true;
    if (this.diyizimo && this.menfeng(this.lunban) === 3 && this.fengpai) return true;
    const n = this.nGang.reduce((a, b) => a + b, 0);
    if (n === 4 && Math.max(...this.nGang) < 4) return true;
    return this.left === 0;
  }

  private dahaiAction(p: string, type: 'dahai' | 'reach'): Action {
    return { type, pai: fromMj(p), tsumogiri: p.includes('_'), mj: p.replace('*', '') };
  }

  private meldAction(m: string): Action {
    const parts = parseMeld(m);
    if (parts.kind === 'ankan') return { type: 'ankan', consumed: parts.consumed, mj: m };
    return { type: parts.kind, pai: parts.pai!, consumed: parts.consumed, mj: m } as Action;
  }

  requests(): Request[] {
    const st = this.status;
    if (st === 'over') return [];
    if (st === 'zimo' || st === 'gangzimo' || st === 'fulou') {
      const s = this.lunban;
      const sp = this.shoupai[s];
      const actions: Action[] = [];
      if (st !== 'fulou') {
        if (this.allowTsumo()) actions.push({ type: 'hora' });
        if (st === 'zimo' && Majiang.Game.allow_pingju(RULE, sp, this.diyizimo)) actions.push({ type: 'ryukyoku' });
        const n = this.nGang.reduce((a, b) => a + b, 0);
        for (const m of Majiang.Game.get_gang_mianzi(RULE, sp, null, this.left, n) || []) actions.push(this.meldAction(m));
        const lizhi = Majiang.Game.allow_lizhi(RULE, sp, null, this.left, this.scores[s]);
        for (const p of lizhi || []) actions.push(this.dahaiAction(p, 'reach'));
      }
      for (const p of Majiang.Game.get_dapai(RULE, sp) || []) actions.push(this.dahaiAction(p, 'dahai'));
      return [{ seat: s, kind: 'turn', actions }];
    }
    const out: Request[] = [];
    const ends = st === 'dapai' && this.endsAfterDapai();
    const n = this.nGang.reduce((a, b) => a + b, 0);
    for (let i = 1; i < 4; i++) {
      const s = (this.lunban + i) % 4;
      const actions: Action[] = [];
      if (this.allowRon(s)) actions.push({ type: 'hora' });
      if (st === 'dapai' && !ends) {
        const sp = this.shoupai[s];
        const p = this.dapaiP!.slice(0, 2) + this.dirFrom(this.lunban, s);
        for (const m of Majiang.Game.get_gang_mianzi(RULE, sp, p, this.left, n) || []) actions.push(this.meldAction(m));
        for (const m of Majiang.Game.get_peng_mianzi(RULE, sp, p, this.left) || []) actions.push(this.meldAction(m));
        if (i === 1) for (const m of Majiang.Game.get_chi_mianzi(RULE, sp, p, this.left) || []) actions.push(this.meldAction(m));
      }
      if (actions.length) out.push({ seat: s, kind: 'react', actions: [...actions, { type: 'pass' }] });
    }
    return out;
  }

  // ---------------------------------------------------------------- 選んだ手を当てる
  act(choices: Map<number, Action> = new Map()) {
    const reqs = this.requests();
    const chosen = new Map<number, Action>();
    for (const r of reqs) {
      const c = choices.get(r.seat);
      if (!c) continue;
      // 渡された手が、今選べる手の中にあるものだけ受け付ける
      const legal = r.actions.find((a) => a.type === c.type && (!('mj' in a) || ('mj' in c && a.mj === c.mj)));
      if (legal) chosen.set(r.seat, legal);
    }
    const st = this.status;
    if (st === 'zimo' || st === 'gangzimo' || st === 'fulou') {
      const r = reqs[0];
      const c = chosen.get(r.seat) ?? [...r.actions].reverse().find((a) => a.type === 'dahai')!; // 既定はツモ切り(鳴いた後は右端)
      if (c.type === 'ryukyoku') return this.pingju('九種九牌');
      if (c.type === 'hora') return this.hule([r.seat]);
      if (c.type === 'ankan' || c.type === 'kakan') return this.gang(c.mj);
      if (c.type === 'dahai' || c.type === 'reach') return this.dapai(c.mj + (c.type === 'reach' ? '*' : ''));
      throw new Error(`手番で選べない手です: ${c.type}`);
    }
    if (st === 'gang') return this.afterGang(chosen);
    if (st === 'dapai') return this.afterDapai(chosen);
  }

  /** ロンを集める(放銃者に近い順)。ロンできる形なのに和了しなかった人は、次の自分の打牌までロンできない */
  private collectRon(chosen: Map<number, Action>): number[] {
    const winners: number[] = [];
    for (let i = 1; i < 4; i++) {
      const s = (this.lunban + i) % 4;
      if (chosen.get(s)?.type === 'hora' && this.allowRon(s)) winners.push(s);
      else {
        const sp = this.shoupai[s].clone().zimo(this.rongPai(s).slice(0, 2));
        if (Majiang.Util.xiangting(sp) === -1) this.nengRong[s] = false;
      }
    }
    return winners;
  }

  private afterGang(chosen: Map<number, Action>) {
    if (!/^[mpsz]\d{4}$/.test(this.gangM!)) {
      const winners = this.collectRon(chosen);
      if (winners.length) return this.hule(winners);
    }
    this.gangzimo();
  }

  private afterDapai(chosen: Map<number, Action>) {
    const s = this.lunban;
    const winners = this.collectRon(chosen);
    if (winners.length === 3) return this.pingju('三家和');
    if (winners.length) return this.hule(winners);
    if (this.dapaiP!.endsWith('*')) {
      this.scores[s] -= 1000;
      this.kyotaku++;
      this.push({ type: 'reach_accepted', actor: s });
      if (this.lizhi.filter((x) => x).length === 4) return this.pingju('四家立直');
    }
    if (this.diyizimo && this.menfeng(s) === 3) {
      this.diyizimo = false;
      if (this.fengpai) return this.pingju('四風連打');
    }
    const n = this.nGang.reduce((a, b) => a + b, 0);
    if (n === 4 && Math.max(...this.nGang) < 4) return this.pingju('四開槓');
    if (this.left === 0) return this.pingju('');
    // ポン・カンは放銃者に近い人から、チーは下家だけ
    for (let i = 1; i < 4; i++) {
      const c = chosen.get((s + i) % 4);
      if (c && (c.type === 'pon' || c.type === 'daiminkan')) return this.fulou((s + i) % 4, c.mj);
    }
    const c = chosen.get((s + 1) % 4);
    if (c && c.type === 'chi') return this.fulou((s + 1) % 4, c.mj);
    this.zimo();
  }

  // ---------------------------------------------------------------- 局の終わり
  private hule(winners: number[]) {
    this.huleOption = this.status === 'gang' ? 'qianggang' : this.status === 'gangzimo' ? 'lingshang' : null;
    const from = this.lunban;
    let honba = this.k.honba;
    let renchan = false;
    for (const w of winners) {
      const tsumo = w === from;
      const sp = this.shoupai[w].clone();
      const rongpai = tsumo ? null : this.rongPai(w);
      const riichi = !!sp.lizhi;
      const param = {
        rule: RULE,
        zhuangfeng: this.zhuangfeng(),
        menfeng: this.menfeng(w),
        hupai: {
          lizhi: this.lizhi[w],
          yifa: this.yifa[w],
          qianggang: this.huleOption === 'qianggang',
          lingshang: this.huleOption === 'lingshang',
          haidi: this.left > 0 || this.huleOption === 'lingshang' ? 0 : tsumo ? 1 : 2,
          tianhu: !(this.diyizimo && tsumo) ? 0 : this.menfeng(w) === 0 ? 1 : 2,
        },
        baopai: this.doraMarkersMj(),
        fubaopai: riichi ? this.uraMarkers().map(toMj) : null,
        jicun: { changbang: honba, lizhibang: this.kyotaku },
      };
      const h = Majiang.Util.hule(sp, rongpai, param);
      const deltas = [0, 0, 0, 0];
      for (let l = 0; l < 4; l++) deltas[(this.k.oya + l) % 4] = h.fenpei[l];
      for (let i = 0; i < 4; i++) this.scores[i] += deltas[i];
      const pai = tsumo ? fromMj(sp._zimo) : fromMj(rongpai!);
      const end: KyokuEnd = {
        type: 'hora', actor: w, target: from, pai, deltas, scores: [...this.scores],
        fan: h.damanguan ? 13 * h.damanguan : h.fanshu, hu: h.fu ?? 0,
        yakus: (h.hupai as any[]).map((y) => [yakuId(y.name), y.fanshu === '*' || y.fanshu === '**' ? 13 : Number(y.fanshu)] as [number, number]),
        yakuNames: (h.hupai as any[]).map((y) => String(y.name)),
        horaTehais: this.hand(w),
      };
      if (riichi) end.uradoraMarkers = this.uraMarkers();
      this.k.ends.push(end);
      if (w === this.k.oya) renchan = true;
      // 本場と供託は、放銃者に近い 1 人目だけが受け取る
      honba = 0;
      this.kyotaku = 0;
    }
    this.finish({ renchan, noGame: false, hora: true });
  }

  private pingju(name: string) {
    const deltas = [0, 0, 0, 0];
    let renchan = true;
    let tenpais: boolean[] | undefined;
    if (!name) {
      tenpais = [0, 1, 2, 3].map((s) => this.tenpai(s));
      renchan = tenpais[this.k.oya];
      let nagashi = false;
      for (let s = 0; s < 4; s++) {
        if (!this.river[s].every((r) => !r.called && /^(z|[mps][19])/.test(r.p))) continue;
        nagashi = true;
        const oya = s === this.k.oya;
        for (let i = 0; i < 4; i++) deltas[i] += i === s ? (oya ? 12000 : 8000) : oya || i === this.k.oya ? -4000 : -2000;
      }
      const n = tenpais.filter((t) => t).length;
      if (nagashi) name = '流し満貫';
      else if (n > 0 && n < 4) for (let s = 0; s < 4; s++) deltas[s] = tenpais[s] ? 3000 / n : -3000 / (4 - n);
    }
    for (let i = 0; i < 4; i++) this.scores[i] += deltas[i];
    const end: KyokuEnd = { type: 'ryukyoku', deltas, scores: [...this.scores] };
    if (tenpais) end.tenpais = tenpais;
    end.ryukyokuName = name || '荒牌平局';
    this.k.ends.push(end);
    this.finish({ renchan, noGame: !!name && name !== '流し満貫', hora: false });
  }

  private finish(o: { renchan: boolean; noGame: boolean; hora: boolean }) {
    this.status = 'over';
    this.outcome = { ...o, scores: [...this.scores], kyotaku: this.kyotaku };
  }
}
