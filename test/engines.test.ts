import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { displayProbabilities, epsilonAction, jointFromEpsilonResult } from '../src/core/epsilon';
import { carryEngine, chiKey, mergeEngine, ownActual, partialsFromJoint, reactionActual, splitJoint, type JointDecision } from '../src/core/joint';
import { miaiQueryPoints, optionsFromMiaiAction } from '../src/core/miai';
import { gameToMjai, kyokuEvent, startKyokuEvent } from '../src/core/mjai';
import { gameFromNagaReport } from '../src/core/naga';
import { buildQueue } from '../src/core/queue';

const rep = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/naga-report-1204-1.json.gz', import.meta.url))).toString('utf8'));
const game = gameFromNagaReport(rep, 'x');
const SEAT = 2;

describe('牌譜から読む「実際の手」', () => {
  it('NAGA のレポートから読んだ実際の手と同じになる', () => {
    for (const d of game.decisions) {
      const k = game.kyokus[d.kyoku];
      if (d.kind === 'call') {
        expect(reactionActual(k, d.event, d.seat), d.id).toBe(d.actual);
        continue;
      }
      const a = ownActual(k, d.event, d.seat);
      expect(a, d.id).not.toBeNull();
      if (d.kind === 'dahai') expect(a && 'tile' in a ? a.tile : null, d.id).toBe(d.actualTile);
      if (d.kind === 'reach') expect(a?.type === 'reach' ? 'reach' : 'dama', d.id).toBe(d.actual);
      if (d.kind === 'kan') expect(a?.type === 'ankan' || a?.type === 'kakan' ? a.type : 'nokan', d.id).toBe(d.actual);
    }
  });

  it('チーの形', () => {
    expect(chiKey('5p', ['3p', '4p'])).toBe('chi_high');
    expect(chiKey('5p', ['4p', '6p'])).toBe('chi_mid');
    expect(chiKey('5p', ['6p', '7p'])).toBe('chi_low');
    expect(chiKey('5pr', ['4p', '5pr', '6p'])).toBe('chi_mid');
  });
});

