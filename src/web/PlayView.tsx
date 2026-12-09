// AI との対戦。開始前の設定 → 卓(手牌を押して切る・鳴きや立直はボタン)→ 局の結果 → 振り返り or 次の局。
// 進行はサーバーが持つ。こちらは状態を待ち受けて描き、自分の手を送るだけ。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BAKAZE_LABEL } from '../core/tiles';
import type { Game } from '../core/types';
import { BoardView } from './BoardView';
import { Tile } from './Tile';
import { playEnd, playEvent } from './sound';
import { useStored } from './useStored';
import { api, type EngineInfo, type Opponent, type PlayAction, type PlayConfig, type PlayReview, type PlaySpeed, type PlayState } from './api';

const OPPONENTS: { id: Opponent; label: string; note: string }[] = [
  { id: 'epsilon', label: 'Epsilon-Prism', note: 'いちばん評価の高い手を打つ' },
  { id: 'epsilon-sample', label: 'Epsilon-Prism(ゆらぎ)', note: '評価に応じた確率で手を選ぶ。少し甘くなり、毎回ちがう打ち方になる' },
  { id: 'simple', label: 'かんたんbot', note: '牌効率だけで打つ。鳴かない。Epsilon が無くても動く' },
];
const SPEEDS: { id: PlaySpeed; label: string }[] = [{ id: 'fast', label: '速い' }, { id: 'normal', label: '普通' }, { id: 'slow', label: '遅い' }];
const REVIEWS: { id: PlayReview; label: string; note: string }[] = [
  { id: 'kyoku', label: '1局ごとに振り返る', note: '局が終わるたびに解析して、牌譜ビューアで見てから次の局へ' },
  { id: 'game', label: '半荘を通しで打つ', note: '解析は半荘が終わってからまとめて' },
];
const CONFIG_KEY = 'playConfig';
const SAY: Record<string, string> = { chi: 'チー', pon: 'ポン', daiminkan: 'カン', ankan: 'カン', kakan: 'カン', reach: 'リーチ' };
const BUTTON: Record<string, string> = { hora: '和了', pon: 'ポン', chi: 'チー', daiminkan: 'カン', ankan: 'カン', kakan: 'カン', ryukyoku: '九種九牌', pass: 'パス' };

function loadConfig(): PlayConfig {
  try {
    const c = JSON.parse(localStorage.getItem(CONFIG_KEY) || '');
    if (Array.isArray(c.opponents) && c.opponents.length === 3) return c;
  } catch { /* 初回 */ }
  return { opponents: ['epsilon', 'epsilon', 'epsilon'], speed: 'normal', review: 'kyoku' };
}

interface Props {
  engines: EngineInfo | null;
  /** 牌譜ビューアでこの対戦の局を開く */
  onReview: (gameId: string, kyokuIndex: number) => void;
  /** 局が終わって半荘が保存された時(一覧を読み直す) */
  onSaved: () => void;
  /** 振り返りから戻ってきた時: 局の結果の画面なら、そのまま次の局へ進む */
  resume: boolean;
  onResumed: () => void;
}

