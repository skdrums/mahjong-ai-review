// ============================================================================
// 共通形式。どの AI の解析結果も、ここの形にそろえてから保存・表示する。
//   Game      … 1半荘。手順は mjai 形式のイベント列(局ごと)
//   Decision  … 1つの判断(打牌 / 立直 / 鳴き / 槓)。AI ごとの評価を evals に持つ
// 牌の表記は mjai(1m..9s, E S W N P F C, 赤は 5mr 5pr 5sr)。
// ============================================================================

export type Tile = string;

export type MjaiEvent =
  | { type: 'tsumo'; actor: number; pai: Tile }
  | { type: 'dahai'; actor: number; pai: Tile; tsumogiri: boolean }
  | { type: 'chi' | 'pon' | 'daiminkan'; actor: number; target: number; pai: Tile; consumed: Tile[] }
  | { type: 'ankan'; actor: number; consumed: Tile[] }
  | { type: 'kakan'; actor: number; pai: Tile; consumed: Tile[] }
  | { type: 'reach'; actor: number }
  | { type: 'reach_accepted'; actor: number }
  | { type: 'dora'; dora_marker: Tile };

export interface KyokuEnd {
  type: 'hora' | 'ryukyoku';
  actor?: number;
  target?: number;
  pai?: Tile;
  deltas: number[];
  scores: number[];
  fan?: number;
  hu?: number;
  uradoraMarkers?: Tile[];
  /** 役の [天鳳の役番号, 翻] の並び(1=立直、2=一発、21=ダブル立直、53=裏ドラ)。古い取り込みには無い */
  yakus?: [number, number][];
  horaTehais?: Tile[];
  tenpais?: boolean[];
  /** 役の名前(対戦で打った局と、PAIFUL の牌譜) */
  yakuNames?: string[];
  /** 流局の種類(対戦で打った局と、PAIFUL の牌譜): 荒牌平局 / 流し満貫 / 九種九牌 / 四風連打 / 四家立直 / 四開槓 / 三家和 */
  ryukyokuName?: string;
}

export interface Kyoku {
  bakaze: 'E' | 'S' | 'W' | 'N';
  kyoku: number; // 1..4
  honba: number;
  kyotaku: number;
  oya: number;
  doraMarker: Tile;
  tehais: Tile[][]; // 配牌(席 0..3)
  scores: number[];
  events: MjaiEvent[];
  ends: KyokuEnd[];
}

/** AI の1モデル。id は「エンジン:モデル」(例 naga:ニシキ, epsilon:prism-v760) */
export interface AiModel {
  id: string;
  engine: string;
  label: string;
}

export type DecisionKind = 'dahai' | 'reach' | 'call' | 'kan';

/**
 * 選択肢のキー。
 *   dahai … 牌の種類(赤は通常の5にまとめる。例 '5m')
 *   reach … 'reach' / 'dama'
 *   call  … 'pass' / 'chi_low' / 'chi_mid' / 'chi_high' / 'pon' / 'kan'
 *   kan   … 'nokan' / 'ankan' / 'kakan'
 */
export type ActionKey = string;

export interface OptionEval {
  action: ActionKey;
  /** その AI の中での評価値。大きいほど推奨(NAGA は推奨度 0..1)。尺度は AI ごとに違う */
  value: number;
}

export type Verdict = 'match' | 'close' | 'miss' | 'bad';

export interface AiEval {
  best: ActionKey;
  options: OptionEval[]; // value の大きい順
  /** 最善手との差を 0..1 にそろえたもの(0=一致)。AI をまたいで比べるのはこの値と verdict だけ */
  loss: number;
  verdict: Verdict;
}

export interface Decision {
  /** 半荘の中で一意: `${局index}:${イベントindex}:${席}:${kind}` */
  id: string;
  kyoku: number; // 局 index(0 始まり)
  /** この判断をする局面 = events[event] まで進めた状態 */
  event: number;
  seat: number;
  kind: DecisionKind;
  actual: ActionKey;
  /** 表示用(実際に切った牌を赤込みで、鳴きの対象牌など) */
  actualTile?: Tile;
  evals: Record<string, AiEval>;
}

export interface Game {
  id: string; // 牌譜 ID(天鳳のログ ID。PAIFUL の牌譜は paiful-{試合ID})
  date: string; // 'YYYY-MM-DD HH'
  names: string[];
  finalScores: number[];
  points: number[]; // ウマ・オカ込みのスコア
  kyokus: Kyoku[];
  models: AiModel[];
  decisions: Decision[];
  sources: Record<string, string>; // engine → 取り込み元(NAGA はレポート ID、PAIFUL は 試合ID/ファイル名)
  /** 試合名(PAIFUL の牌譜だけ) */
  title?: string;
  /** 半荘戦なら true、東風戦なら false(分からなければ無し) */
  hanchan?: boolean;
  /** 対戦で打った半荘の山の種(src/core/play/wall.ts)。半荘が終わった後にだけ入る。局 i の山は seededWall(種, i) */
  playSeed?: string;
  importedAt: string;
}

/** 一覧用の軽い形 */
export interface GameSummary {
  id: string;
  date: string;
  names: string[];
  selfSeat: number;
  rank: number;
  finalScores: number[];
  kyokuCount: number;
  models: AiModel[];
  queue: { total: number; done: number; byTier: Record<string, number> };
  /** 試合名(PAIFUL の牌譜だけ。あれば一覧に順位の代わりに出す) */
  title?: string;
}

// ---------------------------------------------------------------------------
// 反省の記録(判断1つごと)
// ---------------------------------------------------------------------------
export const CAUSE_TAGS = ['牌効率', '押し引き', '鳴き', 'リーチ判断', '手役', '点数状況', 'その他'] as const;
export type CauseTag = (typeof CAUSE_TAGS)[number];

export interface Review {
  checked: boolean;
  tags: string[];
  memo: string;
  /** true = 保存した(あとで見返す)。保存の一覧に出る */
  gap: boolean;
  updatedAt: string;
}

/** キー: `${gameId}|${decisionId}` */
export type ReviewMap = Record<string, Review>;

/** 保存した判断の一覧の 1 件(対局をまたいで並べる) */
export interface SavedItem {
  key: string;
  gameId: string;
  date: string;
  /** 局の見出し用 */
  bakaze: Kyoku['bakaze'];
  kyoku: number;
  honba: number;
  jun: number;
  seatName: string;
  isSelf: boolean;
  decision: Decision;
  models: AiModel[];
  review: Review;
  /** 盤面を描くための、その局の手順と 4 人の名前 */
  names: string[];
  kyokuData: Kyoku;
}
