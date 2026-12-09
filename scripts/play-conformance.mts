// 対戦エンジンが作る牌譜を、Epsilon の検算(再生して点数まで照合)に通して確かめる。
//   npx tsx scripts/play-conformance.mts [半荘の数=40] [最初の種=1]
// Epsilon の準備(scripts/setup-epsilon.sh)が要る。CI では走らせない。
import { mjaiLines, gameToMjai } from '../src/core/mjai';
import { simpleChoice, wildChoice } from '../src/core/play/bot';
import { Match, recordForDecision, recordForReview } from '../src/core/play/match';
import type { Action } from '../src/core/play/round';
import { epsilonCheckRecord, stopEpsilon } from '../server/epsilon';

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

const games = Number(process.argv[2] || 40);
const first = Number(process.argv[3] || 1);
let ok = 0;
let ng = 0;
const check = async (label: string, lines: string) => {
  try { await epsilonCheckRecord(lines); ok++; } catch (e) {
    ng++;
    if (ng <= 12) console.log(`NG ${label}: ${String((e as Error).message).slice(0, 420)}`);
  }
};
for (let seed = first; seed < first + games; seed++) {
  const random = rng(seed);
  const wild = seed % 3 !== 0;
  const m = new Match(['A', 'B', 'C', 'D'], random);
  let probes = 0;
  for (let guard = 0; !m.over && guard < 60; guard++) {
    const r = m.startRound();
    for (let step = 0; !r.over && step < 2000; step++) {
      // 打ちかけの局面からも牌譜を作って通す(1 半荘に 3 回)
      if (probes < 3 && random() < 0.004) { probes++; await check(`seed ${seed} 途中 ${m.kyokus.length}局目`, mjaiLines(recordForDecision(m).record)); }
      const choices = new Map<number, Action>();
      for (const q of r.requests()) choices.set(q.seat, wild ? wildChoice(r, q, random) : simpleChoice(r, q, random));
      r.act(choices);
    }
    m.finishRound();
    if (m.kyokus.length === 2) await check(`seed ${seed} 2局まで`, mjaiLines(recordForReview(m).record));
  }
  await check(`seed ${seed} 半荘`, mjaiLines(gameToMjai(m.toGame('play-test', '2026-12-09 12'))));
}
console.log(`OK ${ok} / NG ${ng}`);
stopEpsilon();
process.exit(ng ? 1 : 0);
