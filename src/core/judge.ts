import type { ActionKey, AiEval, OptionEval, Verdict } from './types';

/** 最善手との差がこれ未満なら「僅差」(不一致に数えない) */
export const CLOSE_LOSS = 0.2;
/** 実際の選択の推奨度がこれ未満なら「悪手」(NAGA の悪手率と同じ 5%) */
export const BAD_VALUE = 0.05;

/** 実際の選択と最善手を比べる。options の value は 0..1 の推奨度 */
export function judge(actual: ActionKey, best: ActionKey, options: OptionEval[]): AiEval {
  const sorted = [...options].sort((a, b) => b.value - a.value);
  const av = sorted.find((o) => o.action === actual)?.value ?? 0;
  const bv = sorted.find((o) => o.action === best)?.value ?? 0;
  const loss = actual === best ? 0 : Math.min(1, Math.abs(bv - av));
  let verdict: Verdict;
  if (actual === best) verdict = 'match';
  else if (av < BAD_VALUE) verdict = 'bad';
  else if (loss < CLOSE_LOSS) verdict = 'close';
  else verdict = 'miss';
  return { best, options: sorted, loss, verdict };
}

/** 値が最大の選択肢(同値なら先に出た方) */
export function argmaxAction(options: OptionEval[]): ActionKey {
  return options.reduce((a, b) => (b.value > a.value ? b : a)).action;
}
