import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { gokujanMatchesGame, gokujanTaskIdFromInput, partialsFromGokujanReview } from '../src/core/gokujan';
import { gameToMjai } from '../src/core/mjai';
import { gameFromNagaReport } from '../src/core/naga';
import type { Decision, Game } from '../src/core/types';

const rep = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/naga-report-1204-1.json.gz', import.meta.url))).toString('utf8'));
const game = gameFromNagaReport(rep, 'x');
const BAKAZE = ['E', 'S', 'W', 'N'];

/* eslint-disable @typescript-eslint/no-explicit-any */
/** 極雀の検討結果の形の文書を、判断 1 つぶんだけ作る */
function docFor(g: Game, d: Decision, entry: Record<string, unknown>, more: Record<string, unknown>[] = []): any {
  const k = g.kyokus[d.kyoku];
  const cause = k.events[d.event] as any;
  return {
    player_id: d.seat,
    mjai_log: gameToMjai(g),
    review: {
      kyokus: [{
        kyoku: BAKAZE.indexOf(k.bakaze) * 4 + k.kyoku - 1,
        honba: k.honba,
        entries: [{ junme: 1, last_actor: cause.actor, tile: cause.pai, at_self_chi_pon: cause.type !== 'tsumo', at_self_riichi: false, at_opponent_kakan: false, ...entry }, ...more],
      }],
    },
  };
}
const dahai = (pai: string, prob: number) => ({ action: { type: 'dahai', pai }, prob });

// ツモの後の打牌で、赤でも字牌の中でもないもの(下で「中」と「5m」を別の選択肢に使う)
const own = game.decisions.find((d) => d.kind === 'dahai' && game.kyokus[d.kyoku].events[d.event].type === 'tsumo' && !['C', '5m'].includes(d.actual))!;

describe('極雀の検討ページのリンク', () => {
  it('リンクから ID を取る', () => {
    expect(gokujanTaskIdFromInput('https://gokujan.com/review/ca54d3a4a9467090?kyoku=0&turn=1&entry=0')).toBe('ca54d3a4a9467090');
    expect(gokujanTaskIdFromInput(' gokujan.com/review/ca54d3a4a9467090 ')).toBe('ca54d3a4a9467090');
    expect(gokujanTaskIdFromInput('https://gokujan.com/docs')).toBeNull();
    expect(gokujanTaskIdFromInput('https://example.com/review/ca54d3a4a9467090')).toBeNull();
    expect(gokujanTaskIdFromInput('ca54d3a4a9467090')).toBeNull();
  });
});

describe('極雀の検討結果 → 判断', () => {
  it('配牌とドラ表示牌が同じ半荘だけを、同じ対局とみなす', () => {
    const doc = { mjai_log: gameToMjai(game) };
    expect(gokujanMatchesGame(doc, game)).toBe(true);
    const other = { ...game, kyokus: game.kyokus.map((k, i) => (i ? k : { ...k, tehais: [k.tehais[1], k.tehais[0], k.tehais[2], k.tehais[3]] })) };
    expect(gokujanMatchesGame(doc, other)).toBe(false);
    expect(gokujanMatchesGame(doc, { ...game, kyokus: game.kyokus.slice(1) })).toBe(false);
  });

  it('判断の位置は牌譜の手順から決め、不一致の重さは極雀の判定から決める', () => {
    const details = [dahai('C', 0.14), dahai(own.actualTile!, 0.13)];
    const of = (bucket: string) => partialsFromGokujanReview(docFor(game, own, { details, grade_bucket: bucket }), game).find((p) => p.kind === 'dahai')!;
    const miss = of('mistake');
    expect(miss.id).toBe(own.id);
    expect(miss.actual).toBe(own.actual);
    expect(miss.eval.best).toBe('C');
    // 値の差は 0.01 しか無いが、極雀が mistake とした手は不一致
    expect(miss.eval.verdict).toBe('miss');
    expect(miss.eval.loss).toBeGreaterThanOrEqual(0.2);
    expect(of('good').eval.verdict).toBe('close');
    expect(of('blunder').eval.verdict).toBe('bad');
  });

  it('赤と通常の 5 は足さずに、大きい方を取る', () => {
    const details = [dahai(own.actualTile!, 0.13), dahai('5m', 0.07), dahai('5mr', 0.07)];
    const p = partialsFromGokujanReview(docFor(game, own, { details, grade_bucket: 'best' }), game).find((x) => x.kind === 'dahai')!;
    expect(p.eval.verdict).toBe('match');
    expect(p.eval.options.find((o) => o.action === '5m')!.value).toBeCloseTo(0.07);
  });

  it('立直は、打牌 1 枚ずつと並んだ値のうち最大の手と比べる', () => {
    const d = game.decisions.find((x) => x.kind === 'reach' && x.actual === 'dama')!;
    const tile = game.decisions.find((x) => x.id === d.id.replace(/reach$/, 'dahai'))!.actualTile!;
    const reach = { action: { type: 'reach' }, prob: 0.16, reach_discards: [{ tile: 'C', prob: 1 }] };
    const parts = partialsFromGokujanReview(docFor(game, d, { details: [reach, dahai(tile, 0.14), dahai('P', 0.1)], grade_bucket: 'mistake' }), game);
    const r = parts.find((p) => p.kind === 'reach')!;
    // 立直 0.16 は全体の 2 割に満たないが、どの打牌よりも大きいので最善は立直
    expect(r.eval.best).toBe('reach');
    expect(r.eval.verdict).toBe('miss');
    expect(r.eval.options.find((o) => o.action === 'reach')!.value).toBeCloseTo(0.16 / 0.3);
    // 立直が最善なので、打牌の最善は宣言牌
    expect(parts.find((p) => p.kind === 'dahai')!.eval.best).toBe('C');

    // 立直が最善でなければ、立直の分は打牌に足さない
    const weak = { ...reach, prob: 0.12 };
    const parts2 = partialsFromGokujanReview(docFor(game, d, { details: [dahai(tile, 0.14), weak, dahai('C', 0.1)], grade_bucket: 'best' }), game);
    expect(parts2.find((p) => p.kind === 'reach')!.eval.verdict).toBe('match');
    expect(parts2.find((p) => p.kind === 'dahai')!.eval.verdict).toBe('match');
  });

  it('牌譜の手順と合わない検討結果は取り込まない', () => {
    const doc = docFor(game, own, { details: [dahai('C', 1)], tile: '?' });
    expect(() => partialsFromGokujanReview(doc, game)).toThrow(/手順が合いません/);
  });
});
