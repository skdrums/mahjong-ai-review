import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { buildDivergences, divergenceOf } from '../src/core/divergence';
import { carryEngine, mergeEngine, partialsFromJoint, type JointDecision } from '../src/core/joint';
import { gameFromNagaReport } from '../src/core/naga';
import { buildQueue } from '../src/core/queue';
import { decodeMeld, gameFromTenhouLog, tenhouLogIdFromInput } from '../src/core/tenhou';
import type { Decision } from '../src/core/types';

const read = (name: string) => gunzipSync(readFileSync(new URL(`./fixtures/${name}`, import.meta.url))).toString('utf8');
const naga = gameFromNagaReport(JSON.parse(read('naga-report-1204-1.json.gz')), 'x');
const ID = '2026120412gm-0009-4996-7bf3c6f3';
const tenhou = gameFromTenhouLog(read('tenhou-log-1204-1.xml.gz'), ID);

describe('天鳳の牌譜リンク', () => {
  it('リンクと牌譜 ID を見分ける。NAGA の URL は天鳳として読まない', () => {
    expect(tenhouLogIdFromInput(`https://tenhou.net/0/?log=${ID}&tw=2`)).toBe(ID);
    expect(tenhouLogIdFromInput(`http://tenhou.net/3/?log=${ID}`)).toBe(ID);
    expect(tenhouLogIdFromInput(` ${ID} `)).toBe(ID);
    expect(tenhouLogIdFromInput('https://naga.dmv.nico/htmls/report_viewer.html?report_id=277d10adf436c0efcc3ec0d6f1dc4346e69bdf1824a740297ac7834d4dcc291fv2_2')).toBeNull();
    expect(tenhouLogIdFromInput(`https://naga.dmv.nico/x?haihu=${ID}`)).toBeNull();
    expect(tenhouLogIdFromInput('https://tenhou.net/0/')).toBeNull();
  });

  it('面子のビット列', () => {
    expect(decodeMeld(32079)).toEqual({ type: 'chi', from: 3, called: 54, consumed: [49, 58] });
    expect(decodeMeld(42505)).toEqual({ type: 'pon', from: 1, called: 111, consumed: [109, 110] });
    expect(decodeMeld(42513)).toEqual({ type: 'kakan', from: 1, called: 108, consumed: [109, 110, 111] });
    expect(decodeMeld(30720)).toEqual({ type: 'ankan', from: 0, consumed: [120, 121, 122, 123] });
  });
});

describe('天鳳の牌譜 → 共通形式', () => {
  it('同じ半荘の NAGA のレポートと、局・手順・結果がすべて同じになる', () => {
    expect(tenhou.id).toBe(naga.id);
    expect(tenhou.names).toEqual(naga.names);
    expect(tenhou.date).toBe(naga.date);
    expect(tenhou.finalScores).toEqual(naga.finalScores);
    expect(tenhou.points).toEqual(naga.points);
    expect(tenhou.hanchan).toBe(naga.hanchan);
    expect(tenhou.kyokus).toEqual(naga.kyokus);
  });

  it('AI の評価は空。あとから入れると、NAGA 経由で入れた時と同じ判断になる', () => {
    expect(tenhou.models).toEqual([]);
    expect(tenhou.decisions).toEqual([]);
    expect(tenhou.sources).toEqual({ tenhou: ID });
    expect(buildQueue(tenhou, { seat: 2 })).toEqual([]);
    const joints: JointDecision[] = naga.decisions
      .filter((d) => d.seat === 2 && d.kind === 'dahai')
      .map((d) => ({ kyoku: d.kyoku, event: d.event, seat: 2, options: [{ type: 'dahai' as const, tile: 'C', p: 0.9 }, { type: 'dahai' as const, tile: d.actualTile, p: 0.1 }] }));
    const merged = mergeEngine(tenhou, 'test', [{ model: { id: 'test:a', label: 'A' }, partials: partialsFromJoint(tenhou, joints) }], 's');
    expect(merged.models.map((m) => m.id)).toEqual(['test:a']);
    expect(merged.decisions).toHaveLength(104);
    expect(merged.decisions.map((d) => [d.id, d.actual])).toEqual(naga.decisions.filter((d) => d.seat === 2 && d.kind === 'dahai').map((d) => [d.id, d.actual]));
    // 後から NAGA で取り込み直しても、入れてあった結果を持ち越せる
    const carried = carryEngine(naga, merged, 'test');
    expect(carried.decisions.filter((d) => d.evals['test:a'])).toHaveLength(104);
  });
});

describe('AI 同士の違い', () => {
  const dec = (evals: Record<string, [string, number][]>): Decision => ({
    id: '0:0:0:dahai', kyoku: 0, event: 0, seat: 0, kind: 'dahai', actual: '1m',
    evals: Object.fromEntries(Object.entries(evals).map(([id, o]) => [id, { best: o[0][0], options: o.map(([action, value]) => ({ action, value })), loss: 0, verdict: 'match' as const }])),
  });

  it('互いに相手の手を低く見ている時だけ大きくなる', () => {
    const split = divergenceOf(dec({ a: [['1m', 0.9], ['9p', 0.05]], b: [['9p', 0.8], ['1m', 0.1]] }))!;
    expect(split.score).toBeCloseTo(0.7);
    expect(split.pair).toEqual(['a', 'b']);
    expect(split.picks).toEqual([{ action: '1m', models: ['a'] }, { action: '9p', models: ['b'] }]);
    // 片方が僅差と見ていれば小さい
    expect(divergenceOf(dec({ a: [['1m', 0.9], ['9p', 0.05]], b: [['9p', 0.5], ['1m', 0.45]] }))!.score).toBeCloseTo(0.05);
    // 同じ手なら出さない。AI が 1 つでも出さない
    expect(divergenceOf(dec({ a: [['1m', 0.9]], b: [['1m', 0.6]] }))).toBeNull();
    expect(divergenceOf(dec({ a: [['1m', 0.9]] }))).toBeNull();
  });

  it('3 つ以上なら、いちばん割れている組み合わせで決める。同じ手の AI はまとめる', () => {
    const it3 = divergenceOf(dec({ a: [['1m', 0.9], ['9p', 0.05]], b: [['9p', 0.8], ['1m', 0.1]], c: [['1m', 0.55], ['9p', 0.4]] }))!;
    expect(it3.score).toBeCloseTo(0.7);
    expect(it3.picks).toEqual([{ action: '1m', models: ['a', 'c'] }, { action: '9p', models: ['b'] }]);
  });

  it('実データ(NAGA の 2 タイプ): 割れ具合の大きい順、席で絞れる', () => {
    const all = buildDivergences(naga);
    const mine = buildDivergences(naga, { seat: 2 });
    expect(all.length).toBeGreaterThan(mine.length);
    expect(mine.every((x) => x.decision.seat === 2 && x.score >= 0.5)).toBe(true);
    expect(all.map((x) => x.score)).toEqual([...all.map((x) => x.score)].sort((a, b) => b - a));
    expect(buildDivergences(tenhou)).toEqual([]);
  });
});