export function PlayView({ engines, onReview, onSaved, resume, onResumed }: Props) {
  const [state, setState] = useState<PlayState | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [config, setConfig] = useState<PlayConfig>(loadConfig);
  const [riichi, setRiichi] = useState(false); // 立直の宣言牌を選んでいる
  const [variants, setVariants] = useState<PlayAction[] | null>(null); // チー・ポン・カンの形を選んでいる
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const version = useRef(-1);
  const wantNext = useRef(resume);

  const apply = useCallback((s: PlayState | null) => {
    if (s) version.current = s.version;
    setState(s);
  }, []);

  useEffect(() => {
    api.play().then(async (s) => {
      // 振り返りから戻った時は、次の局を始める
      if (wantNext.current) {
        wantNext.current = false;
        onResumed();
        if (s && s.phase === 'kyoku_end') s = await api.playNext(s.id).catch(() => s);
      }
      apply(s);
    }).catch(() => {}).finally(() => setLoaded(true));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [apply]);

  // 状態の待ち受け(サーバーは変化があるまで応答を待たせる)
  const id = state?.id;
  useEffect(() => {
    if (!id) return;
    let alive = true;
    (async () => {
      while (alive) {
        try {
          const s = await api.playWait(id, version.current);
          if (!alive) return;
          apply(s);
        } catch {
          if (!alive) return;
          setError('サーバーにつながりません(起動し直した場合、打ちかけの対戦は消えています)');
          await new Promise((r) => setTimeout(r, 3000));
        }
      }
    })();
    return () => { alive = false; };
  }, [id, apply]);

  // 手番が変わったら、選びかけを戻す
  const requestKey = state?.request ? `${state.kyoku?.events.length}:${state.request.kind}` : '';
  useEffect(() => { setRiichi(false); setVariants(null); }, [requestKey]);

  const phase = state?.phase;
  useEffect(() => { if (phase === 'kyoku_end' || phase === 'finished') onSaved(); }, [phase, state?.kyokuIndex, onSaved]);

  const send = useCallback(async (a: PlayAction) => {
    if (!state) return;
    setRiichi(false);
    setVariants(null);
    try { apply(await api.playAct(state.id, a)); } catch { /* 入れ違い(自動で進んだ後など)。次の状態を待つ */ }
  }, [state, apply]);

  async function start() {
    setBusy(true);
    setError('');
    localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
    try { apply(await api.playStart(config)); } catch (e) { setError(String(e instanceof Error ? e.message : e)); }
    setBusy(false);
  }

  const k = state?.kyoku ?? null;
  const game = useMemo(() => (state && k ? ({ names: state.names, kyokus: [k] } as Game) : null), [state, k]);
  const actions = state?.request?.actions ?? [];
  const discards = actions.filter((a) => a.type === (riichi ? 'reach' : 'dahai'));

  // 発声: 直前のイベントが鳴き・槓・立直なら、その席の前に出す
  const say = useMemo(() => {
    if (!k || !k.events.length) return null;
    const at = k.events.length - 1;
    for (let i = at; i >= Math.max(0, at - 2); i--) {
      const e = k.events[i];
      if (e.type === 'tsumo' && i === at) continue;
      if (e.type in SAY && 'actor' in e) return { seat: e.actor, text: SAY[e.type], key: i };
      if (e.type === 'dahai' || e.type === 'tsumo') break;
    }
    return null;
  }, [k]);

  // 相手の手出し: 直前の打牌(次の人のツモが続いていてもよい)がツモ切りでなければ、抜ける動きを見せる
  const tedashi = useMemo(() => {
    if (!k || !state) return null;
    let i = k.events.length - 1;
    if (i >= 0 && k.events[i].type === 'tsumo') i--;
    const e = i >= 0 ? k.events[i] : null;
    if (!e || e.type !== 'dahai' || e.tsumogiri || e.actor === state.humanSeat) return null;
    // 鳴いた直後の打牌にはツモ牌が無い
    let j = i - 1;
    while (j >= 0 && k.events[j].type === 'reach') j--;
    const before = j >= 0 ? k.events[j] : null;
    return { seat: e.actor, hadTsumo: !!before && (before.type === 'tsumo' || before.type === 'ankan' || before.type === 'kakan' || before.type === 'dora'), key: i };
  }, [k, state]);

  // 効果音: 新しく進んだ手順のぶんだけ鳴らす(開いた時点までの手順では鳴らさない)
  const [sound, setSound] = useStored('playSound', true);
  const [markTsumogiri, setMarkTsumogiri] = useStored('markTsumogiri', true);
  const heard = useRef<{ key: string; n: number; ended: boolean } | null>(null);
  useEffect(() => {
    if (!state || !k) { heard.current = null; return; }
    const key = `${state.id}:${state.kyokuIndex}`;
    const ended = state.phase !== 'playing';
    const prev = heard.current;
    heard.current = { key, n: k.events.length, ended };
    if (!sound || !prev) return;
    const from = prev.key === key ? prev.n : 0;
    const fresh = k.events.slice(from).filter((e) => e.type !== 'dora' && e.type !== 'reach_accepted').slice(-3);
    fresh.forEach((e, i) => setTimeout(() => playEvent(e), i * 90));
    if (ended && !(prev.key === key && prev.ended)) setTimeout(() => playEnd(k.ends.some((e) => e.type === 'hora')), fresh.length * 90);
  }, [state, k, sound]);

  if (!loaded) return <main className="page" />;

  // ---------------------------------------------------------------- 開始前
  if (!state) {
    const epsOk = !!engines?.epsilon.available;
    return (
      <main className="page play">
        <div className="pageHead"><h2>AI と対戦</h2></div>
        <section className="card setup">
          <h3>相手</h3>
          <div className="setupRow">
            {[0, 1, 2].map((i) => (
              <label key={i} className="field">
                相手 {i + 1}
                <select value={config.opponents[i]} onChange={(e) => setConfig({ ...config, opponents: config.opponents.map((o, j) => (j === i ? (e.target.value as Opponent) : o)) })}>
                  {OPPONENTS.map((o) => <option key={o.id} value={o.id} disabled={o.id !== 'simple' && !epsOk}>{o.label}</option>)}
                </select>
              </label>
            ))}
          </div>
          <ul className="hint notes">
            {OPPONENTS.map((o) => <li key={o.id}><strong>{o.label}</strong>: {o.note}</li>)}
            <li>席(起家)は毎回ランダムです。ルールは天鳳の東南戦(喰いタン・赤あり、25000 点持ち 30000 点返し)。</li>
            <li>miai は相手に選べません(miai の API は「ライブ対戦には使わない」と決められているため)。局後の解析には使います。</li>
            {!epsOk ? <li>Epsilon の準備ができていないので、今はかんたん bot だけ選べます(scripts/setup-epsilon.sh)。</li> : null}
          </ul>

          <h3>打牌スピード</h3>
          <span className="seg wide">
            {SPEEDS.map((s) => <button key={s.id} type="button" className={config.speed === s.id ? 'on' : ''} onClick={() => setConfig({ ...config, speed: s.id })}>{s.label}</button>)}
          </span>

          <h3>振り返り</h3>
          <div className="choices">
            {REVIEWS.map((r) => (
              <label key={r.id} className={`choice${config.review === r.id ? ' on' : ''}`}>
                <input type="radio" name="review" checked={config.review === r.id} onChange={() => setConfig({ ...config, review: r.id })} />
                <span><strong>{r.label}</strong><small>{r.note}</small></span>
              </label>
            ))}
          </div>
          <p className="hint">解析は Epsilon(全員ぶん)と miai(自分の手だけ。1 手 2 秒ほどかかります)で行います。</p>

          <button type="button" className="primary big" onClick={start} disabled={busy}>対戦を始める</button>
          {error ? <p className="message">{error}</p> : null}
        </section>
      </main>
    );
  }

  // ---------------------------------------------------------------- 卓
  const me = state.humanSeat;
  const ended = state.phase !== 'playing';
  const buttons: { label: string; list: PlayAction[]; tone?: string }[] = [];
  const group = (types: string[], label: string, tone?: string) => {
    const list = actions.filter((a) => types.includes(a.type));
    if (list.length) buttons.push({ label, list, tone });
  };
  group(['hora'], state.request?.kind === 'turn' ? 'ツモ' : 'ロン', 'win');
  if (actions.some((a) => a.type === 'reach')) buttons.push({ label: riichi ? 'リーチをやめる' : 'リーチ', list: [], tone: 'riichi' });
  group(['pon'], BUTTON.pon);
  group(['chi'], BUTTON.chi);
  group(['daiminkan', 'ankan', 'kakan'], 'カン');
  group(['ryukyoku'], BUTTON.ryukyoku);
  group(['pass'], BUTTON.pass, 'pass');

  const press = (b: (typeof buttons)[number]) => {
    if (b.tone === 'riichi') { setRiichi(!riichi); setVariants(null); return; }
    if (b.list.length === 1) send(b.list[0]);
    else setVariants(b.list);
  };

  const order = state.final?.order ?? [];
  return (
    <main className="page play">
      <div className="playWrap">
        <div className="playBoard">
          {game && k ? (
            <BoardView
              game={game}
              kyokuIndex={0}
              eventIndex={k.events.length - 1}
              viewpoint={me}
              dahai={null}
              models={[]}
              onViewpoint={() => {}}
              say={ended ? null : say}
              markTsumogiri={markTsumogiri}
              tedashi={ended ? null : tedashi}
              play={ended || !discards.length ? undefined : {
                canDiscard: (pai, tsumo) => discards.some((a) => a.pai === pai && !!a.tsumogiri === tsumo),
                onDiscard: (pai, tsumo) => {
                  const a = discards.find((x) => x.pai === pai && !!x.tsumogiri === tsumo);
                  if (a) send(a);
                },
              }}
            >
              {!ended && (buttons.length || variants) ? (
                <div className="playActions">
                  {variants ? (
                    <>
                      {variants.map((a, i) => (
                        <button key={i} type="button" className="act variant" onClick={() => send(a)}>
                          {(a.consumed ?? []).map((t, j) => <Tile key={j} pai={t} />)}
                        </button>
                      ))}
                      <button type="button" className="act pass" onClick={() => setVariants(null)}>戻る</button>
                    </>
                  ) : buttons.map((b) => (
                    <button key={b.label} type="button" className={`act ${b.tone ?? ''}${b.tone === 'riichi' && riichi ? ' on' : ''}`} onClick={() => press(b)}>{b.label}</button>
                  ))}
                </div>
              ) : null}
              {riichi ? <div className="playHint">リーチして切る牌を選んでください</div> : null}
            </BoardView>
          ) : null}
        </div>

        <aside className="playSide">
          <section className="card">
            <h3>{k ? `${BAKAZE_LABEL[k.bakaze]}${k.kyoku}局 ${k.honba}本場` : ''}</h3>
            <table className="scores">
              <tbody>
                {[0, 1, 2, 3].map((i) => {
                  const seat = (me + i) % 4;
                  return (
                    <tr key={seat} className={seat === me ? 'self' : ''}>
                      <td>{['自分', '下家', '対面', '上家'][i]}</td>
                      <td className="nm">{state.names[seat]}{state.thinking === seat && !ended ? <span className="dots3">…</span> : null}</td>
                      <td className="num2">{state.scores[seat].toLocaleString()}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>

          {state.phase === 'playing' ? (
            <section className="card">
              <h3>自動</h3>
              {([['win', '自動和了'], ['noCalls', '鳴きなし'], ['tsumogiri', 'ツモ切り']] as const).map(([key, label]) => (
                <label key={key} className="check">
                  <input type="checkbox" checked={state.auto[key]} onChange={(e) => api.playAuto(state.id, { [key]: e.target.checked }).then(apply).catch(() => {})} />
                  {label}
                </label>
              ))}
              <p className="hint">手牌を押すと切ります。立直後は自動でツモ切りします。</p>
            </section>
          ) : null}

          <section className="card">
            <h3>表示と音</h3>
            <label className="check"><input type="checkbox" checked={markTsumogiri} onChange={(e) => setMarkTsumogiri(e.target.checked)} />河のツモ切りに色を付ける</label>
            <button type="button" className={`soundBtn${sound ? ' on' : ''}`} aria-pressed={sound} onClick={() => setSound(!sound)}>{sound ? '🔊 効果音 オン' : '🔇 効果音 オフ'}</button>
            <p className="hint">色の無い牌が手出しです。相手の手出しは、手牌のどこか 1 枚が抜ける動きで分かります(抜ける位置はランダム)。</p>
          </section>

          {state.phase === 'kyoku_end' ? (
            <section className="card next">
              <h3>局が終わりました</h3>
              {state.config.review === 'kyoku' ? (
                <>
                  <button type="button" className="primary big" onClick={() => onReview(state.id, state.kyokuIndex)}>この局を振り返る</button>
                  <button type="button" className="ghost" onClick={() => api.playNext(state.id).then(apply).catch(() => {})}>振り返らずに次の局へ</button>
                  <p className="hint">Epsilon と miai の解析を始めています。振り返りの画面で、終わったものから表示されます。</p>
                </>
              ) : (
                <button type="button" className="primary big" onClick={() => api.playNext(state.id).then(apply).catch(() => {})}>次の局へ</button>
              )}
            </section>
          ) : null}

          {state.phase === 'finished' && state.final ? (
            <section className="card next">
              <h3>終局</h3>
              <table className="scores">
                <tbody>
                  {order.map((seat, i) => (
                    <tr key={seat} className={seat === me ? 'self' : ''}>
                      <td>{i + 1}位</td>
                      <td className="nm">{state.names[seat]}</td>
                      <td className="num2">{state.final!.scores[seat].toLocaleString()}</td>
                      <td className="num2">{state.final!.points[seat] > 0 ? '+' : ''}{state.final!.points[seat].toFixed(1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <button type="button" className="primary big" onClick={() => onReview(state.id, 0)}>この半荘を振り返る</button>
              <button type="button" className="ghost" onClick={() => apply(null)}>新しい対戦</button>
            </section>
          ) : null}

          {state.notice ? <p className="hint">{state.notice}</p> : null}
          {state.error || error ? <p className="message">{state.error || error}</p> : null}
          {state.phase !== 'finished' ? <button type="button" className="ghost quit" onClick={() => { if (window.confirm('この対戦をやめて、設定に戻りますか?(終わった局までは保存されています)')) apply(null); }}>対戦をやめる</button> : null}
        </aside>
      </div>
    </main>
  );
}
