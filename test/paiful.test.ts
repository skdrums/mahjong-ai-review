import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { epsilonKyokuSegments, tenhouLegalKyoku, withPhantomReds } from '../src/core/epsilonSegments';
import { paifulGameId, paifulRefFromInput, paifulViewerUrl } from '../src/core/paiful';
import { gameFromPaifulPaifu } from '../src/core/paifulPaifu';
import { simpleChoice, wildChoice } from '../src/core/play/bot';
import { Match } from '../src/core/play/match';
import { toMj } from '../src/core/play/mj';
import type { Action } from '../src/core/play/round';
import { meldString, tenhouEnding } from '../src/core/play/tenhouEnd';
import { sortTiles } from '../src/core/tiles';
import type { Game, Kyoku, MjaiEvent, Tile } from '../src/core/types';

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** bot だけで半荘を最後まで打つ(wild なら鳴き・槓・立直・途中流局も混ぜる) */
function selfPlay(seed: number, wild: boolean): Game {
  const random = rng(seed);
  const m = new Match(['A', 'B', 'C', 'D'], random);
  for (let guard = 0; !m.over && guard < 60; guard++) {
    const r = m.startRound();
    for (let step = 0; !r.over && step < 2000; step++) {
      const choices = new Map<number, Action>();
      for (const q of r.requests()) choices.set(q.seat, wild ? wildChoice(r, q, random) : simpleChoice(r, q, random));
      r.act(choices);
    }
    m.finishRound();
  }
  return m.toGame('test', '2026-12-13 12');
}

const DIR = '_+=-';
function handString(tiles: Tile[]): string {
  let out = '';
  for (const suit of ['m', 'p', 's', 'z']) {
    const ns = tiles.map(toMj).filter((p) => p[0] === suit).map((p) => p[1]);
    if (ns.length) out += suit + ns.join('');
  }
  return out;
}

/**
 * 共通形式の半荘を、PAIFUL の牌譜(電脳麻将の形式)にする。変換を往復で確かめるためのもの。
 * qijia = 起家の選手の番号。kaigang は PAIFUL の牌譜と同じく、嶺上ツモのすぐ後に置く
 */
function toPaifulPaifu(game: Game, qijia: number) {
  const byId = <T>(bySeat: T[]): T[] => [0, 1, 2, 3].map((id) => bySeat[(id - qijia + 4) % 4]);
  const log = game.kyokus.map((k) => {
    const jushu = k.kyoku - 1;
    const lOf = (seat: number) => (seat - jushu + 4) % 4;
    const byL = <T>(bySeat: T[]): T[] => [0, 1, 2, 3].map((l) => bySeat[(jushu + l) % 4]);
    const out: Record<string, unknown>[] = [{
      qipai: {
        zhuangfeng: ['E', 'S', 'W', 'N'].indexOf(k.bakaze), jushu, changbang: k.honba, lizhibang: k.kyotaku,
        defen: byL(k.scores), baopai: toMj(k.doraMarker), shoupai: byL(k.tehais).map(handString),
      },
    }];
    const doras = k.events.filter((e): e is Extract<MjaiEvent, { type: 'dora' }> => e.type === 'dora').map((e) => toMj(e.dora_marker));
    const pons: string[][] = [[], [], [], []];
    let afterKan = false;
    let reach = -1;
    for (const e of k.events) {
      if (e.type === 'tsumo') {
        out.push(afterKan ? { gangzimo: { l: lOf(e.actor), p: toMj(e.pai) } } : { zimo: { l: lOf(e.actor), p: toMj(e.pai) } });
        if (afterKan && doras.length) out.push({ kaigang: { baopai: doras.shift() } });
        afterKan = false;
      } else if (e.type === 'reach') reach = e.actor;
      else if (e.type === 'dahai') {
        out.push({ dapai: { l: lOf(e.actor), p: toMj(e.pai) + (e.tsumogiri ? '_' : '') + (reach === e.actor ? '*' : '') } });
        reach = -1;
      } else if (e.type === 'chi' || e.type === 'pon' || e.type === 'daiminkan') {
        const m = meldString(e.pai, e.consumed, DIR[(4 + e.target - e.actor) % 4]);
        if (e.type === 'pon') pons[e.actor].push(m);
        if (e.type === 'daiminkan') afterKan = true;
        out.push({ fulou: { l: lOf(e.actor), m } });
      } else if (e.type === 'ankan') {
        const own = e.consumed.map(toMj);
        out.push({ gang: { l: lOf(e.actor), m: own[0][0] + own.map((p) => p[1]).sort().reverse().join('') } });
        afterKan = true;
      } else if (e.type === 'kakan') {
        const p = toMj(e.pai);
        const pon = pons[e.actor].find((m) => m.replace(/0/g, '5').slice(0, 2) === p.replace('0', '5'))!;
        out.push({ gang: { l: lOf(e.actor), m: pon + p[1] } });
        afterKan = true;
      }
    }
    for (const end of k.ends) {
      if (end.type === 'hora') {
        out.push({
          hule: {
            l: lOf(end.actor!), shoupai: handString(end.horaTehais || []), baojia: end.target === end.actor ? null : lOf(end.target!),
            fubaopai: end.uradoraMarkers ? end.uradoraMarkers.map(toMj) : null, fu: end.hu, fanshu: end.fan,
            hupai: (end.yakuNames || []).map((name, i) => ({ name, fanshu: end.yakus![i][1] })), fenpei: byL(end.deltas),
          },
        });
      } else {
        out.push({ pingju: { name: end.ryukyokuName, shoupai: byL(end.tenpais || [false, false, false, false]).map((t) => (t ? 'm123' : '')), fenpei: byL(end.deltas) } });
      }
    }
    return out;
  });
  return { id: 'g-1', title: 'テストリーグ 第1節 A卓 第1試合', player: byId(game.names), qijia, log, defen: byId(game.finalScores), rank: [1, 2, 3, 4], point: byId(game.points).map(String) };
}

