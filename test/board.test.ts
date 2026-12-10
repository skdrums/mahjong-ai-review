import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { boardAt, junTarget } from '../src/core/board';
import { gameFromNagaReport } from '../src/core/naga';
import { doraOf } from '../src/core/tiles';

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

describe('一巡送り(Shift+← →)', () => {
  const k = game.kyokus[0];
  const last = k.events.length - 1;
  it('進む: どの席でも、止まる所はその席が 14 枚持っている切り番。最後は局の端、端からは null', () => {
    for (let seat = 0; seat < 4; seat++) {
      let i = -1;
      let stops = 0;
      for (;;) {
        const t = junTarget(k, i, 1, seat);
        if (t === null) break;
        expect(t).toBeGreaterThan(i);
        if (t < last || ['tsumo', 'chi', 'pon'].includes(k.events[t].type)) {
          const e = k.events[t];
          if ('actor' in e && e.actor === seat && ['tsumo', 'chi', 'pon'].includes(e.type)) {
            const b = boardAt(k, t);
            expect(b.hands[seat].length + (b.tsumo[seat] ? 1 : 0) + b.melds[seat].length * 3).toBe(14);
            stops++;
          }
        }
        i = t;
      }
      expect(i).toBe(last);
      expect(stops).toBeGreaterThan(3);
    }
  });
  it('戻る: 進んだ時と同じ所を逆にたどって配牌(-1)に着き、そこからは null', () => {
    const forward: number[] = [];
    for (let i = -1; ;) { const t = junTarget(k, i, 1, 0); if (t === null) break; forward.push(t); i = t; }
    const back: number[] = [];
    for (let i = last; ;) { const t = junTarget(k, i, -1, 0); if (t === null) break; back.push(t); i = t; }
    expect(back[back.length - 1]).toBe(-1);
    expect(back.slice(0, -1).reverse()).toEqual(forward.filter((t) => t < last || back.includes(t)).filter((t) => t !== last));
    expect(junTarget(k, -1, -1, 0)).toBeNull();
  });
});

describe('ドラ表示牌 → ドラ', () => {
  it('数牌は次の数、9 は 1 に戻る。赤 5 が表示牌なら 6', () => {
    expect(['1m', '9m', '4p', '5sr', '9s'].map(doraOf)).toEqual(['2m', '1m', '5p', '6s', '1s']);
  });
  it('風牌は東南西北、三元牌は白發中で回る', () => {
    expect(['E', 'S', 'W', 'N', 'P', 'F', 'C'].map(doraOf)).toEqual(['S', 'W', 'N', 'E', 'F', 'C', 'P']);
  });
});
