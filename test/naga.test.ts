import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { gameFromNagaReport, nagaReportIdFromUrl } from '../src/core/naga';
import { buildQueue, selfSeatOf } from '../src/core/queue';

const REPORT_ID = '277d10adf436c0efcc3ec0d6f1dc4346e69bdf1824a740297ac7834d4dcc291fv2_2';
const rep = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/naga-report-1204-1.json.gz', import.meta.url))).toString('utf8'));
const game = gameFromNagaReport(rep, REPORT_ID);
const seat = selfSeatOf(game.names, 'skdrums');

function count(kind: string, model: string, pred: (v: string) => boolean) {
  return game.decisions.filter((d) => d.seat === seat && d.kind === kind && d.evals[model] && pred(d.evals[model].verdict)).length;
}

describe('NAGA レポートの取り込み', () => {
  it('URL からレポート ID を取り出す', () => {
    expect(nagaReportIdFromUrl(`https://naga.dmv.nico/htmls/report_viewer.html?report_id=${REPORT_ID}&tw=2`)).toBe(REPORT_ID);
    expect(nagaReportIdFromUrl(`https://naga.dmv.nico/reports/${REPORT_ID}.json`)).toBe(REPORT_ID);
    expect(nagaReportIdFromUrl(REPORT_ID)).toBe(REPORT_ID);
    expect(nagaReportIdFromUrl('https://example.com/')).toBeNull();
  });

  it('半荘の基本情報', () => {
    expect(game.id).toBe('2026120412gm-0009-4996-7bf3c6f3');
    expect(game.date).toBe('2026-12-04 12');
    expect(game.kyokus).toHaveLength(8);
    expect(seat).toBe(2);
    expect(game.finalScores[seat]).toBe(49900);
    expect(game.models.map((m) => m.id)).toEqual(['naga:ニシキ', 'naga:ウロボロス']);
  });

  // スプシ「NAGA対戦管理」(NAGA 公式の対局レポートと一致を確認済み)の値と同じになること
  it('打牌の不一致・悪手の数がスプシと一致する', () => {
    const notMatch = (v: string) => v !== 'match';
    expect(game.decisions.filter((d) => d.seat === seat && d.kind === 'dahai')).toHaveLength(104);
    expect(count('dahai', 'naga:ニシキ', notMatch)).toBe(24);
    expect(count('dahai', 'naga:ニシキ', (v) => v === 'bad')).toBe(8);
    expect(count('dahai', 'naga:ウロボロス', notMatch)).toBe(29);
    expect(count('dahai', 'naga:ウロボロス', (v) => v === 'bad')).toBe(23);
  });

  it('立直判断の数がスプシと一致する', () => {
    expect(game.decisions.filter((d) => d.seat === seat && d.kind === 'reach')).toHaveLength(8);
    expect(count('reach', 'naga:ニシキ', (v) => v !== 'match')).toBe(1);
    expect(count('reach', 'naga:ウロボロス', (v) => v !== 'match')).toBe(1);
  });

  it('イベントの index が局の手順を指している', () => {
    for (const d of game.decisions) {
      const ev = game.kyokus[d.kyoku].events[d.event];
      expect(ev).toBeTruthy();
      if (d.kind === 'call') expect(ev.type).toBe('dahai');
      else expect(['tsumo', 'chi', 'pon']).toContain(ev.type);
    }
  });

  it('反省キューは段の順に並ぶ', () => {
    const q = buildQueue(game, { seat });
    expect(q.length).toBeGreaterThan(0);
    const order = q.map((x) => 'SABC'.indexOf(x.tier));
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(q.every((x) => x.tier !== 'C')).toBe(true);
  });
});
