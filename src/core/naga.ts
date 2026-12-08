// ============================================================================
// NAGA の解析レポート(https://naga.dmv.nico/reports/{report_id}.json)→ 共通形式。
// レポートは mjai 形式の全手順と、局面ごと・タイプごとの推奨度を持っている。
// 値の読み方は NAGA のビューアと同じ規則(スプシ「NAGA対戦管理」の core.gs から移植):
//   - 値は確率 ×10000 の整数
//   - 旧タイプは dahai_pred[t](34種)、新タイプは dahai_detail[t] = [通常37種, 立直37種]
//   - 鳴きは huro[席][t] = { 0:スルー, 1-3:チー(下/中/上), 4:ポン, 5:カン }
//   - 槓は kan[t] = { 0:しない, 1:暗槓, 2:加槓 }
// ============================================================================
import { HAI37, TILE_ORDER, idx34 } from './tiles';
import type {
  ActionKey, AiEval, AiModel, Decision, DecisionKind, Game, Kyoku, KyokuEnd, MjaiEvent, OptionEval, Tile, Verdict,
} from './types';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Raw = any;

/** 最善手との差がこれ未満なら「僅差」(不一致に数えない) */
export const CLOSE_LOSS = 0.2;
/** 実際の選択の推奨度がこれ未満なら「悪手」(NAGA の悪手率と同じ 5%) */
export const BAD_VALUE = 0.05;

const CALL_KEYS: Record<string, ActionKey> = {
  0: 'pass', 1: 'chi_low', 2: 'chi_mid', 3: 'chi_high', 4: 'pon', 5: 'kan',
};
const KAN_KEYS: Record<string, ActionKey> = { 0: 'nokan', 1: 'ankan', 2: 'kakan' };

export function nagaReportIdFromUrl(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  const m = s.match(/report_id=([0-9A-Za-z_]+)/) || s.match(/reports\/([0-9A-Za-z_]+)\.json/);
  if (m) return m[1];
  return /^[0-9A-Za-z_]{20,}$/.test(s) ? s : null;
}

export function nagaReportUrl(reportId: string): string {
  return `https://naga.dmv.nico/reports/${reportId}.json`;
}

export function nagaViewerUrl(reportId: string): string {
  return `https://naga.dmv.nico/htmls/report_viewer.html?report_id=${reportId}`;
}

function zeros34(): number[] {
  return new Array(34).fill(0);
}

function fold37(v: number[]): number[] {
  const r = zeros34();
  for (let i = 0; i < 34; i++) r[i] = (v[i] || 0) / 10000;
  r[4] += (v[34] || 0) / 10000;
  r[13] += (v[35] || 0) / 10000;
  r[22] += (v[36] || 0) / 10000;
  return r;
}

/** 局面 s・タイプ t の打牌の推奨度(34種) */
function dahaiPredOf(s: Raw, t: number): number[] {
  const dd = s.dahai_detail;
  if (!s.dahai_pred) return zeros34();
  if (dd && dd[t]) {
    const sum: number[] = [];
    for (let i = 0; i < dd[t][0].length; i++) sum.push(dd[t][0][i] + dd[t][1][i]);
    return fold37(sum);
  }
  const f = s.dahai_pred[t];
  if (!f) return zeros34();
  const r = zeros34();
  for (let j = 0; j < 34; j++) r[j] = (f[j] || 0) / 10000;
  return r;
}

/** 局面 s・タイプ t の立直する確率 */
function reachProbOf(s: Raw, t: number): number | null {
  const d = s.reach ? s.reach[t] : null;
  if (d != null) return d / 10000;
  const dd = s.dahai_detail;
  if (s.dahai_pred && dd && dd[t]) {
    let sum = 0;
    for (const v of dd[t][1]) sum += v;
    return sum / 10000;
  }
  return null;
}

/** 新タイプの自手番の最善行動が打牌(立直込み)かどうか。和了・九種・槓が最善なら false */
function ownTurnBestIsDahai(s: Raw, t: number): boolean {
  const m = s.info.msg;
  const others: number[] = [];
  const hora = s.hora && s.hora[m.actor] ? s.hora[m.actor][t] : null;
  if (hora != null) others.push(hora / 10000);
  const ky = s.kyushu ? s.kyushu[t] : null;
  if (ky != null) others.push(ky / 10000);
  for (const src of [s.ankan_pai, s.kakan_pai]) {
    const d = (src && src[t]) || {};
    for (const p of Object.keys(d)) others.push(d[p] / 10000);
  }
  const detail = s.dahai_detail ? s.dahai_detail[t] : null;
  const pd = m.pred_dahai ? m.pred_dahai[t] : null;
  const i = HAI37.indexOf(pd);
  let bv: number;
  if (detail && i >= 0) bv = Math.max(detail[0][i], detail[1][i]) / 10000;
  else bv = 1 - others.reduce((a, o) => a + o, 0);
  return !others.some((o) => o > bv);
}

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

