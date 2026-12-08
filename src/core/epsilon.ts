// ============================================================================
// Epsilon AI レビュアー(https://github.com/KoutaChan/Epsilon の epsilon-reviewer)の
// 解析結果の文書(format 7)→ 局面ごとの「選べる手ぜんぶの確率」。
// 文書の形は epsilon-reviewer/protocol/result.ts に合わせている。
//   - 局の手順 steps は、イベント(event を持つ)と判断(seat を持つ)が牌譜の順に並ぶ
//   - 候補は [行動ID, 値, 牌?]。temperature があれば値は最善手との価値の差(損失)で、
//     表示用の確率は p_i = exp(-loss_i / T) / Σ exp(-loss_j / T)
//   - 行動 ID: 打牌 0..73、チー 74..154、ポン 155..191、大明槓 192..225、暗槓 226..259、
//     加槓 260..293、リーチ 294..367、ツモ 368、ロン 369、見送り 370、九種九牌 371、北抜き 372
// ============================================================================
import { TILE_ORDER } from './tiles';
import type { JointDecision, JointOption, JointType } from './joint';
import type { Tile } from './types';

export const EPSILON_RESULT_FORMAT = 7;

/* eslint-disable @typescript-eslint/no-explicit-any */
type Raw = any;

const RED = ['5mr', '5pr', '5sr'];

/** 打牌の 74 通り(手出し 34、ツモ切り 34、赤の手出し 3、赤のツモ切り 3)→ 牌 */
function discardTile(offset: number): Tile {
  if (offset < 34) return TILE_ORDER[offset];
  if (offset < 68) return TILE_ORDER[offset - 34];
  if (offset < 71) return RED[offset - 68];
  return RED[offset - 71];
}

export function epsilonAction(actionId: number, tiles?: Tile[]): Omit<JointOption, 'p'> {
  if (!Number.isInteger(actionId) || actionId < 0 || actionId > 372) throw new RangeError(`行動 ID が範囲外です: ${actionId}`);
  if (actionId < 74) return { type: 'dahai', tile: discardTile(actionId) };
  if (actionId < 155) return { type: 'chi', consumed: tiles };
  if (actionId < 192) return { type: 'pon' };
  if (actionId < 226) return { type: 'daiminkan' };
  if (actionId < 260) return { type: 'ankan' };
  if (actionId < 294) return { type: 'kakan' };
  if (actionId < 368) return { type: 'reach', tile: discardTile(actionId - 294) };
  const type: JointType = actionId === 368 || actionId === 369 ? 'hora' : actionId === 370 ? 'pass' : 'other';
  return { type };
}

export function displayProbabilities(values: number[], temperature: number | undefined): number[] {
  if (temperature === undefined) return values;
  const weights = values.map((loss) => Math.exp(-loss / temperature));
  const total = weights.reduce((a, w) => a + w, 0);
  return weights.map((w) => w / total);
}

/** 解析結果の文書から、全席の判断を取り出す。局の順番は牌譜と同じ(rounds[i] = i 局目) */
export function jointFromEpsilonResult(doc: Raw): JointDecision[] {
  if (doc?.format !== EPSILON_RESULT_FORMAT) throw new Error(`Epsilon の解析結果の形式が違います(format ${doc?.format}。対応は ${EPSILON_RESULT_FORMAT})`);
  const out: JointDecision[] = [];
  (doc.rounds as Raw[]).forEach((round, ki) => {
    // イベントの位置 = firstEvent + この局でそれより前にあるイベントの手順の数。start_kyoku が firstEvent
    let position = round.firstEvent - 1;
    for (const step of round.steps as Raw[]) {
      if ('event' in step) { position++; continue; }
      const cause: number = step.cause ?? position;
      const event = cause - round.firstEvent - 1; // start_kyoku の次が events[0]
      if (event < 0) continue;
      const rows: Raw[] = step.candidates || [];
      const probs = displayProbabilities(rows.map((r) => r[1]), doc.temperature);
      out.push({
        kyoku: ki,
        event,
        seat: step.seat,
        options: rows.map((r, i) => ({ ...epsilonAction(r[0], r[2]), p: probs[i] })),
      });
    }
  });
  return out;
}

export function epsilonModelLabel(doc: Raw): string {
  return String(doc?.model?.displayName || 'Epsilon');
}
