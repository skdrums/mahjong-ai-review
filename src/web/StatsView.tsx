// 統計: 自分と相手(NAGA / 人間、名前ごと)の成績、AI との一致、AI の打ち筋、指標ごとの推移。
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  GROUP_LABEL, addCounters, allMetrics, columnsOf, formatMetric, metricValue, tendencies, totalColumns,
  type Counters, type GameStats, type GroupKey, type Metric,
} from '../core/stats';
import type { AiModel } from '../core/types';
import { api } from './api';
import { toneClass } from './labels';

// 推移のグラフの系列(自分 / 相手NAGA / 相手(人間))。色は系列に固定(dataviz の検査を通した 3 色)
const SERIES: { key: GroupKey; color: string }[] = [
  { key: 'self', color: '#2a78d6' },
  { key: 'naga', color: '#e1694d' },
  { key: 'human', color: '#1f9e85' },
];
const TILES = ['games', 'avgRank', 'horaRate', 'hojuRate', 'riichiRate', 'furoRate', 'income'];

function colLabel(key: string): string {
  return key.startsWith('name:') ? key.slice(5) : GROUP_LABEL[key as GroupKey];
}

interface Point { label: string; values: (number | null)[] }

function Trend({ metric, points, series }: { metric: Metric; points: Point[]; series: typeof SERIES }) {
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  const W = 760, H = 250, L = 56, R = 86, T = 14, B = 26;
  const all = points.flatMap((p) => p.values).filter((v): v is number => v != null);
  if (!all.length) return <p className="hint">この指標は、まだ値がありません。</p>;
  let lo = Math.min(...all), hi = Math.max(...all);
  if (metric.fmt === 'pct') { lo = Math.max(0, lo - 0.05); hi = Math.min(1, hi + 0.05); }
  if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.08;
  if (metric.fmt !== 'pct') { lo -= pad; hi += pad; }
  const x = (i: number) => (points.length === 1 ? L + (W - L - R) / 2 : L + ((W - L - R) * i) / (points.length - 1));
  const y = (v: number) => T + (H - T - B) * (1 - (v - lo) / (hi - lo));
  const ticks = [0, 1, 2, 3, 4].map((i) => lo + ((hi - lo) * i) / 4);
  // 線の右端に名前を置く。重なる時は下へずらす
  const ends = series
    .map((s, si) => { const v = [...points].reverse().find((p) => p.values[si] != null)?.values[si]; return v == null ? null : { s, y: y(v) }; })
    .filter((e): e is { s: (typeof SERIES)[number]; y: number } => !!e)
    .sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 13) ends[i].y = ends[i - 1].y + 13;

  const onMove = (ev: React.MouseEvent) => {
    const box = ref.current!.getBoundingClientRect();
    const px = ((ev.clientX - box.left) / box.width) * W;
    let best = 0;
    points.forEach((_, i) => { if (Math.abs(x(i) - px) < Math.abs(x(best) - px)) best = i; });
    setHover(best);
  };

  return (
    <div className="trend">
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} onMouseMove={onMove} onMouseLeave={() => setHover(null)} role="img" aria-label={`${metric.label}の推移`}>
        {ticks.map((t, i) => (
          <g key={i}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="grid" />
            <text x={L - 8} y={y(t) + 4} textAnchor="end" className="axis">{formatMetric(metric, t)}</text>
          </g>
        ))}
        {points.map((p, i) =>
          points.length <= 12 || i % Math.ceil(points.length / 12) === 0 ? (
            <text key={i} x={x(i)} y={H - 8} textAnchor="middle" className="axis">{p.label}</text>
          ) : null,
        )}
        {hover != null ? <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} className="cross" /> : null}
        {series.map((s, si) => {
          // 値の無い対局(分母が 0)では線を切る
          const segs: string[] = [];
          let cur = '';
          points.forEach((p, i) => {
            const v = p.values[si];
            if (v == null) { if (cur) segs.push(cur); cur = ''; return; }
            cur += `${cur ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
          });
          if (cur) segs.push(cur);
          return (
            <g key={s.key}>
              {segs.map((d, i) => <path key={i} d={d} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />)}
              {points.map((p, i) =>
                p.values[si] != null && (points.length <= 24 || hover === i) ? (
                  <circle key={i} cx={x(i)} cy={y(p.values[si]!)} r={hover === i ? 5 : 4} fill={s.color} stroke="#fffdf7" strokeWidth={2} />
                ) : null,
              )}
            </g>
          );
        })}
        {ends.map((e) => (
          <text key={e.s.key} x={W - R + 10} y={e.y + 4} className="endLabel">{GROUP_LABEL[e.s.key]}</text>
        ))}
      </svg>
      <div className="legend">
        {series.map((s) => (
          <span key={s.key}><span className="swatch" style={{ background: s.color }} />{GROUP_LABEL[s.key]}</span>
        ))}
      </div>
      {hover != null ? (
        <div className="tip" style={{ left: `${(x(hover) / W) * 100}%` }}>
          <strong>{points[hover].label}</strong>
          {series.map((s, si) => (
            <span key={s.key}><span className="swatch" style={{ background: s.color }} />{GROUP_LABEL[s.key]} <b>{formatMetric(metric, points[hover].values[si])}</b></span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Bar({ value, className }: { value: number | null; className: string }) {
  return (
    <span className="cellBar">
      <span className="track"><span className={`fill ${className}`} style={{ width: `${(value ?? 0) * 100}%` }} /></span>
      <b>{value == null ? '—' : `${(value * 100).toFixed(1)}%`}</b>
    </span>
  );
}

export function StatsView() {
  const [data, setData] = useState<{ games: GameStats[]; models: AiModel[] } | null>(null);
  const [byName, setByName] = useState(false);
  const [metricKey, setMetricKey] = useState('avgRank');
  const [mode, setMode] = useState<'total' | 'each'>('total');
  const [error, setError] = useState('');

  useEffect(() => {
    api.stats().then(setData).catch((e) => setError(String(e.message || e)));
  }, []);

  const games = data?.games ?? [];
  const models = data?.models ?? [];
  const metrics = useMemo(() => allMetrics(models), [models]);
  const totals = useMemo(() => totalColumns(games, byName), [games, byName]);
  const columns = useMemo(() => {
    const keys = Object.keys(totals);
    const rank = (k: string) => (k === 'self' ? 0 : k === 'naga' ? 1 : k === 'human' ? 2 : 3);
    return keys.sort((a, b) => rank(a) - rank(b) || (totals[b].kyoku || 0) - (totals[a].kyoku || 0));
  }, [totals]);
  const metric = metrics.find((m) => m.key === metricKey) ?? metrics[0];
  const series = SERIES.filter((s) => games.some((g) => columnsOf(g, false)[s.key]));

  // 推移: 対局ごとの値、またはそこまでの通算
  const points: Point[] = useMemo(() => {
    const run: Partial<Record<GroupKey, Counters>> = {};
    return games.map((g, i) => {
      const cols = columnsOf(g, false);
      const values = series.map((s) => {
        if (!cols[s.key]) return mode === 'total' && run[s.key] ? metricValue(metric, run[s.key]) : null;
        run[s.key] = addCounters({ ...(run[s.key] ?? {}) }, cols[s.key]);
        return metricValue(metric, mode === 'total' ? run[s.key] : cols[s.key]);
      });
      return { label: `${i + 1}`, values };
    });
  }, [games, series, metric, mode]);

  if (error) return <main className="page"><p className="message">{error}</p></main>;
  if (!data) return <main className="page"><p className="hint">数えています…</p></main>;
  if (!games.length) return <main className="page"><p className="hint">まだ対局がありません。</p></main>;

  const tends = tendencies(totals.self, models);
  const cats = [...new Set(metrics.map((m) => m.cat))];

  return (
    <main className="page stats">
      <div className="pageHead">
        <h2>統計</h2>
        <span className="count">対局 {games.length} 件({games[0].date} 〜 {games[games.length - 1].date})</span>
        <label className="check">
          <input type="checkbox" checked={byName} onChange={(e) => setByName(e.target.checked)} />
          相手を名前ごとに分ける
        </label>
      </div>

      <div className="tiles">
        {TILES.map((key) => {
          const m = metrics.find((x) => x.key === key)!;
          return (
            <button key={key} type="button" className={`tile${metricKey === key ? ' on' : ''}`} onClick={() => setMetricKey(key)}>
              <span>{m.label}</span>
              <strong>{formatMetric(m, metricValue(m, totals.self))}</strong>
            </button>
          );
        })}
      </div>

      <section className="card">
        <div className="cardHead">
          <h3>{metric.label}の推移</h3>
          {metric.note ? <small>{metric.note}</small> : null}
          <span className="seg">
            <button type="button" className={mode === 'total' ? 'on' : ''} onClick={() => setMode('total')}>通算</button>
            <button type="button" className={mode === 'each' ? 'on' : ''} onClick={() => setMode('each')}>対局ごと</button>
          </span>
        </div>
        <Trend metric={metric} points={points} series={series} />
        <p className="hint">横軸は対局の順番(古い順)。下の表の行を押すと、その指標に切り替わります。</p>
      </section>

      {tends.some((t) => t.reachOpp || t.callOpp) ? (
        <section className="card">
          <div className="cardHead">
            <h3>AI の打ち筋(自分の手番で、AI ならどうするか)</h3>
          </div>
          <table className="tend">
            <thead>
              <tr>
                <th />
                <th colSpan={2}>立直できる手番で立直する割合</th>
                <th colSpan={2}>鳴ける場面で鳴く割合</th>
              </tr>
              <tr className="sub">
                <th />
                <th>AI</th><th>同じ場面の自分</th>
                <th>AI</th><th>同じ場面の自分</th>
              </tr>
            </thead>
            <tbody>
              {tends.map((t) => (
                <tr key={t.model.id}>
                  <th><span className={`dot ${toneClass(t.model, models)}`} />{t.model.label}</th>
                  <td><Bar value={t.reachAi} className={toneClass(t.model, models)} /></td>
                  <td><Bar value={t.reachMe} className="self" /> <small>{t.reachOpp} 回</small></td>
                  <td><Bar value={t.callAi} className={toneClass(t.model, models)} /></td>
                  <td><Bar value={t.callMe} className="self" /> <small>{t.callOpp} 回</small></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="hint">AI ごとに評価のある場面が違うので、「同じ場面の自分」も AI ごとに数えています。</p>
        </section>
      ) : null}

      <section className="card scrollX">
        <table className="metrics">
          <thead>
            <tr>
              <th>指標</th>
              {columns.map((c) => <th key={c} className="val">{colLabel(c)}</th>)}
              <th>補足</th>
            </tr>
          </thead>
          <tbody>
            {cats.map((cat) => [
              <tr key={`cat:${cat}`} className="cat"><th colSpan={columns.length + 2}>{cat}</th></tr>,
              ...metrics.filter((m) => m.cat === cat).map((m) => (
                <tr key={m.key} className={m.key === metricKey ? 'on' : ''} onClick={() => setMetricKey(m.key)}>
                  <th>{m.label}</th>
                  {columns.map((c) => <td key={c} className="val">{formatMetric(m, metricValue(m, totals[c]))}</td>)}
                  <td className="note">{m.note}</td>
                </tr>
              )),
            ])}
          </tbody>
        </table>
      </section>
    </main>
  );
}
