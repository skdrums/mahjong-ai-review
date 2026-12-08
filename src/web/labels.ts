import { BAKAZE_LABEL, tileLabel } from '../core/tiles';
import type { ActionKey, AiModel, Decision, DecisionKind, Kyoku, Verdict } from '../core/types';

export const KIND_LABEL: Record<DecisionKind, string> = { dahai: '打牌', reach: '立直', call: '鳴き', kan: '槓' };

export const VERDICT_LABEL: Record<Verdict, string> = { match: '一致', close: '僅差', miss: '不一致', bad: '悪手' };

const ACTION_LABEL: Record<string, string> = {
  reach: '立直する', dama: '立直しない',
  pass: 'スルー', chi_low: 'チー(下)', chi_mid: 'チー(中)', chi_high: 'チー(上)', pon: 'ポン', kan: 'カン',
  nokan: '槓しない', ankan: '暗槓', kakan: '加槓',
};

export function actionLabel(kind: DecisionKind, action: ActionKey): string {
  return kind === 'dahai' ? tileLabel(action) : ACTION_LABEL[action] ?? action;
}

export function kyokuLabel(k: Kyoku): string {
  return `${BAKAZE_LABEL[k.bakaze]}${k.kyoku}局 ${k.honba}本場`;
}

/** その判断が何巡目か(その席の打牌の数 + 1) */
export function junOf(k: Kyoku, d: Decision): number {
  let n = 0;
  for (let i = 0; i <= d.event && i < k.events.length; i++) {
    const e = k.events[i];
    if (e.type === 'dahai' && e.actor === d.seat) n++;
  }
  return n + 1;
}

export function pct(v: number): string {
  if (v > 0 && v < 0.005) return '<1%';
  return `${Math.round(v * 100)}%`;
}

/** モデルの色。AI(engine)ごとに色みを分け、同じ AI の中は濃淡で分ける(NAGA=青、Epsilon=紫、miai=砂色) */
export function toneClass(model: AiModel, models: AiModel[]): string {
  const i = models.filter((m) => m.engine === model.engine).findIndex((m) => m.id === model.id);
  const base = model.engine === 'naga' ? 'n' : model.engine === 'epsilon' ? 'e' : model.engine === 'miai' ? 'm' : 'x';
  return `tone-${base}${(Math.max(0, i) % 3) + 1}`;
}
