import { describe, expect, it } from 'vitest';
import { boardAt } from '../src/core/board';
import { gameToMjai } from '../src/core/mjai';
import { epsilonSegments } from '../src/core/epsilonSegments';
import { choiceFromJoint, simpleChoice, wildChoice } from '../src/core/play/bot';
import { Match, finalScores, nextTable, placement, recordForDecision, recordForReview } from '../src/core/play/match';
import { fromMj, parseMeld, toMj } from '../src/core/play/mj';
import { allTiles, type Action, type Request } from '../src/core/play/round';
import { newSeed, seededWall, verifyWalls } from '../src/core/play/wall';

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** bot だけで半荘を最後まで打つ */
export function selfPlay(seed: number, wild: boolean, onPoint?: (m: Match) => void): Match {
  const random = rng(seed);
  const m = new Match(['A', 'B', 'C', 'D'], random);
  for (let guard = 0; !m.over && guard < 60; guard++) {
    const r = m.startRound();
    for (let step = 0; !r.over && step < 2000; step++) {
      if (onPoint) onPoint(m);
      const choices = new Map<number, Action>();
      for (const q of r.requests()) choices.set(q.seat, wild ? wildChoice(r, q, random) : simpleChoice(r, q, random));
      r.act(choices);
    }
    expect(r.over).toBe(true);
    m.finishRound();
  }
  return m;
}

describe('対戦の牌の橋渡し', () => {
  it('牌の表記を行き来できる', () => {
    for (const t of ['1m', '5mr', '9s', 'E', 'C', '5p']) expect(fromMj(toMj(t))).toBe(t);
    expect(toMj('5sr')).toBe('s0');
  });
  it('面子の文字列を分ける', () => {
    expect(parseMeld('m12-3')).toEqual({ kind: 'chi', pai: '2m', consumed: ['1m', '3m'], from: 3 });
    expect(parseMeld('p550=')).toEqual({ kind: 'pon', pai: '5pr', consumed: ['5p', '5p'], from: 2 });
    expect(parseMeld('z1111+')).toEqual({ kind: 'daiminkan', pai: 'E', consumed: ['E', 'E', 'E'], from: 1 });
    expect(parseMeld('s5550')).toEqual({ kind: 'ankan', consumed: ['5s', '5s', '5s', '5sr'], from: 0 });
    expect(parseMeld('m555=0')).toEqual({ kind: 'kakan', pai: '5mr', consumed: ['5m', '5m', '5m'], from: 2 });
  });
});

describe('対戦の進行', () => {
  it('bot だけで半荘が終わり、点数の合計が合う', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const m = selfPlay(seed, seed % 2 === 0);
      expect(m.over).toBe(true);
      expect(m.kyokus.length).toBeGreaterThan(0);
      for (const k of m.kyokus) {
        expect(k.ends.length).toBeGreaterThan(0);
        // 盤面の再生(牌譜ビューアと同じ部品)が最後まで通る
        const b = boardAt(k, k.events.length - 1);
        expect(b.hands.every((h) => h.length <= 14)).toBe(true);
      }
      expect(m.finalScores().reduce((a, b) => a + b, 0)).toBe(100000);
      const game = m.toGame('play-test', '2026-12-09 12');
      expect(gameToMjai(game).length).toBeGreaterThan(10);
      expect(Math.abs(Math.round(game.points.reduce((a, b) => a + b, 0) * 10))).toBe(0);
    }
  }, 60000);

  it('打ちかけの局から、完結した牌譜を作れる', () => {
    let made = 0;
    selfPlay(7, true, (m) => {
      if (made >= 40 || m.round!.k.events.length % 9 !== 0) return;
      made++;
      const { record, event } = recordForDecision(m);
      expect(event).toBe(m.round!.k.events.length - 1);
      expect(record[0].type).toBe('start_game');
      expect(record[record.length - 1].type).toBe('end_game');
      expect((record[record.length - 1].scores as number[]).reduce((a, b) => a + b, 0)).toBe(100000);
      if (m.kyokus.length) expect(recordForReview(m).count).toBe(m.kyokus.length);
    });
    expect(made).toBeGreaterThan(10);
  }, 60000);
});