describe('全選択肢の確率 → 判断', () => {
  const dahai = game.decisions.find((d) => d.seat === SEAT && d.kind === 'dahai')!;

  it('打牌は種類ごとに足す(赤・ツモ切り・立直の打牌をまとめる)', () => {
    const j: JointDecision = {
      kyoku: dahai.kyoku, event: dahai.event, seat: SEAT,
      options: [
        { type: 'dahai', tile: dahai.actualTile, p: 0.2 },
        { type: 'dahai', tile: 'C', p: 0.5 },
        { type: 'reach', tile: 'C', p: 0.3 },
      ],
    };
    const parts = splitJoint(game, j);
    const d = parts.find((p) => p.kind === 'dahai')!;
    expect(d.id).toBe(dahai.id);
    expect(d.actual).toBe(dahai.actual);
    expect(d.eval.best).toBe('C');
    expect(d.eval.options[0]).toEqual({ action: 'C', value: 0.8 });
    expect(d.eval.verdict).toBe('miss');
    const r = parts.find((p) => p.kind === 'reach')!;
    expect(r.actual).toBe('dama');
    expect(r.eval.options.find((o) => o.action === 'reach')!.value).toBeCloseTo(0.3);
  });

  it('最善が和了・槓の局面は打牌として比べない', () => {
    const j: JointDecision = { kyoku: dahai.kyoku, event: dahai.event, seat: SEAT, options: [{ type: 'hora', p: 0.9 }, { type: 'dahai', tile: 'C', p: 0.1 }] };
    expect(splitJoint(game, j).some((p) => p.kind === 'dahai')).toBe(false);
  });

  it('鳴きはスルー・チー・ポンに分ける。ロンできる場面は出さない', () => {
    const call = game.decisions.find((d) => d.seat === SEAT && d.kind === 'call')!;
    const j: JointDecision = { kyoku: call.kyoku, event: call.event, seat: SEAT, options: [{ type: 'pass', p: 0.3 }, { type: 'pon', p: 0.7 }] };
    const [p] = splitJoint(game, j);
    expect(p.id).toBe(call.id);
    expect(p.actual).toBe(call.actual);
    expect(p.eval.best).toBe('pon');
    expect(splitJoint(game, { ...j, options: [...j.options, { type: 'hora', p: 0.1 }] })).toEqual([]);
  });

  it('結果を入れると AI が増え、入れ直すと置き換わる。他の AI の結果は残る', () => {
    const joints: JointDecision[] = game.decisions
      .filter((d) => d.seat === SEAT && d.kind === 'dahai')
      .map((d) => ({ kyoku: d.kyoku, event: d.event, seat: SEAT, options: [{ type: 'dahai' as const, tile: d.actualTile, p: 1 }] }));
    const merged = mergeEngine(game, 'test', [{ model: { id: 'test:a', label: 'A' }, partials: partialsFromJoint(game, joints) }], 'src1');
    expect(merged.models.map((m) => m.id)).toEqual(['naga:ニシキ', 'naga:ウロボロス', 'test:a']);
    expect(merged.decisions.filter((d) => d.evals['test:a'])).toHaveLength(joints.length);
    expect(merged.decisions.every((d) => !d.evals['test:a'] || d.evals['test:a'].verdict === 'match')).toBe(true);
    expect(merged.decisions.filter((d) => d.evals['naga:ニシキ'])).toHaveLength(game.decisions.filter((d) => d.evals['naga:ニシキ']).length);
    // 全部一致の AI が 1 つ入ると、S(全 AI と不一致)は無くなる
    expect(buildQueue(merged, { seat: SEAT }).some((x) => x.tier === 'S' && x.decision.kind === 'dahai')).toBe(false);
    const again = mergeEngine(merged, 'test', [{ model: { id: 'test:b', label: 'B' }, partials: [] }], 'src2');
    expect(again.models.map((m) => m.id)).toEqual(['naga:ニシキ', 'naga:ウロボロス', 'test:b']);
    expect(again.decisions.some((d) => d.evals['test:a'])).toBe(false);
    expect(carryEngine(game, merged, 'test').models).toHaveLength(3);
  });
});

describe('mjai への書き出し', () => {
  it('半荘まるごと: start_game で始まり end_game で終わる。局ごとに start_kyoku と end_kyoku', () => {
    const ev = gameToMjai(game);
    expect(ev[0].type).toBe('start_game');
    expect(ev[ev.length - 1].type).toBe('end_game');
    expect(ev.filter((e) => e.type === 'start_kyoku')).toHaveLength(8);
    expect(ev.filter((e) => e.type === 'end_kyoku')).toHaveLength(8);
    expect(ev.filter((e) => e.type === 'hora' || e.type === 'ryukyoku')).toHaveLength(8);
  });

  it('席の視点では、他家の配牌とツモを伏せる', () => {
    const k = game.kyokus[0];
    const start = startKyokuEvent(k, SEAT) as { tehais: string[][] };
    expect(start.tehais[SEAT]).toEqual(k.tehais[SEAT]);
    expect(start.tehais[0].every((t) => t === '?')).toBe(true);
    const other = k.events.findIndex((e) => e.type === 'tsumo' && e.actor !== SEAT);
    const mine = k.events.findIndex((e) => e.type === 'tsumo' && e.actor === SEAT);
    expect(kyokuEvent(k, other, SEAT).pai).toBe('?');
    expect(kyokuEvent(k, mine, SEAT).pai).not.toBe('?');
  });
});