/** 局末のうち、牌譜から読み取れるもの */
const endOf = (k: Kyoku) => k.ends.map((e) => ({ type: e.type, actor: e.actor, target: e.target, pai: e.pai, deltas: e.deltas, scores: e.scores, fan: e.fan, hu: e.hu, ura: e.uradoraMarkers, name: e.ryukyokuName, tenpais: e.ryukyokuName === '荒牌平局' ? e.tenpais : undefined }));

const GAMES = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => selfPlay(seed, seed % 2 === 0));

describe('PAIFUL の牌譜のリンク', () => {
  it('試合 ID とファイル名を取り出す', () => {
    const ref = { gameId: '61b8e0ab-6894-4ef8-ba7a-4762d7cd7b77', fileName: '202611161115-61b8e0ab-6894-4ef8-ba7a-4762d7cd7b77.json' };
    const url = `https://paiful.com/game/${ref.gameId}/${ref.fileName}`;
    expect(paifulRefFromInput(url)).toEqual(ref);
    expect(paifulRefFromInput(` ${url}?r=3&e=12&v=1 `)).toEqual(ref);
    expect(paifulRefFromInput(url.replace('paiful.com', 'www.paiful.com'))).toEqual(ref);
    expect(paifulGameId(ref.gameId)).toBe(`paiful-${ref.gameId}`);
    expect(paifulViewerUrl(`${ref.gameId}/${ref.fileName}`)).toBe(url);
    expect(paifulViewerUrl(ref.gameId)).toBeNull();
  });
  it('PAIFUL の牌譜でないものは null', () => {
    for (const s of ['https://paiful.com/list', 'https://example.com/game/a/b.json', 'https://paiful.com/game/a/b.txt', 'https://paiful.com/game/%2E%2E/b.json', 'https://paiful.com/game/a%2Fb/c.json', '2026120412gm-0009-12531-03eb43e5', 'not a url']) {
      expect(paifulRefFromInput(s), s).toBeNull();
    }
  });
});