describe('半荘の進み方', () => {
  const o = (scores: number[], p: Partial<{ renchan: boolean; noGame: boolean; hora: boolean; kyotaku: number }>) =>
    ({ renchan: false, noGame: false, hora: true, kyotaku: 0, ...p, scores });
  it('子の和了で親が流れ、本場は 0 に戻る', () => {
    const r = nextTable({ round: 0, honba: 2, kyotaku: 1, scores: [25000, 25000, 25000, 25000] }, o([24000, 28000, 24000, 24000], {}));
    expect(r).toEqual({ over: false, next: { round: 1, honba: 0, kyotaku: 0, scores: [24000, 28000, 24000, 24000] } });
  });
  it('親の和了・流局は本場が増える', () => {
    const t = { round: 1, honba: 0, kyotaku: 0, scores: [25000, 25000, 25000, 25000] };
    expect(nextTable(t, o(t.scores, { renchan: true })).next).toMatchObject({ round: 1, honba: 1 });
    expect(nextTable(t, o(t.scores, { hora: false, kyotaku: 2 })).next).toMatchObject({ round: 2, honba: 1, kyotaku: 2 });
    expect(nextTable(t, o(t.scores, { hora: false, renchan: true, noGame: true })).next).toMatchObject({ round: 1, honba: 1 });
  });
  it('0 点未満で終わる(ちょうど 0 点は続く)', () => {
    const t = { round: 2, honba: 0, kyotaku: 0, scores: [25000, 25000, 25000, 25000] };
    expect(nextTable(t, o([50000, 0, 25000, 25000], {})).over).toBe(false);
    expect(nextTable(t, o([50100, -100, 25000, 25000], {})).over).toBe(true);
  });
  it('南4局: トップが 30000 点以上なら終わり、足りなければ西入', () => {
    const t = { round: 7, honba: 0, kyotaku: 0, scores: [25000, 25000, 25000, 25000] };
    expect(nextTable(t, o([31000, 23000, 23000, 23000], {})).over).toBe(true);
    expect(nextTable(t, o([29000, 25000, 23000, 23000], {})).over).toBe(false);
    // 親(席 3)が連荘: 親がトップで 30000 点以上の時だけ終わる
    expect(nextTable(t, o([23000, 23000, 23000, 31000], { renchan: true })).over).toBe(true);
    expect(nextTable(t, o([31000, 23000, 23000, 23000], { renchan: true })).over).toBe(false);
    // 途中流局では終わらない
    expect(nextTable(t, o([23000, 23000, 23000, 31000], { renchan: true, noGame: true, hora: false })).over).toBe(false);
  });
  it('西4局で親が流れたら、点に関係なく終わる', () => {
    const t = { round: 11, honba: 0, kyotaku: 0, scores: [25000, 25000, 25000, 25000] };
    expect(nextTable(t, o([26000, 24000, 25000, 25000], {})).over).toBe(true);
  });
  it('終局の点: 残った供託はトップ(同点は起家に近い方)へ', () => {
    expect(finalScores({ round: 8, honba: 0, kyotaku: 2, scores: [30000, 30000, 20000, 18000] })).toEqual([32000, 30000, 20000, 18000]);
    expect(placement([25000, 30000, 30000, 15000])).toEqual([1, 2, 0, 3]);
  });
});

describe('AI の出力から手を決める', () => {
  const req: Request = {
    seat: 1, kind: 'react',
    actions: [
      { type: 'pon', pai: '5p', consumed: ['5p', '5pr'], mj: 'p505-' },
      { type: 'chi', pai: '5p', consumed: ['3p', '4p'], mj: 'p345-' },
      { type: 'chi', pai: '5p', consumed: ['6p', '7p'], mj: 'p5-67' },
      { type: 'pass' },
    ],
  };
  it('確率が一番高い手を選ぶ。チーは形で見分ける', () => {
    expect(choiceFromJoint(req, [{ type: 'pass', p: 0.2 }, { type: 'chi', consumed: ['6p', '7p'], p: 0.7 }, { type: 'pon', p: 0.1 }], '5p', false)).toMatchObject({ type: 'chi', mj: 'p5-67' });
    expect(choiceFromJoint(req, [{ type: 'pass', p: 0.6 }, { type: 'pon', p: 0.4 }], '5p', false)).toEqual({ type: 'pass' });
  });
  it('今選べない手は飛ばす。1 つも当てはまらなければ null', () => {
    expect(choiceFromJoint(req, [{ type: 'daiminkan', p: 0.9 }, { type: 'pon', p: 0.1 }], '5p', false)).toMatchObject({ type: 'pon' });
    expect(choiceFromJoint(req, [{ type: 'hora', p: 1 }], '5p', false)).toBeNull();
  });
});

