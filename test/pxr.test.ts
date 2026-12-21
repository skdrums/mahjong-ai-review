import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { partialsFromJoint } from '../src/core/joint';
import { gameFromNagaReport } from '../src/core/naga';
import { jointsFromPxr, optionsFromPxr, pxrModelId, pxrModelLabel } from '../src/core/pxr';

const rep = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/naga-report-1204-1.json.gz', import.meta.url))).toString('utf8'));
const game = gameFromNagaReport(rep, 'x');

describe('pxr の答え → 局面ごとの確率', () => {
  it('合法手(mjai の形)を選択肢にする。立直は宣言牌ごと', () => {
    const options = optionsFromPxr([
      { move: { type: 'dahai', pai: '5mr', tsumogiri: false }, p: 0.5 },
      { move: { type: 'reach', pai: '9m', tsumogiri: true }, p: 0.2 },
      { move: { type: 'chi', pai: '9s', consumed: ['7s', '8s'] }, p: 0.1 },
      { move: { type: 'pon', pai: 'W', consumed: ['W', 'W'] }, p: 0.05 },
      { move: { type: 'ankan', consumed: ['3p', '3p', '3p', '3p'] }, p: 0.05 },
      { move: { type: 'none' }, p: 0.04 },
      { move: { type: 'hora' }, p: 0.03 },
      { move: { type: 'ryukyoku' }, p: 0.03 },
    ]);
    expect(options).toEqual([
      { type: 'dahai', tile: '5mr', p: 0.5 },
      { type: 'reach', tile: '9m', p: 0.2 },
      { type: 'chi', consumed: ['7s', '8s'], p: 0.1 },
      { type: 'pon', p: 0.05 },
      { type: 'ankan', p: 0.05 },
      { type: 'pass', p: 0.04 },
      { type: 'hora', p: 0.03 },
      { type: 'other', p: 0.03 },
    ]);
  });

  it('at(start_kyoku を 0 と数えた位置)を、こちらのイベントの位置に直して判断に入る', () => {
    const d = game.decisions.find((x) => x.kind === 'dahai')!;
    const joints = jointsFromPxr([
      { kyoku: d.kyoku, at: d.event + 1, seat: d.seat, options: [{ move: { type: 'dahai', pai: d.actualTile }, p: 0.7 }, { move: { type: 'dahai', pai: d.actualTile === 'C' ? 'F' : 'C' }, p: 0.3 }] },
      { kyoku: 0, at: 0, seat: 0, options: [{ move: { type: 'dahai', pai: 'C' }, p: 1 }] }, // 位置が取れないものは捨てる
      { kyoku: 0, at: 3, seat: 0, options: [] },
    ]);
    expect(joints).toHaveLength(1);
    const parts = partialsFromJoint(game, joints);
    expect(parts.map((p) => p.id)).toEqual([d.id]);
    expect(parts[0].actual).toBe(d.actual);
    expect(parts[0].eval.verdict).toBe('match');
  });

  it('モデルの ID と表示名', () => {
    expect(pxrModelId('pxr_7M_v1.2')).toBe('pxr:pxr_7M_v1.2');
    expect(pxrModelLabel('pxr_7M_v1.2')).toBe('pxr 7M v1.2');
  });
});