describe('PAIFUL の牌譜 → 共通形式', () => {
  it('手順・配牌・点が元の半荘と同じになる(起家が 0 番でない牌譜も)', () => {
    let kans = 0;
    let reaches = 0;
    for (const game of GAMES) {
      for (const qijia of [0, 2]) {
        const back = gameFromPaifulPaifu(toPaifulPaifu(game, qijia), { fileName: '202611161115-g-1.json' });
        expect(back.id).toBe('paiful-g-1');
        expect(back.date).toBe('2026-11-16 11');
        expect(back.title).toBe('テストリーグ 第1節 A卓 第1試合');
        expect(back.sources).toEqual({ paiful: 'g-1/202611161115-g-1.json' });
        expect(back.names).toEqual(game.names);
        expect(back.finalScores).toEqual(game.finalScores);
        expect(back.points).toEqual(game.points);
        expect(back.kyokus.length).toBe(game.kyokus.length);
        back.kyokus.forEach((k, i) => {
          const o = game.kyokus[i];
          expect(k.events, `局 ${i}`).toEqual(o.events);
          expect(k.tehais.map(sortTiles)).toEqual(o.tehais.map(sortTiles));
          expect({ bakaze: k.bakaze, kyoku: k.kyoku, honba: k.honba, kyotaku: k.kyotaku, oya: k.oya, dora: k.doraMarker, scores: k.scores })
            .toEqual({ bakaze: o.bakaze, kyoku: o.kyoku, honba: o.honba, kyotaku: o.kyotaku, oya: o.oya, dora: o.doraMarker, scores: o.scores });
          expect(endOf(k), `局 ${i} の結果`).toEqual(endOf(o));
        });
      }
      for (const k of game.kyokus) for (const e of k.events) { if (e.type === 'ankan' || e.type === 'kakan' || e.type === 'daiminkan') kans++; if (e.type === 'reach') reaches++; }
    }
    // 槓と立直を通っていること(通っていなければ、種を変える)
    expect(kans).toBeGreaterThan(0);
    expect(reaches).toBeGreaterThan(0);
  });

  it('牌譜でないもの・終わっていない局は断る', () => {
    expect(() => gameFromPaifulPaifu({})).toThrow('PAIFUL の牌譜ではありません');
    const doc = toPaifulPaifu(GAMES[0], 0);
    doc.log[0] = doc.log[0].filter((e) => !('hule' in e) && !('pingju' in e));
    expect(() => gameFromPaifulPaifu(doc)).toThrow('終わっていません');
  });

  it('手元に置いた PAIFUL の牌譜を読める(test/fixtures/local/paiful/*.json がある時だけ)', () => {
    const dir = new URL('./fixtures/local/paiful/', import.meta.url);
    if (!existsSync(dir)) return;
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.json'))) {
      let doc = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
      if (Array.isArray(doc)) doc = doc[0];
      const game = gameFromPaifulPaifu(doc);
      game.kyokus.forEach((k, i) => {
        // 局末の点が、次の局の始まりの点につながる
        if (game.kyokus[i + 1]) expect(k.ends[k.ends.length - 1].scores, `${f} 局 ${i}`).toEqual(game.kyokus[i + 1].scores);
      });
    }
  });
});

describe('局末を天鳳のルールで付け直す', () => {
  it('対戦の進行(Epsilon の検算と合わせてある)が出した局末と同じになる', () => {
    const names = new Set<string>();
    for (const game of GAMES) {
      game.kyokus.forEach((k, i) => {
        const t = tenhouEnding(k);
        expect(endOf({ ...k, ends: t.ends }), `局 ${i}`).toEqual(endOf(k));
        expect(t.outcome.scores).toEqual(k.ends[k.ends.length - 1].scores);
        expect(t.outcome.hora).toBe(k.ends[0].type === 'hora');
        for (const e of t.ends) names.add(e.type === 'hora' ? (e.actor === e.target ? 'ツモ' : 'ロン') : e.ryukyokuName!);
      });
    }
    for (const n of ['ツモ', 'ロン', '荒牌平局']) expect([...names]).toContain(n);
  });

  it('牌譜の点が天鳳と違っても(切り上げ満貫、聴牌の宣言など)、手順から数え直す', () => {
    const k = GAMES[0].kyokus.find((x) => x.ends[0].type === 'hora')!;
    const other: Kyoku = { ...k, ends: k.ends.map((e) => ({ ...e, deltas: e.deltas.map((d) => d * 2), fan: 99 })) };
    expect(tenhouEnding(other).ends.map((e) => e.deltas)).toEqual(k.ends.map((e) => e.deltas));
  });

  it('天鳳のルールで終わらない所で終わっている局は断る', () => {
    const k = GAMES[0].kyokus.find((x) => x.ends[0].type === 'hora')!;
    const cut: Kyoku = { ...k, events: k.events.slice(0, 20), ends: [{ type: 'ryukyoku', deltas: [0, 0, 0, 0], scores: k.scores, ryukyokuName: '荒牌平局' }] };
    expect(() => tenhouEnding(cut)).toThrow('局が終わらない所');
  });
});