describe('山の種', () => {
  const seed = 'a'.repeat(64);
  it('種と局の番号が同じなら同じ山。136 枚ちょうどで、番号や種が違えば別の山', () => {
    const w = seededWall(seed, 0);
    expect(w).toEqual(seededWall(seed, 0));
    expect([...w].sort()).toEqual([...allTiles()].sort());
    expect(w).not.toEqual(seededWall(seed, 1));
    expect(w).not.toEqual(seededWall('b'.repeat(64), 0));
    expect(newSeed()).toMatch(/^[0-9a-f]{64}$/);
    expect(newSeed()).not.toBe(newSeed());
  });

  it('偏りが無い: 赤五萬がどの位置に来るかを 2 万回数えると、136 か所にほぼ均等', () => {
    const n = 20000;
    const count = new Array(136).fill(0);
    for (let i = 0; i < n; i++) count[seededWall(seed, i).indexOf('5mr')]++;
    const expected = n / 136;
    const chi2 = count.reduce((a, c) => a + (c - expected) ** 2 / expected, 0);
    // 自由度 135 のカイ二乗(平均 135・標準偏差 約 16.4)。偏っていれば桁違いに大きくなる
    expect(chi2).toBeGreaterThan(80);
    expect(chi2).toBeLessThan(200);
  }, 60000);

  it('半荘は種から山を作り、終わってから種を保存する。保存した半荘は種と照らして一致する', () => {
    const random = rng(7);
    const m = new Match(['A', 'B', 'C', 'D'], undefined, seed);
    for (let guard = 0; !m.over && guard < 60; guard++) {
      const r = m.startRound();
      for (let step = 0; !r.over && step < 2000; step++) {
        const choices = new Map<number, Action>();
        for (const q of r.requests()) choices.set(q.seat, wildChoice(r, q, random));
        r.act(choices);
      }
      m.finishRound();
      if (!m.over) expect(m.toGame('x', 'd').playSeed).toBeUndefined();
    }
    const game = m.toGame('x', 'd');
    expect(game.playSeed).toBe(seed);
    const checked = verifyWalls(game);
    expect(checked.length).toBe(game.kyokus.length);
    expect(checked.filter((c) => !c.ok)).toEqual([]);
    // 牌譜を 1 枚書き換えると見つかる
    const tampered = structuredClone(game);
    const hand = tampered.kyokus[0].tehais[0];
    hand[0] = hand[0] === 'E' ? 'S' : 'E';
    expect(verifyWalls(tampered)[0].ok).toBe(false);
  }, 60000);
});

describe('Epsilon に渡す牌譜の区切り(トビなしの卓など)', () => {
  const kyokuCount = (rec: Record<string, unknown>[]) => rec.filter((e) => e.type === 'start_kyoku').length;
  it('ふつうに終わった半荘は 1 本のまま(足す局なし)', () => {
    for (const seed of [2, 4, 5]) {
      const game = selfPlay(seed, false).toGame('x', 'd');
      const segs = epsilonSegments(game);
      expect(segs.map((s) => [s.from, s.count])).toEqual([[0, game.kyokus.length]]);
      expect(kyokuCount(segs[0].record)).toBe(game.kyokus.length);
    }
  }, 60000);
  it('途中までの半荘は、終局するまで局を足す', () => {
    const game = selfPlay(4, false).toGame('x', 'd'); // 11 局の半荘
    const segs = epsilonSegments({ ...game, kyokus: game.kyokus.slice(0, 2) });
    expect(segs.map((s) => [s.from, s.count])).toEqual([[0, 2]]);
    expect(kyokuCount(segs[0].record)).toBeGreaterThan(2);
  });
  it('0 点未満のまま続く半荘は、その後を 1 局ずつに区切る', () => {
    const game = selfPlay(4, false).toGame('x', 'd');
    // 席 3 から席 0 へ 40000 点移した形にする(席 3 はずっとマイナス)
    const shift = (s: number[]) => [s[0] + 40000, s[1], s[2], s[3] - 40000];
    const kyokus = game.kyokus.map((k) => ({ ...k, scores: shift(k.scores), ends: k.ends.map((e) => ({ ...e, scores: shift(e.scores) })) }));
    const segs = epsilonSegments({ ...game, kyokus });
    expect(segs.map((s) => [s.from, s.count])).toEqual(kyokus.map((_, i) => [i, 1]));
    for (const s of segs) expect(kyokuCount(s.record)).toBe(1);
  });
});