describe('Epsilon の解析結果', () => {
  it('行動 ID', () => {
    expect(epsilonAction(0)).toEqual({ type: 'dahai', tile: '1m' });
    expect(epsilonAction(33)).toEqual({ type: 'dahai', tile: 'C' });
    expect(epsilonAction(34)).toEqual({ type: 'dahai', tile: '1m' }); // ツモ切り
    expect(epsilonAction(68)).toEqual({ type: 'dahai', tile: '5mr' });
    expect(epsilonAction(73)).toEqual({ type: 'dahai', tile: '5sr' });
    expect(epsilonAction(74, ['3p', '4p', '5p']).type).toBe('chi');
    expect(epsilonAction(155).type).toBe('pon');
    expect(epsilonAction(294)).toEqual({ type: 'reach', tile: '1m' });
    expect(epsilonAction(368).type).toBe('hora');
    expect(epsilonAction(370).type).toBe('pass');
    expect(() => epsilonAction(373)).toThrow();
  });

  it('損失から確率を作る', () => {
    const p = displayProbabilities([0, 0.1, 1], 0.1);
    expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
    expect(p[0] / p[1]).toBeCloseTo(Math.E);
    expect(displayProbabilities([0.7, 0.3], undefined)).toEqual([0.7, 0.3]);
  });

  it('判断の位置を局の手順の index に直す', () => {
    const k = game.kyokus[1];
    const d = game.decisions.find((x) => x.kyoku === 1 && x.seat === SEAT && x.kind === 'dahai')!;
    // 2局目。start_kyoku が牌譜の 200 番目のイベントだとする
    const steps: unknown[] = [{ event: 'start_kyoku' }];
    k.events.forEach((e, i) => {
      steps.push({ event: e.type, actor: 'actor' in e ? e.actor : undefined });
      if (i === d.event) steps.push({ seat: SEAT, candidates: [[33, 0], [0, 0.2]], chosen: 1 });
    });
    const doc = { format: 7, temperature: 0.1, model: { displayName: 'Epsilon-Prism' }, rounds: [{ firstEvent: 1, steps: [{ event: 'start_kyoku' }] }, { firstEvent: 200, steps }] };
    const joints = jointFromEpsilonResult(doc);
    expect(joints).toHaveLength(1);
    expect(joints[0]).toMatchObject({ kyoku: 1, event: d.event, seat: SEAT });
    expect(joints[0].options.map((o) => o.tile)).toEqual(['C', '1m']);
    expect(joints[0].options[0].p).toBeGreaterThan(joints[0].options[1].p);
    expect(() => jointFromEpsilonResult({ format: 6, rounds: [] })).toThrow();
  });
});

describe('miai', () => {
  it('問い合わせる局面: 自分の打牌判断の局面を全部含む', () => {
    const total = game.kyokus.reduce((a, k) => a + miaiQueryPoints(k, SEAT).length, 0);
    expect(total).toBe(132);
    for (const d of game.decisions.filter((x) => x.seat === SEAT)) {
      expect(miaiQueryPoints(game.kyokus[d.kyoku], SEAT), d.id).toContain(d.event);
    }
  });

  it('答えの選択肢を読む(立直は宣言牌の内訳で分ける)', () => {
    const opts = optionsFromMiaiAction({
      type: 'reach',
      meta: {
        options: [
          { action: { type: 'reach', actor: 2 }, p: 0.8 },
          { action: { type: 'dahai', actor: 2, pai: '5s', tsumogiri: false }, p: 0.2 },
        ],
        riichi_discards: [
          { action: { type: 'dahai', actor: 2, pai: '5s', tsumogiri: false }, p: 0.75 },
          { action: { type: 'dahai', actor: 2, pai: '9m', tsumogiri: false }, p: 0.25 },
        ],
      },
    });
    expect(opts).toHaveLength(3);
    expect(opts[0].type).toBe('reach');
    expect(opts[0].tile).toBe('5s');
    expect(opts[0].p).toBeCloseTo(0.6);
    expect(opts[1].p).toBeCloseTo(0.2);
    expect(optionsFromMiaiAction({ type: 'none', meta: { options: [], riichi_discards: [] } })).toEqual([]);
    expect(optionsFromMiaiAction({ type: 'none', meta: { options: [{ action: { type: 'none' }, p: 0.9 }, { action: { type: 'pon', actor: 2, consumed: ['E', 'E'] }, p: 0.1 }] } }).map((o) => o.type)).toEqual(['pass', 'pon']);
  });
});