describe('Epsilon に渡す 1 局ずつの牌譜', () => {
  it('全部の局が牌譜になり、局末のあと終局するまで局が足される', () => {
    const game = GAMES[1];
    const segs = epsilonKyokuSegments(game);
    expect(segs.length).toBe(game.kyokus.length);
    segs.forEach((seg, i) => {
      if ('error' in seg) throw new Error(seg.error);
      expect(seg.from).toBe(i);
      const starts = seg.record.filter((e) => e.type === 'start_kyoku');
      expect(starts[0].scores).toEqual(game.kyokus[i].scores);
      expect(seg.record[seg.record.length - 1]).toEqual({ type: 'end_game' });
    });
  });

  it('30000 点持ちの局は、4 人から同じだけ引いて合計を 100000 にする', () => {
    const k = GAMES[0].kyokus[1];
    const rich: Kyoku = { ...k, scores: k.scores.map((s) => s + 5000) };
    expect(tenhouLegalKyoku(rich).kyoku.scores).toEqual(k.scores);
    expect(tenhouLegalKyoku(k).kyoku.scores).toEqual(k.scores);
  });

  it('足りなくなる人が立直している局は、その人が立直できるだけトップから回す', () => {
    const base = GAMES[0].kyokus[0];
    const events: MjaiEvent[] = [{ type: 'tsumo', actor: 0, pai: '1m' }, { type: 'reach', actor: 0 }, { type: 'dahai', actor: 0, pai: '1m', tsumogiri: true }, { type: 'reach_accepted', actor: 0 }];
    const k: Kyoku = { ...base, kyotaku: 0, scores: [5500, 44500, 35000, 35000], events };
    expect(tenhouLegalKyoku(k).kyoku.scores).toEqual([1000, 39000, 30000, 30000]);
  });

  it('山の残りが 4 枚未満の立直は、立直なしの打牌にする(手順の位置は元の局に対応づける)', () => {
    const base = GAMES[0].kyokus[0];
    const events: MjaiEvent[] = [];
    for (let i = 0; i < 67; i++) events.push({ type: 'tsumo', actor: i % 4, pai: '1m' }, { type: 'dahai', actor: i % 4, pai: '1m', tsumogiri: true });
    const at = events.length;
    events.push({ type: 'tsumo', actor: 3, pai: '2m' }, { type: 'reach', actor: 3 }, { type: 'dahai', actor: 3, pai: '2m', tsumogiri: true }, { type: 'reach_accepted', actor: 3 }, { type: 'tsumo', actor: 0, pai: '3m' });
    const out = tenhouLegalKyoku({ ...base, events });
    expect(out.kyoku.events.slice(at).map((e) => e.type)).toEqual(['tsumo', 'dahai', 'tsumo']);
    expect(out.eventMap!.slice(at)).toEqual([at, at + 2, at + 4]);
    // 残りが 4 枚以上の立直はそのまま
    expect(tenhouLegalKyoku({ ...base, events: events.slice(8) }).eventMap).toBeUndefined();
  });
});

describe('赤なしの牌譜を、天鳳の牌で再生できる形にする', () => {
  const base: Kyoku = {
    bakaze: 'E', kyoku: 1, honba: 0, kyotaku: 0, oya: 0, doraMarker: '1s', scores: [25000, 25000, 25000, 25000], ends: [],
    tehais: [['5m', '5m', '1p'], ['2p'], ['3p'], ['4p']],
    events: [
      { type: 'tsumo', actor: 0, pai: '9s' }, { type: 'dahai', actor: 0, pai: '9s', tsumogiri: true },
      { type: 'tsumo', actor: 1, pai: '5m' }, { type: 'dahai', actor: 1, pai: '9p', tsumogiri: false },
      { type: 'tsumo', actor: 2, pai: '5m' }, { type: 'dahai', actor: 2, pai: '5m', tsumogiri: true },
      { type: 'pon', actor: 0, target: 2, pai: '5m', consumed: ['5m', '5m'] }, { type: 'dahai', actor: 0, pai: '1p', tsumogiri: false },
    ],
  };

  it('普通の 5 が 4 枚見えている色は、持たれている間が一番短い 1 枚を赤にして、その間の持ち主の判断を外す', () => {
    const { kyoku, masks } = withPhantomReds(base);
    // 席 2 がツモ切りした 5m が赤になり、ポンした席 0 の面子に入る
    expect(kyoku.events[4]).toEqual({ type: 'tsumo', actor: 2, pai: '5mr' });
    expect(kyoku.events[5]).toEqual({ type: 'dahai', actor: 2, pai: '5mr', tsumogiri: true });
    expect(kyoku.events[6]).toEqual({ type: 'pon', actor: 0, target: 2, pai: '5mr', consumed: ['5m', '5m'] });
    expect(kyoku.events[2]).toEqual(base.events[2]);
    expect(kyoku.tehais).toEqual(base.tehais);
    expect(masks).toEqual([{ seat: 2, from: 4, to: 4 }]);
    // 元の局は書き換えない
    expect(base.events[4]).toEqual({ type: 'tsumo', actor: 2, pai: '5m' });
  });

  it('ドラ表示牌にあれば、それを赤にする(誰の判断も外さない)', () => {
    const k: Kyoku = { ...base, doraMarker: '5m', tehais: [['5m', '1p'], ['2p'], ['3p'], ['4p']], events: base.events.slice(0, 6) };
    const { kyoku, masks } = withPhantomReds(k);
    expect(kyoku.doraMarker).toBe('5mr');
    expect(kyoku.events).toEqual(k.events);
    expect(masks).toEqual([]);
  });

  it('見えていない 1 枚がある色と、赤ありの牌譜は、そのまま', () => {
    const three: Kyoku = { ...base, events: base.events.slice(0, 4) };
    expect(withPhantomReds(three)).toEqual({ kyoku: three, masks: [] });
    const aka: Kyoku = { ...base, tehais: [['5mr', '5m', '1p'], ['2p'], ['3p'], ['4p']] };
    expect(withPhantomReds(aka).masks).toEqual([]);
  });
});

