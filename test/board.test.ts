import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { boardAt } from '../src/core/board';
import { gameFromNagaReport } from '../src/core/naga';

const rep = JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/naga-report-1204-1.json.gz', import.meta.url))).toString('utf8'));
const game = gameFromNagaReport(rep, 'x');

describe('盤面の再生', () => {
  it('配牌は13枚ずつ・山は70枚', () => {
    const b = boardAt(game.kyokus[0], -1);
    expect(b.hands.map((h) => h.length)).toEqual([13, 13, 13, 13]);
    expect(b.left).toBe(70);
    expect(b.scores).toEqual([25000, 25000, 25000, 25000]);
  });

  it('どの手順でも、手牌 + ツモ + 副露×3 が 13 か 14 枚', () => {
    for (const k of game.kyokus) {
      for (let e = -1; e < k.events.length; e++) {
        const b = boardAt(k, e);
        for (let s = 0; s < 4; s++) {
          const n = b.hands[s].length + (b.tsumo[s] ? 1 : 0) + b.melds[s].length * 3;
          expect([13, 14]).toContain(n);
        }
      }
    }
  });

  it('局の終わりの山の残りと持ち点がレポートと合う', () => {
    game.kyokus.forEach((k, i) => {
      const b = boardAt(k, k.events.length - 1);
      const last = rep.pred[i][rep.pred[i].length - 1].info.msg;
      expect(b.left).toBe(last.left_hai_num);
      const end = k.ends[k.ends.length - 1];
      const sum = b.scores.map((v, s) => v + k.ends.reduce((a, x) => a + x.deltas[s], 0));
      // 和了者はリーチ棒(供託)を受け取るので deltas に含まれている
      expect(sum).toEqual(end.scores);
    });
  });

  it('自分の打牌判断の局面では、切った牌が手の中にある', () => {
    for (const d of game.decisions.filter((x) => x.kind === 'dahai')) {
      const b = boardAt(game.kyokus[d.kyoku], d.event);
      const all = [...b.hands[d.seat], ...(b.tsumo[d.seat] ? [b.tsumo[d.seat]] : [])];
      expect(all).toContain(d.actualTile);
    }
  });
});