function probOptions(d: Record<string, number>, keys: Record<string, ActionKey>): OptionEval[] {
  return Object.keys(d)
    .filter((k) => keys[k] != null)
    .map((k) => ({ action: keys[k], value: d[k] / 10000 }));
}

function argmaxAction(options: OptionEval[]): ActionKey {
  // 同値なら先に出た方(キーの小さい方)。NAGA のビューアと同じ
  return options.reduce((a, b) => (b.value > a.value ? b : a)).action;
}

function cleanEvent(m: Raw): MjaiEvent | null {
  switch (m.type) {
    case 'tsumo': return { type: 'tsumo', actor: m.actor, pai: m.pai };
    case 'dahai': return { type: 'dahai', actor: m.actor, pai: m.pai, tsumogiri: !!m.tsumogiri };
    case 'chi': case 'pon': case 'daiminkan':
      return { type: m.type, actor: m.actor, target: m.target, pai: m.pai, consumed: m.consumed || [] };
    case 'ankan': return { type: 'ankan', actor: m.actor, consumed: m.consumed || [] };
    case 'kakan': return { type: 'kakan', actor: m.actor, pai: m.pai, consumed: m.consumed || [] };
    case 'reach': return { type: 'reach', actor: m.actor };
    case 'reach_accepted': return { type: 'reach_accepted', actor: m.actor };
    case 'dora': return { type: 'dora', dora_marker: m.dora_marker };
    default: return null; // start_kyoku など
  }
}

function tile136(n: number): Tile {
  const k = Math.floor(n / 4);
  if (n === 16) return '5mr';
  if (n === 52) return '5pr';
  if (n === 88) return '5sr';
  return TILE_ORDER[k] ?? '?';
}

function cleanEnd(e: Raw): KyokuEnd {
  return {
    type: e.type,
    actor: e.actor,
    target: e.target,
    pai: e.pai,
    deltas: e.deltas || [0, 0, 0, 0],
    scores: e.scores || [0, 0, 0, 0],
    fan: e.fan,
    hu: e.hu,
    uradoraMarkers: Array.isArray(e.uradora_markers) ? e.uradora_markers.map(tile136) : undefined,
    horaTehais: e.hora_tehais,
    tenpais: e.tenpais,
  };
}

export function nagaModels(rep: Raw): AiModel[] {
  const nt = rep.naga_types || {};
  return Object.keys(nt)
    .sort((a, b) => Number(a) - Number(b))
    .map((k) => ({ id: `naga:${nt[k]}`, engine: 'naga', label: String(nt[k]) }));
}

function dateFromHaihuId(id: string): string {
  const m = id.match(/^(\d{4})(\d{2})(\d{2})(\d{2})gm/);
  return m ? `${m[1]}-${m[2]}-${m[3]} ${m[4]}` : '';
}