describe('PAIFUL から牌譜を取る', () => {
  const dir = mkdtempSync(join(tmpdir(), 'paiful-test-'));
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules(); rmSync(join(dir, 'paiful-session.json'), { force: true }); });

  async function load(configured = true) {
    vi.stubEnv('DATA_DIR', dir);
    vi.stubEnv('PAIFUL_API_BASE', configured ? 'https://core.example.test/' : '');
    vi.stubEnv('PAIFUL_FIREBASE_API_KEY', configured ? 'web-key' : '');
    return import('../server/paiful');
  }
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  const ref = { gameId: 'g-1', fileName: '202611161115-g-1.json' };

  it('接続先が無い時・ログインしていない時は、そう伝える', async () => {
    const off = await load(false);
    expect(off.paifulStatus()).toEqual({ configured: false, email: null });
    await expect(off.fetchPaifulPaifu(ref)).rejects.toThrow('接続先が設定されていません');
    vi.resetModules();
    const on = await load();
    expect(on.paifulStatus()).toEqual({ configured: true, email: null });
    await expect(on.fetchPaifulPaifu(ref)).rejects.toThrow('PAIFUL にログインしてください');
  });

  it('ログインして、会員のトークンで牌譜の場所を聞いて取る。パスワードは保存しない', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      if (String(url).includes('accounts:signInWithPassword')) return json(200, { email: 'me@example.test', idToken: 'id-1', refreshToken: 'refresh-1', expiresIn: '3600' });
      if (String(url).startsWith('https://core.example.test/api/paifu/download-url')) return json(200, { success: true, signedUrl: 'https://storage.example.test/signed' });
      if (String(url) === 'https://storage.example.test/signed') return json(200, { id: 'g-1', log: [] });
      return json(500, {});
    });
    const p = await load();
    expect(await p.paifulLogin(' me@example.test ', 'secret-pass')).toEqual({ configured: true, email: 'me@example.test' });
    expect(readFileSync(join(dir, 'paiful-session.json'), 'utf8')).not.toContain('secret-pass');
    expect(await p.fetchPaifulPaifu(ref)).toEqual({ id: 'g-1', log: [] });
    expect(calls[1].url).toBe('https://core.example.test/api/paifu/download-url?path=paifu%2Fg-1%2F202611161115-g-1.json');
    expect((calls[1].init!.headers as Record<string, string>).authorization).toBe('Bearer id-1');
    expect(p.paifulLogout()).toEqual({ configured: true, email: null });
    expect(existsSync(join(dir, 'paiful-session.json'))).toBe(false);
  });

  it('見られない牌譜・違うパスワードは、理由を伝える', async () => {
    let status = 404;
    vi.stubGlobal('fetch', async (url: string) => {
      if (String(url).includes('accounts:signInWithPassword')) return json(200, { email: 'me@example.test', idToken: 'id-1', refreshToken: 'refresh-1', expiresIn: '3600' });
      return json(status, status === 402 ? { message: 'この牌譜の無料公開は終了しました。有料プランでご覧いただけます' } : {});
    });
    const p = await load();
    await p.paifulLogin('me@example.test', 'x');
    await expect(p.fetchPaifulPaifu(ref)).rejects.toThrow('牌譜が見つかりません');
    status = 402;
    await expect(p.fetchPaifulPaifu(ref)).rejects.toThrow('無料公開は終了しました');
    vi.stubGlobal('fetch', async () => json(400, { error: { message: 'INVALID_LOGIN_CREDENTIALS' } }));
    await expect(p.paifulLogin('me@example.test', 'bad')).rejects.toThrow('メールアドレスかパスワードが違います');
  });
});
