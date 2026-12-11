import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { gameFromNagaReport } from '../src/core/naga';
import { shantenOf } from '../src/core/shanten';
import { BASE_METRICS, allMetrics, columnsOf, formatMetric, metricValue, modelKey, seatStats, tendencies, totalColumns, type GameStats } from '../src/core/stats';
import { gameFromTenhouLog } from '../src/core/tenhou';
import { idx34 } from '../src/core/tiles';
import { localTenhouLog } from './localFixture';

const read = (name: string) => gunzipSync(readFileSync(new URL(`./fixtures/${name}`, import.meta.url))).toString('utf8');
const naga = gameFromNagaReport(JSON.parse(read('naga-report-1204-1.json.gz')), 'x');
const xml = localTenhouLog();
const S = seatStats(naga);
const me = S[2];
const hand = (tiles: string) => { const c = new Array(34).fill(0); for (const t of tiles.split(' ')) c[idx34(t)]++; return c; };

describe('向聴数', () => {
  it('和了形 -1、聴牌 0、七対子・国士も見る', () => {
    expect(shantenOf(hand('1m 2m 3m 4p 5p 6p 7s 8s 9s E E E P P'), 0)).toBe(-1);
    expect(shantenOf(hand('1m 2m 3m 4p 5p 6p 7s 8s 9s E E E P'), 0)).toBe(0);
    expect(shantenOf(hand('1m 1m 3m 3m 5p 5p 7p 7p 9s 9s E E P'), 0)).toBe(0);
    expect(shantenOf(hand('1m 9m 1p 9p 1s 9s E S W N P F C'), 0)).toBe(0);
    expect(shantenOf(hand('1m 2m 3m 5p'), 3)).toBe(0);
  });
});

describe('回数(スプシ「NAGA対戦管理」の対局データと同じ値になる)', () => {
  it('自分の席', () => {
    expect(me).toMatchObject({
      n: 1, kyoku: 8, oyaKyoku: 2, rankSum: 1, r1: 1, scoreSum: 59.9, finalSum: 49900, income: 24900,
      hora: 4, horaTsumo: 1, horaPoint: 40600, horaJun: 54, horaRiichi: 3, horaFuro: 1, ippatsu: 1,
      hoju: 2, hojuPoint: 11000, hojuFuro: 2,
      riichi: 3, riichiJun: 29, riichiFirst: 2, riichiOikake: 1, riichiHora: 3, riichiIncome: 35600, riichiGood: 1,
      furoKyoku: 4, furoCount: 5, furoHora: 1, furoHoju: 2, furoIncome: -8000,
      ryukyoku: 1, ryukyokuTenpai: 1, hiTsumo: 1, hiTsumoPoint: 2700,
      haipaiShanten: 28, shantenKyoku: 8, tenpaiKyoku: 7, tenpaiJun: 77, tenpaiJunN: 7, tenpaiGood: 2,
    });
    for (const key of ['r2', 'r3', 'r4', 'tobi', 'horaDama', 'uraHit', 'hojuRiichi', 'hojuMenzen', 'riichiHoju']) expect(me[key] ?? 0, key).toBe(0);
  });

  it('AI との比較', () => {
    const v = (model: string, f: string) => me[modelKey(`naga:${model}`, f)] ?? 0;
    expect([v('ニシキ', 'dec'), v('ニシキ', 'miss'), v('ニシキ', 'bad')]).toEqual([104, 24, 8]);
    expect(v('ニシキ', 'nr')).toBeCloseTo(11.4242, 3);
    expect([v('ニシキ', 'rOpp'), v('ニシキ', 'rMiss'), v('ニシキ', 'hOpp'), v('ニシキ', 'hMiss')]).toEqual([8, 1, 28, 4]);
    expect([v('ウロボロス', 'dec'), v('ウロボロス', 'miss'), v('ウロボロス', 'bad')]).toEqual([104, 29, 23]);
    expect(v('ウロボロス', 'nr')).toBeCloseTo(23.4115, 3);
  });

  it.skipIf(!xml)('天鳳の牌譜から作っても、卓の回数は同じ(AI の分だけ無い。牌譜は手元に置いた時だけ)', () => {
    const T = seatStats(gameFromTenhouLog(xml!, naga.id));
    for (let seat = 0; seat < 4; seat++) {
      const base = Object.fromEntries(Object.entries(S[seat]).filter(([k]) => !k.startsWith('M|')));
      expect(T[seat]).toEqual(base);
    }
  });
});

describe('指標とまとめ方', () => {
  const gs: GameStats = { id: naga.id, date: naga.date, names: naga.names, selfSeat: 2, seats: S };

  it('スプシの値と同じ', () => {
    const val = (key: string, s = me) => { const m = allMetrics(naga.models).find((x) => x.key === key)!; return formatMetric(m, metricValue(m, s)); };
    expect(val('horaRate')).toBe('50.0%');
    expect(val('income')).toBe('3,113');
    expect(val('horaPoint')).toBe('10,150');
    expect(val('furoRate')).toBe('50.0%');
    expect(val('furoCount')).toBe('1.25');
    expect(val('riichiRate')).toBe('37.5%');
    expect(val('haipaiShanten')).toBe('3.50');
    expect(val('tenpaiJun')).toBe('11.0');
    expect(val('match|naga:ニシキ')).toBe('76.9%');
    expect(val('bad|naga:ウロボロス')).toBe('22.1%');
    expect(val('sim|naga:ニシキ')).toBe('89.0');
    expect(val('reachMatch|naga:ニシキ')).toBe('87.5%');
    expect(val('callMatch|naga:ニシキ')).toBe('85.7%');
    expect(val('hojuRiichiShare')).toBe('0.0%');
    expect(val('ippatsu', {})).toBe('—');
    const opp = columnsOf(gs, false).naga;
    expect(val('furoRate', opp)).toBe('45.8%');
    expect(val('horaRate', opp)).toBe('12.5%');
    expect(val('avgRank', opp)).toBe('3.00');
  });

  it('相手は NAGA / 人間にまとめる。名前ごとにも分けられる', () => {
    expect(Object.keys(columnsOf(gs, false)).sort()).toEqual(['naga', 'self']);
    expect(Object.keys(columnsOf(gs, true)).sort()).toEqual(['name:◯NAGA04', 'name:◯NAGA07', 'name:◯NAGA10', 'self']);
    const two = totalColumns([gs, gs], false);
    expect(two.self.kyoku).toBe(16);
    expect(two.naga.n).toBe(6);
    expect(new Set(BASE_METRICS.map((m) => m.key)).size).toBe(BASE_METRICS.length);
  });

  it('AI の打ち筋: 同じ場面で AI が立直する・鳴く割合と自分の実際', () => {
    const [nishiki] = tendencies(me, naga.models);
    expect(nishiki.reachOpp).toBe(8);
    expect(nishiki.callOpp).toBe(28);
    for (const r of [nishiki.reachAi, nishiki.reachMe, nishiki.callAi, nishiki.callMe]) { expect(r).toBeGreaterThanOrEqual(0); expect(r).toBeLessThanOrEqual(1); }
    expect(tendencies(undefined, naga.models)[0].reachAi).toBeNull();
  });
});