/** 解析レポート 1 件を共通形式にする(4席ぶんの判断を全部入れる) */
export function gameFromNagaReport(rep: Raw, reportId: string, now = new Date()): Game {
  const names: string[] = rep.player_info?.name;
  if (!names || names.length !== 4) throw new Error('4人打ち以外の牌譜には対応していません');
  const models = nagaModels(rep);
  const T = models.length;
  const kyokus: Kyoku[] = [];
  const decisions: Decision[] = [];
  let lastScores: number[] | null = null;

  (rep.pred as Raw[][]).forEach((P, ki) => {
    const m0 = P[0].info.msg;
    const ends: KyokuEnd[] = (m0.end_msgs || []).map(cleanEnd);
    if (ends.length) lastScores = ends[ends.length - 1].scores;

    const events: MjaiEvent[] = [];
    const evIndex: number[] = []; // レポートの手順 j → events の index(start_kyoku は -1)
    P.forEach((s) => {
      const ev = cleanEvent(s.info.msg);
      if (ev) { evIndex.push(events.length); events.push(ev); } else evIndex.push(-1);
    });

    kyokus.push({
      bakaze: m0.bakaze,
      kyoku: m0.kyoku,
      honba: m0.honba || 0,
      kyotaku: m0.kyotaku || 0,
      oya: m0.oya != null ? m0.oya : m0.kyoku - 1,
      doraMarker: m0.dora_marker,
      tehais: m0.tehais,
      scores: m0.scores,
      events,
      ends,
    });

    const push = (j: number, seat: number, kind: DecisionKind, actual: ActionKey, evals: Record<string, AiEval>, actualTile?: Tile) => {
      if (!Object.keys(evals).length) return;
      decisions.push({ id: `${ki}:${evIndex[j]}:${seat}:${kind}`, kyoku: ki, event: evIndex[j], seat, kind, actual, actualTile, evals });
    };

    P.forEach((now_, j) => {
      const m = now_.info.msg;
      const mt: string = m.type;
      const a: number = m.actor;
      const nxt = P[j + 1];
      if (evIndex[j] < 0) return;

      // --- 打牌(ツモ後・鳴いた後。立直後は選べないので除く) ---
      if ((mt === 'tsumo' || mt === 'chi' || mt === 'pon') && m.real_dahai && m.real_dahai !== '?' && !m.reached) {
        const actual = TILE_ORDER[idx34(m.real_dahai)];
        const evals: Record<string, AiEval> = {};
        for (let t = 0; t < T; t++) {
          const pdRaw = m.pred_dahai ? m.pred_dahai[t] : null;
          if (pdRaw == null) continue;
          const isNew = !!(now_.dahai_detail && now_.dahai_detail[t] != null);
          if (isNew && !ownTurnBestIsDahai(now_, t)) continue; // 最善が和了・槓などの局面は打牌として比べない
          const dp = dahaiPredOf(now_, t);
          const best = TILE_ORDER[idx34(pdRaw)];
          const options: OptionEval[] = [];
          for (let i = 0; i < 34; i++) {
            if (dp[i] > 0.0005 || TILE_ORDER[i] === actual || TILE_ORDER[i] === best) options.push({ action: TILE_ORDER[i], value: dp[i] });
          }
          evals[models[t].id] = judge(actual, best, options);
        }
        push(j, a, 'dahai', actual, evals, m.real_dahai);
      }

      // --- 立直(立直できる手番) ---
      if (now_.reach && nxt) {
        const ntp: string = nxt.info.msg.type;
        if (!['ankan', 'kakan'].includes(ntp)) {
          const actual: ActionKey = ntp === 'reach' ? 'reach' : 'dama';
          const evals: Record<string, AiEval> = {};
          for (let t = 0; t < T; t++) {
            const rp = reachProbOf(now_, t);
            if (rp == null) continue;
            const options: OptionEval[] = [{ action: 'reach', value: rp }, { action: 'dama', value: 1 - rp }];
            evals[models[t].id] = judge(actual, rp > 0.5 ? 'reach' : 'dama', options);
          }
          push(j, a, 'reach', actual, evals);
        }
      }

      // --- 槓(暗槓・加槓できる手番) ---
      if (now_.kan && nxt) {
        const nm = nxt.info.msg;
        const actual: ActionKey = nm.actor === a && nm.type === 'ankan' ? 'ankan' : nm.actor === a && nm.type === 'kakan' ? 'kakan' : 'nokan';
        const evals: Record<string, AiEval> = {};
        for (let t = 0; t < T; t++) {
          const d = now_.kan[t];
          if (!d) continue;
          const options = probOptions(d, KAN_KEYS);
          if (!options.length) continue;
          if (!options.some((o) => o.action === actual)) options.push({ action: actual, value: 0 });
          evals[models[t].id] = judge(actual, argmaxAction(options), options);
        }
        push(j, a, 'kan', actual, evals);
      }

      // --- 鳴き(他家の打牌を鳴ける席ごと) ---
      if (mt === 'dahai' && now_.huro && nxt) {
        const n2 = nxt.info.msg.type === 'reach_accepted' ? P[j + 2] : nxt;
        if (n2) {
          const nm = n2.info.msg;
          for (const seatKey of Object.keys(now_.huro)) {
            const seat = Number(seatKey);
            const mine = nm.actor === seat && ['chi', 'pon', 'daiminkan'].includes(nm.type);
            // 他家のポン・カンに先を越された場面は、自分の判断として数えない
            const blocked = !mine && nm.actor !== seat && ['pon', 'daiminkan'].includes(nm.type);
            if (blocked) continue;
            const actual: ActionKey = mine ? (CALL_KEYS[String(nm.kind)] ?? (nm.type === 'pon' ? 'pon' : nm.type === 'daiminkan' ? 'kan' : 'chi_mid')) : 'pass';
            const evals: Record<string, AiEval> = {};
            for (let t = 0; t < T; t++) {
              const d = now_.huro[seatKey][t];
              if (!d) continue;
              const options = probOptions(d, CALL_KEYS);
              if (!options.length) continue;
              if (!options.some((o) => o.action === actual)) options.push({ action: actual, value: 0 });
              evals[models[t].id] = judge(actual, argmaxAction(options), options);
            }
            push(j, seat, 'call', actual, evals, m.pai);
          }
        }
      }
    });
  });

  const id = String(rep.haihu_id || reportId);
  return {
    id,
    date: dateFromHaihuId(id),
    names,
    finalScores: lastScores || [0, 0, 0, 0],
    points: (rep.player_info.umaoka || [0, 0, 0, 0]).map(Number),
    kyokus,
    models,
    decisions,
    sources: { naga: reportId },
    importedAt: now.toISOString(),
  };
}
