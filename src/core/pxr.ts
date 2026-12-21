// ============================================================================
// pxr-mahjong(https://github.com/ShintaroMinami/pxr-mahjong)の答え → 局面ごとの「選べる手ぜんぶの確率」。
// server/pxr_review.py が、判断の局面ごとに合法手(mjai の形)と確率を返す。
//   - 立直は宣言牌ごとに 1 つの選択肢({ type: 'reach', pai })
//   - at は「その局面までに進んだイベントの数 - 1」で、start_kyoku が 0。こちらの events の index は at - 1
// ============================================================================
import type { JointDecision, JointOption } from './joint';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Raw = any;

export const PXR_ENGINE = 'pxr';

export function pxrModelId(name: string): string {
  return `pxr:${name}`;
}

/** 重みの名前(pxr_7M_v1.2)を表示用にする(pxr 7M v1.2) */
export function pxrModelLabel(name: string): string {
  return name.replace(/_/g, ' ');
}

export function optionsFromPxr(list: Raw[]): JointOption[] {
  const out: JointOption[] = [];
  for (const o of Array.isArray(list) ? list : []) {
    const a = o?.move || {};
    const p = Number(o?.p) || 0;
    switch (a.type) {
      case 'dahai': out.push({ type: 'dahai', tile: a.pai, p }); break;
      case 'reach': out.push({ type: 'reach', tile: a.pai, p }); break;
      case 'chi': out.push({ type: 'chi', consumed: a.consumed, p }); break;
      case 'pon': out.push({ type: 'pon', p }); break;
      case 'daiminkan': out.push({ type: 'daiminkan', p }); break;
      case 'ankan': out.push({ type: 'ankan', p }); break;
      case 'kakan': out.push({ type: 'kakan', p }); break;
      case 'hora': out.push({ type: 'hora', p }); break;
      case 'none': out.push({ type: 'pass', p }); break;
      default: out.push({ type: 'other', p }); // 九種九牌など
    }
  }
  return out;
}

/** pxr_review.py の result.decisions → 局面ごとの確率 */
export function jointsFromPxr(decisions: Raw[]): JointDecision[] {
  const out: JointDecision[] = [];
  for (const d of Array.isArray(decisions) ? decisions : []) {
    const options = optionsFromPxr(d?.options);
    const event = Number(d?.at) - 1;
    if (!options.length || !Number.isInteger(event) || event < 0) continue;
    out.push({ kyoku: Number(d.kyoku), event, seat: Number(d.seat), options });
  }
  return out;
}
