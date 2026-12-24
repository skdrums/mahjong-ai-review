import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { junTarget, nextStop } from '../core/board';
import { buildDivergences, type DivergenceItem } from '../core/divergence';
import { gokujanReviewUrl } from '../core/gokujan';
import { nagaViewerUrl } from '../core/naga';
import { paifulViewerUrl } from '../core/paiful';
import { tenhouViewerUrl } from '../core/tenhou';
import { TIERS, TIER_LABEL, buildQueue, reviewKey, selfSeatOf, type QueueItem } from '../core/queue';
import { CAUSE_TAGS, type AiModel, type Decision, type Game, type GameSummary, type Review, type ReviewMap } from '../core/types';
import { BoardView } from './BoardView';
import { PlayView } from './PlayView';
import { useStored } from './useStored';
import { SavedView } from './SavedView';
import { StatsView } from './StatsView';
import { Tile } from './Tile';
import { api, type Engine, type EngineInfo, type Job, type PaifulStatus, type Settings } from './api';
import { MIAI_MODES, MIAI_MODE_LABEL } from '../core/miai';
import { KIND_LABEL, VERDICT_LABEL, actionLabel, junOf, kyokuLabel, pct, toneClass } from './labels';

/** 入力欄にフォーカスがあるか(文字を打っている間は、盤面のキー操作を効かせない) */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target.tagName === 'TEXTAREA') return true;
  // チェックボックスやボタン型の input は文字を打つ欄ではない(押した後もキー操作を効かせる)
  if (target instanceof HTMLInputElement) return !['checkbox', 'radio', 'button', 'submit', 'range'].includes(target.type);
  return false;
}

/** 盤面のキーとして扱うキー */
const VIEWER_KEYS = new Set(['ArrowRight', 'ArrowLeft', ' ', 'w', 's', 'a', 'd', 'Backspace', 'Delete', 'Enter', 'c', 'h']);

// 最後にフォーカスを動かしたのが Tab か(マウスで押した後に残っているだけのフォーカスと見分ける)。
// :focus-visible は、マウスで押したボタンでもキーを押した瞬間に当たるようになるので、ここでは使えない
let focusedByTab = false;
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', () => { focusedByTab = false; }, true);
  window.addEventListener('keydown', (ev) => { if (ev.key === 'Tab') focusedByTab = true; }, true);
}

/** キーボード(Tab)でフォーカスを当てたボタン・リンクか。マウスで押した後に残っているだけのものは含めない */
function isKeyboardFocusedControl(target: EventTarget | null): boolean {
  if (!focusedByTab || !(target instanceof HTMLElement)) return false;
  return !!target.closest("button, a[href], summary, [role='button'], input, select");
}

const EMPTY_REVIEW: Review = { checked: false, tags: [], memo: '', gap: false, updatedAt: '' };

interface Pos {
  k: number;
  e: number;
}

function ActionView({ d, action }: { d: Decision; action: string }) {
  if (d.kind === 'dahai') return <Tile pai={action === d.actual && d.actualTile ? d.actualTile : action} title={actionLabel(d.kind, action)} />;
  return <span className="actionText">{actionLabel(d.kind, action)}</span>;
}

/** 今の局面の判断1つぶんの表(選択肢 × AI) */
function DecisionDetail({ d, models }: { d: Decision; models: AiModel[] }) {
  const shown = models.filter((m) => d.evals[m.id]);
  const actions: string[] = [];
  for (const m of shown) for (const o of d.evals[m.id].options) if (!actions.includes(o.action)) actions.push(o.action);
  const score = (a: string) => Math.max(...shown.map((m) => d.evals[m.id].options.find((o) => o.action === a)?.value ?? 0));
  actions.sort((a, b) => score(b) - score(a));
  const rows = actions.filter((a, i) => i < 6 || a === d.actual);
  return (
    <div className="detail">
      <div className="detailHead">
        <span className="kind">{KIND_LABEL[d.kind]}</span>
        {d.kind === 'call' && d.actualTile ? <Tile pai={d.actualTile} /> : null}
        {shown.map((m) => (
          <span key={m.id} className={`chip v-${d.evals[m.id].verdict}`}>
            {m.label} {VERDICT_LABEL[d.evals[m.id].verdict]}
          </span>
        ))}
      </div>
      <table>
        <thead>
          <tr>
            <th />
            {shown.map((m) => (
              <th key={m.id}>
                <span className={`dot ${toneClass(m, models)}`} />
                {m.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a} className={a === d.actual ? 'actual' : ''}>
              <td className="opt">
                <ActionView d={d} action={a} />
                {a === d.actual ? <span className="me">自分</span> : null}
              </td>
              {shown.map((m) => {
                const ev = d.evals[m.id];
                const v = ev.options.find((o) => o.action === a)?.value ?? 0;
                return (
                  <td key={m.id}>
                    <span className="hbar">
                      <span className={`fill ${toneClass(m, models)}`} style={{ width: `${v * 100}%` }} />
                    </span>
                    <span className={`num${ev.best === a ? ' best' : ''}`}>{pct(v)}</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function App() {
  const [games, setGames] = useState<GameSummary[]>([]);
  const [settings, setSettings] = useState<Settings>({ selfName: 'skdrums', includeC: false, autoEpsilon: true, miaiModes: ['balanced'] });
  const [engines, setEngines] = useState<EngineInfo | null>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [reviews, setReviews] = useState<ReviewMap>({});
  const [game, setGame] = useState<Game | null>(null);
  const [pos, setPos] = useState<Pos>({ k: 0, e: -1 });
  const [viewpoint, setViewpoint] = useState(0);
  const viewpointRef = useRef(viewpoint);
  viewpointRef.current = viewpoint;
  const posRef = useRef(pos);
  posRef.current = pos;
  const [playing, setPlaying] = useState(false); // Space で再生中
  const [selected, setSelected] = useState<string | null>(null); // 選んでいる反省項目(判断 ID)
  const [hideDone, setHideDone] = useState(false);
  const [chrono, setChrono] = useStored('queueChrono', false); // 反省キューを時系列順に並べる
  const [view, setView] = useState<'review' | 'saved' | 'stats' | 'play'>('review');
  // 対戦から振り返りを開いている間は、その対戦の ID(戻るボタンを出す)
  const [playBack, setPlayBack] = useState<string | null>(null);
  const [playResume, setPlayResume] = useState(false);
  // 対戦から開いた時は、反省キューを今打った局だけに絞る(null = 全部の局)
  const [onlyKyoku, setOnlyKyoku] = useState<number | null>(null);
  const [playKyoku, setPlayKyoku] = useState(0);
  const [markTsumogiri, setMarkTsumogiri] = useStored('markTsumogiri', true);
  // AI の解析(手牌の上のゲージ、選択肢の表、一覧の AI の推奨)を見せるか。off にすると、自分で考えてから答えを見られる
  const [showAi, setShowAi] = useStored('showAi', true);
  const showAiRef = useRef(showAi);
  showAiRef.current = showAi;
  const [tab, setTab] = useState<'queue' | 'diverge'>('queue');
  const [divergeAll, setDivergeAll] = useState(false); // AI 同士の違いに他家の判断も含める
  const [importText, setImportText] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [paiful, setPaiful] = useState<PaifulStatus | null>(null);
  const [paifulMessage, setPaifulMessage] = useState('');

  const reloadGames = useCallback(async () => setGames(await api.games()), []);

  // Epsilon の準備(初回の取得)が走っている間は、進み具合を読み直す
  const setupRunning = !!engines?.epsilon.setup?.running || !!engines?.pxr.setup?.running;
  useEffect(() => {
    if (!setupRunning) return;
    const timer = setInterval(() => api.engines().then(setEngines).catch(() => {}), 1000);
    return () => clearInterval(timer);
  }, [setupRunning]);

  useEffect(() => {
    (async () => {
      const [s, r, g] = await Promise.all([api.settings(), api.reviews(), api.games()]);
      api.engines().then(setEngines).catch(() => {});
      api.jobs().then(setJobs).catch(() => {});
      api.paiful().then(setPaiful).catch(() => {});
      setSettings(s);
      setReviews(r);
      setGames(g);
      const fromHash = decodeURIComponent(location.hash.replace(/^#/, ''));
      const first = g.find((x) => x.id === fromHash) ?? g[0];
      if (first) openGame(first.id, s);
    })().catch((e) => setMessage(String(e.message || e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // PAIFUL の牌譜は自分の対局ではないので、手前に置いた席の人を「自分」として反省キューを出す(W / S や名前札で替えられる)
  const selfSeat = game ? (game.sources.paiful ? viewpoint : selfSeatOf(game.names, settings.selfName)) : 0;
  const fullQueue = useMemo(() => (game ? buildQueue(game, { seat: selfSeat, includeC: settings.includeC }) : []), [game, selfSeat, settings.includeC]);
  const queue = useMemo(() => (onlyKyoku == null ? fullQueue : fullQueue.filter((it) => it.decision.kyoku === onlyKyoku)), [fullQueue, onlyKyoku]);
  const isDone = useCallback((it: QueueItem) => !!(game && reviews[reviewKey(game.id, it.decision.id)]?.checked), [game, reviews]);
  // 並び: 優先度順(段ごと)か、時系列順(局 → 手順)
  const ordered = useMemo(
    () => (chrono ? [...queue].sort((a, b) => a.decision.kyoku - b.decision.kyoku || a.decision.event - b.decision.event) : queue),
    [queue, chrono],
  );
  const visible = useMemo(() => ordered.filter((it) => !hideDone || !isDone(it) || it.decision.id === selected), [ordered, hideDone, isDone, selected]);
  // 記録(タグ・メモ・保存)を付ける相手。キューに無い判断(AI 同士の違い、保存から開いたもの)でも付けられる
  const current = useMemo(() => {
    const decision = game?.decisions.find((d) => d.id === selected);
    return decision ? { decision } : null;
  }, [game, selected]);
  const fullDiverge = useMemo(() => (game ? buildDivergences(game, { seat: divergeAll ? undefined : selfSeat }) : []), [game, divergeAll, selfSeat]);
  const diverge = useMemo(() => (onlyKyoku == null ? fullDiverge : fullDiverge.filter((it) => it.decision.kyoku === onlyKyoku)), [fullDiverge, onlyKyoku]);
  /** N / P で動く並び(開いているタブのもの) */
  const list: { decision: Decision }[] = tab === 'queue' ? visible : diverge;

  const goToItem = useCallback((it: { decision: Decision }) => {
    setSelected(it.decision.id);
    setPos({ k: it.decision.kyoku, e: it.decision.event });
    setViewpoint(it.decision.seat);
  }, []);

  async function openGame(id: string, s: Settings = settings, decisionId?: string) {
    const g = await api.game(id);
    setOnlyKyoku(null);
    const seat = selfSeatOf(g.names, s.selfName);
    setGame(g);
    setView('review');
    setViewpoint(seat);
    location.hash = encodeURIComponent(id);
    const target = decisionId ? g.decisions.find((d) => d.id === decisionId) : undefined;
    const q = buildQueue(g, { seat, includeC: s.includeC });
    if (target) {
      // 保存の一覧から: その判断の局面を開く。キューに無い判断なら「AI同士の違い」側で選ぶ
      setTab(q.some((it) => it.decision.id === target.id) ? 'queue' : 'diverge');
      if (target.seat !== seat) setDivergeAll(true);
      setSelected(target.id);
      setPos({ k: target.kyoku, e: target.event });
      setViewpoint(target.seat);
    } else if (q.length) {
      setSelected(q[0].decision.id);
      setPos({ k: q[0].decision.kyoku, e: q[0].decision.event });
    } else {
      setSelected(null);
      setPos({ k: 0, e: -1 });
    }
  }

  const step = useCallback(
    (dir: 1 | -1) => {
      if (!game) return;
      setPos((p) => {
        const k = game.kyokus[p.k];
        if (dir === 1 && p.e >= k.events.length - 1) return p.k < game.kyokus.length - 1 ? { k: p.k + 1, e: -1 } : p;
        if (dir === -1 && p.e <= -1) return p.k > 0 ? { k: p.k - 1, e: game.kyokus[p.k - 1].events.length - 1 } : p;
        return { k: p.k, e: nextStop(k, p.e, dir) };
      });
    },
    [game],
  );
  /** 一巡: 手前の席の次(前)の切り番へ。この局に無ければ局の端、端にいれば隣の局へ */
  const stepJun = useCallback(
    (dir: 1 | -1) => {
      if (!game) return;
      const p = posRef.current;
      const target = junTarget(game.kyokus[p.k], p.e, dir, viewpointRef.current);
      if (target === null) step(dir);
      else setPos({ k: p.k, e: target });
    },
    [game, step],
  );
  const stepKyoku = useCallback(
    (dir: 1 | -1) => {
      if (!game) return;
      setPos((p) => ({ k: Math.max(0, Math.min(game.kyokus.length - 1, p.k + dir)), e: -1 }));
    },
    [game],
  );
  const stepItem = useCallback(
    (dir: 1 | -1) => {
      if (!list.length) return;
      const i = list.findIndex((it) => it.decision.id === selected);
      const next = list[Math.max(0, Math.min(list.length - 1, i < 0 ? 0 : i + dir))];
      if (next) goToItem(next);
    },
    [list, selected, goToItem],
  );

  const saveReview = useCallback(
    async (patch: Partial<Review>) => {
      if (!game || !current) return;
      const key = reviewKey(game.id, current.decision.id);
      const next = { ...(reviews[key] ?? EMPTY_REVIEW), ...patch };
      setReviews((r) => ({ ...r, [key]: next }));
      try {
        await api.saveReview(key, next);
        if ('checked' in patch) reloadGames();
      } catch (e) {
        setMessage(`保存に失敗しました: ${e instanceof Error ? e.message : e}`);
      }
    },
    [game, current, reviews, reloadGames],
  );

  const checkAndNext = useCallback(async () => {
    if (!current) return;
    const i = ordered.findIndex((it) => it.decision.id === current.decision.id);
    const next = ordered.slice(i + 1).find((it) => !isDone(it));
    await saveReview({ checked: true });
    if (next) goToItem(next);
  }, [current, ordered, isDone, saveReview, goToItem]);

  useEffect(() => {
    // 牌譜ビューアのキーは PAIFUL と同じ割り当て(ramu の GameBoard)。A / D だけは、打牌時間が無いので長考の代わりに反省項目へ飛ぶ
    const onKey = (ev: KeyboardEvent) => {
      if (view !== 'review' || !game) return;
      if (isTyping(ev.target)) {
        // メモを書いている途中: Esc で欄を抜ければ、キー操作に戻れる
        if (ev.key === 'Escape') (ev.target as HTMLElement).blur();
        return;
      }
      if (ev.metaKey || ev.ctrlKey || ev.altKey || !VIEWER_KEYS.has(ev.key)) return;
      // Tab で選んだボタンやリンクの上では、Enter / Space はそのボタンを押す操作のまま
      if ((ev.key === 'Enter' || ev.key === ' ') && isKeyboardFocusedControl(ev.target)) return;
      // マウスで押したボタン・チェック・選択欄にフォーカスが残っていても盤面を動かす。
      // 残したままだと Space でもう一度押されたり、矢印で選択欄が動いたりするので外す
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && focused !== document.body) focused.blur();
      switch (ev.key) {
        case 'ArrowRight': ev.preventDefault(); ev.shiftKey ? stepJun(1) : step(1); break;
        case 'ArrowLeft': ev.preventDefault(); ev.shiftKey ? stepJun(-1) : step(-1); break;
        case ' ': ev.preventDefault(); setPlaying((p) => !p); break;
        // 視点の回転
        case 'w': setViewpoint((v) => (v + 3) % 4); break;
        case 's': setViewpoint((v) => (v + 1) % 4); break;
        // 前・次の反省項目(PAIFUL では長考)
        case 'a': stepItem(-1); break;
        case 'd': stepItem(1); break;
        // 局の移動。Mac の delete は Backspace として届く
        case 'Backspace': case 'Delete': ev.preventDefault(); stepKyoku(-1); break;
        case 'Enter':
          ev.preventDefault();
          stepKyoku(1);
          break;
        // PAIFUL に無いキー: チェックして次へ
        case 'c': if (tab === 'queue') checkAndNext(); break;
        // PAIFUL に無いキー: AI の解析を出す・隠す
        case 'h': setShowAi(!showAiRef.current); break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [step, stepJun, stepKyoku, stepItem, checkAndNext, setShowAi, tab, view, game]);

  // Space の再生: 1 秒ごとに 1 手進める。半荘の最後まで行ったら止まる
  useEffect(() => {
    if (!playing || view !== 'review' || !game) return;
    const timer = setInterval(() => {
      const p = posRef.current;
      if (p.k >= game.kyokus.length - 1 && p.e >= game.kyokus[p.k].events.length - 1) setPlaying(false);
      else step(1);
    }, 1000);
    return () => clearInterval(timer);
  }, [playing, view, game, step]);
  useEffect(() => { setPlaying(false); }, [game?.id, view]);

  // 解析のジョブ。走っている間は 2 秒ごとに見て、終わったら開いている対局を読み直す
  const active = jobs.some((j) => j.status === 'running' || j.status === 'queued');
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(async () => {
      const next = await api.jobs().catch(() => null);
      if (!next) return;
      setJobs((prev) => {
        const finished = next.filter((j) => j.status === 'done' && prev.some((p) => p.id === j.id && p.status !== 'done'));
        if (finished.length) {
          reloadGames();
          if (game && finished.some((j) => j.gameId === game.id)) api.game(game.id).then(setGame).catch(() => {});
        }
        return next;
      });
    }, 2000);
    return () => clearInterval(timer);
  }, [active, game, reloadGames]);

  /** 対戦から: その局を牌譜ビューアで開く(解析は走り始めているので、ジョブも見始める) */
  async function reviewFromPlay(gameId: string, kyokuIndex: number) {
    api.jobs().then(setJobs).catch(() => {});
    await openGame(gameId, settings);
    setPlayBack(gameId);
    setPlayKyoku(kyokuIndex);
    setOnlyKyoku(kyokuIndex);
    setTab('queue');
    setSelected(null);
    setPos({ k: kyokuIndex, e: -1 });
    openFirst.current = true;
  }

  // 対戦の振り返り: その局の反省項目が出てきたら(解析は後から届く)、最初の 1 件を開く。開くのは 1 回だけ
  // (その後は盤面を動かすと選択が外れることがあるので、そのたびに引き戻さない)
  const openFirst = useRef(false);
  useEffect(() => {
    if (!openFirst.current || view !== 'review' || !playBack || onlyKyoku == null || !visible.length) return;
    openFirst.current = false;
    goToItem(visible[0]);
  }, [view, playBack, onlyKyoku, visible, goToItem]);

  async function analyze(engine: Engine) {
    if (!game) return;
    try {
      const job = await api.analyze(game.id, engine);
      setJobs((prev) => [...prev.filter((j) => j.id !== job.id), job]);
    } catch (e) {
      setMessage(String(e instanceof Error ? e.message : e));
    }
  }

  async function doImport() {
    const urls = importText.split(/\s+/).filter(Boolean);
    if (!urls.length) return;
    setBusy(true);
    setMessage('');
    try {
      const results = await api.importGames(urls);
      const ng = results.filter((r) => !r.ok);
      setMessage(ng.length ? ng.map((r) => `取り込めませんでした: ${r.error}`).join(' / ') : `${results.length}件を取り込みました`);
      if (!ng.length) setImportText('');
      await reloadGames();
      api.jobs().then(setJobs).catch(() => {});
      const ok = results.find((r) => r.ok);
      if (ok?.gameId) await openGame(ok.gameId);
    } catch (e) {
      setMessage(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  }

  /** PAIFUL の牌譜のファイル(JSON)を取り込む */
  async function importFile(file: File) {
    setBusy(true);
    setMessage('');
    try {
      let doc: unknown;
      try {
        doc = JSON.parse(await file.text());
      } catch {
        throw new Error('JSON として読めないファイルです');
      }
      const r = await api.importPaifulFile(file.name, doc);
      if (!r.ok) throw new Error(`取り込めませんでした: ${r.error}`);
      setMessage(r.existing ? 'もう取り込んである試合です' : '1件を取り込みました');
      await reloadGames();
      api.jobs().then(setJobs).catch(() => {});
      if (r.gameId) await openGame(r.gameId);
    } catch (e) {
      setMessage(String(e instanceof Error ? e.message : e));
    } finally {
      setBusy(false);
    }
  }

  async function paifulLogin(form: HTMLFormElement) {
    const data = new FormData(form);
    setPaifulMessage('');
    try {
      setPaiful(await api.paifulLogin(String(data.get('email') || ''), String(data.get('password') || '')));
      form.reset();
    } catch (e) {
      setPaifulMessage(String(e instanceof Error ? e.message : e));
    }
  }

  async function changeSettings(patch: Partial<Settings>) {
    const s = await api.saveSettings(patch);
    setSettings(s);
    reloadGames();
  }

  // 今の局面で、手前の席がした判断
  const here = useMemo(
    () => (game ? game.decisions.filter((d) => d.kyoku === pos.k && d.event === pos.e && d.seat === viewpoint) : []),
    [game, pos, viewpoint],
  );
  const dahaiHere = here.find((d) => d.kind === 'dahai') ?? null;

  // 盤面に合わせて選択を動かす: 今の局面に手前の席の判断があればそれを選ぶ(一覧にあるものを優先)。無ければ選択を外す。
  // これで、1 手ずつ見ていて反省項目の局面に来ると一覧のその項目が光り、記録(保存・タグ・メモ)もその局面に付く
  const listIds = useMemo(() => new Set(list.map((it) => it.decision.id)), [list]);
  useEffect(() => {
    if (!game) return;
    if (selected && here.some((d) => d.id === selected)) return;
    const next = here.find((d) => listIds.has(d.id)) ?? dahaiHere ?? here[0] ?? null;
    setSelected(next ? next.id : null);
  }, [game, here, dahaiHere, listIds, selected]);
  // 選ばれた項目が一覧の見える所に来るようにする
  useEffect(() => {
    if (selected) document.querySelector('.queueList .item.on')?.scrollIntoView({ block: 'nearest' });
  }, [selected, tab, chrono]);
  const review = game && current ? reviews[reviewKey(game.id, current.decision.id)] ?? EMPTY_REVIEW : EMPTY_REVIEW;
  const doneCount = queue.filter(isDone).length;

  return (
    <div className="app">
      <aside className="side">
        <h1>麻雀AIレビュー</h1>
        <nav className="nav">
          <button type="button" className={view === 'review' ? 'on' : ''} onClick={() => setView('review')}>反省</button>
          <button type="button" className={view === 'saved' ? 'on' : ''} onClick={() => setView('saved')}>保存</button>
          <button type="button" className={view === 'stats' ? 'on' : ''} onClick={() => setView('stats')}>統計</button>
          <button type="button" className={view === 'play' ? 'on' : ''} onClick={() => setView('play')}>対戦</button>
        </nav>
        <section>
          <h2>対局</h2>
          <ul className="games">
            {games.map((g) => (
              <li key={g.id}>
                <button type="button" className={game?.id === g.id ? 'on' : ''} onClick={() => openGame(g.id)}>
                  <span className="date">{g.date}時</span>
                  {g.title ? <span className="rank title" title={g.title}>{g.title}</span> : <span className="rank">{g.rank}位 {g.finalScores[g.selfSeat].toLocaleString()}</span>}
                  <span className={`prog${g.queue.total && g.queue.done >= g.queue.total ? ' done' : ''}`}>
                    {g.queue.done}/{g.queue.total}
                  </span>
                </button>
              </li>
            ))}
            {!games.length ? <li className="empty">まだ対局がありません。下に天鳳の牌譜リンク、NAGA の解析レポートの URL、PAIFUL の牌譜のリンクのどれかを貼ってください。</li> : null}
          </ul>
        </section>
        <section>
          <h2>取り込み</h2>
          <textarea value={importText} onChange={(e) => setImportText(e.target.value)} placeholder="天鳳の牌譜リンク、NAGA の解析レポートの URL、極雀の検討ページのリンク、PAIFUL の牌譜のリンク(改行で複数)" rows={3} />
          <button type="button" className="primary" onClick={doImport} disabled={busy || !importText.trim()}>
            {busy ? '取り込み中…' : '取り込む'}
          </button>
          <label className={`fileImport${busy ? ' disabled' : ''}`}>
            PAIFUL の牌譜ファイルを取り込む
            <input type="file" accept=".json,application/json" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importFile(f); }} />
          </label>
          {message ? <p className="message">{message}</p> : null}
        </section>
        <section>
          <h2>設定</h2>
          <label className="field">
            自分の名前
            <input defaultValue={settings.selfName} key={settings.selfName} onBlur={(e) => e.target.value.trim() !== settings.selfName && changeSettings({ selfName: e.target.value })} />
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.includeC} onChange={(e) => changeSettings({ includeC: e.target.checked })} />
            1つのAIとだけ不一致(C)も出す
          </label>
          <label className="check">
            <input type="checkbox" checked={settings.autoEpsilon} onChange={(e) => changeSettings({ autoEpsilon: e.target.checked })} />
            取り込んだら Epsilon でも解析する
          </label>
          <div className="field modes">
            miai のモード
            {MIAI_MODES.map((mode) => (
              <label key={mode} className="check">
                <input
                  type="checkbox"
                  checked={settings.miaiModes.includes(mode)}
                  onChange={(e) => changeSettings({ miaiModes: e.target.checked ? [...settings.miaiModes, mode] : settings.miaiModes.filter((x) => x !== mode) })}
                />
                {MIAI_MODE_LABEL[mode]}
              </label>
            ))}
          </div>
        </section>
        {paiful?.configured ? (
          <section>
            <h2>PAIFUL</h2>
            {paiful.email ? (
              <p className="paifulUser">
                {paiful.email} でログイン中
                <button type="button" onClick={() => api.paifulLogout().then(setPaiful).catch(() => {})}>ログアウト</button>
              </p>
            ) : (
              <form className="paifulLogin" onSubmit={(e) => { e.preventDefault(); paifulLogin(e.currentTarget); }}>
                <p className="hint">牌譜のリンクを取り込むには、PAIFUL の会員のログインが要ります。パスワードは保存しません。</p>
                <input name="email" type="email" placeholder="メールアドレス" autoComplete="username" required />
                <input name="password" type="password" placeholder="パスワード" autoComplete="current-password" required />
                <button type="submit">ログイン</button>
              </form>
            )}
            {paifulMessage ? <p className="message">{paifulMessage}</p> : null}
          </section>
        ) : null}
        <section className="keys">
          <h2>キー操作</h2>
          <p>← → 1手 / Shift+← → 1巡</p>
          <p>Space 再生・停止</p>
          <p>W S 視点を回す</p>
          <p>A D 前・次の反省項目</p>
          <p>Delete Enter 前・次の局</p>
          <p>C チェックして次へ</p>
          <p>H AIの解析を出す・隠す</p>
        </section>
      </aside>

      {view === 'saved' ? (
        <SavedView onOpen={(gameId, decisionId) => openGame(gameId, settings, decisionId)} />
      ) : view === 'stats' ? (
        <StatsView />
      ) : view === 'play' ? (
        <PlayView engines={engines} onReview={reviewFromPlay} onSaved={reloadGames} resume={playResume} onResumed={() => setPlayResume(false)} />
      ) : game ? (
        <>
          <main className="main">
            {playBack && game.id === playBack ? (
              <div className="playBack">
                <span>対戦の振り返り中です。解析が終わったものから表示されます。</span>
                <label className="check inline"><input type="checkbox" checked={onlyKyoku != null} onChange={(e) => setOnlyKyoku(e.target.checked ? playKyoku : null)} />今打った局だけ</label>
                <button type="button" className="primary" onClick={() => { setPlayResume(true); setPlayBack(null); setView('play'); }}>対戦に戻る(次の局へ)</button>
              </div>
            ) : null}
            <div className="toolbar">
              <button type="button" onClick={() => stepKyoku(-1)}>◀◀ 前の局</button>
              <button type="button" onClick={() => step(-1)}>◀</button>
              <span className="where">
                {kyokuLabel(game.kyokus[pos.k])} ・ {Math.max(0, pos.e + 1)}/{game.kyokus[pos.k].events.length}
              </span>
              <button type="button" onClick={() => step(1)}>▶</button>
              <button type="button" onClick={() => stepKyoku(1)}>次の局 ▶▶</button>
              <label className="check inline"><input type="checkbox" checked={markTsumogiri} onChange={(e) => setMarkTsumogiri(e.target.checked)} />ツモ切りに色</label>
              <label className="check inline" title="AI の解析(ゲージ・選択肢の表・一覧の推奨)を出す・隠す(H キー)"><input type="checkbox" checked={showAi} onChange={(e) => setShowAi(e.target.checked)} />AIの解析</label>
              <span className="legend">
                {showAi ? game.models.map((m) => (
                  <span key={m.id}>
                    <span className={`dot ${toneClass(m, game.models)}`} />
                    {m.label}
                  </span>
                )) : null}
              </span>
              {game.sources.naga ? (
                <a href={nagaViewerUrl(game.sources.naga)} target="_blank" rel="noreferrer">NAGAで開く</a>
              ) : null}
              {game.sources.gokujan ? (
                <a href={gokujanReviewUrl(game.sources.gokujan)} target="_blank" rel="noreferrer">極雀で開く</a>
              ) : null}
              {game.sources.paiful && paifulViewerUrl(game.sources.paiful) ? (
                <a href={paifulViewerUrl(game.sources.paiful)!} target="_blank" rel="noreferrer">PAIFULで開く</a>
              ) : null}
              {game.sources.play || game.sources.paiful ? null : <a href={tenhouViewerUrl(game.id, selfSeat)} target="_blank" rel="noreferrer">天鳳で開く</a>}
            </div>
            <BoardView game={game} kyokuIndex={pos.k} eventIndex={pos.e} viewpoint={viewpoint} dahai={dahaiHere} models={showAi ? game.models : []} onViewpoint={setViewpoint} markTsumogiri={markTsumogiri} />
            <div className="details">
              {showAi ? here.map((d) => (
                <DecisionDetail key={d.id} d={d} models={game.models} />
              )) : null}
              {!here.length ? <p className="hint">この局面に手前の席の判断はありません。</p>
                : !showAi ? <p className="hint">AI の解析を隠しています(「AIの解析」か H キーで出せます)。</p> : null}
            </div>
          </main>

          <aside className="queue">
            <div className="queueHead">
              <div className="tabs">
                <button type="button" className={tab === 'queue' ? 'on' : ''} onClick={() => setTab('queue')}>
                  反省キュー <span className="prog">{doneCount}/{queue.length}</span>
                </button>
                <button type="button" className={tab === 'diverge' ? 'on' : ''} onClick={() => setTab('diverge')}>
                  AI同士の違い <span className="prog">{diverge.length}</span>
                </button>
              </div>
              {tab === 'queue' ? (
                <span className="queueOpts">
                  <label className="check">
                    <input type="checkbox" checked={chrono} onChange={(e) => setChrono(e.target.checked)} />
                    時系列順
                  </label>
                  <label className="check">
                    <input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} />
                    済みを隠す
                  </label>
                </span>
              ) : (
                <label className="check">
                  <input type="checkbox" checked={divergeAll} onChange={(e) => setDivergeAll(e.target.checked)} />
                  他家の局面も
                </label>
              )}
            </div>
            <div className="engines">
              {/* miai は局面を外のサーバーに送るので、PAIFUL の牌譜には出さない */}
              {((game.sources.paiful ? ['epsilon', 'pxr'] : ['epsilon', 'miai', 'pxr']) as Engine[]).map((engine) => {
                const job = jobs.find((j) => j.id === `${game.id}:${engine}`);
                const has = game.models.some((m) => m.engine === engine);
                const info = engines?.[engine];
                const running = job && (job.status === 'running' || job.status === 'queued');
                const label = engine === 'epsilon' ? 'Epsilon' : engine === 'pxr' ? 'pxr' : 'miai';
                return (
                  <div key={engine} className="engine">
                    <button type="button" disabled={!!running || info?.available === false} onClick={() => analyze(engine)}>
                      {running ? `${label} 解析中 ${job.status === 'queued' ? '(待ち)' : `${job.progress}%`}` : `${label}で${has ? '解析し直す' : '解析'}`}
                    </button>
                    {info?.available === false ? (
                      info.setup?.running ? <small>準備中… {info.setup.step} {info.setup.percent}%</small>
                        : info.setup?.possible ? (
                          <>
                            <button type="button" onClick={() => api.setupEngine(engine === 'pxr' ? 'pxr' : 'epsilon').then(setEngines).catch(() => {})}>{label} を準備する</button>
                            <small className={info.setup.error ? 'err' : undefined}>
                              {info.setup.error || (engine === 'pxr' ? '初回だけ。Python・pxr-mahjong・PyTorch・重みを取得します(約 250MB、入れた後は約 1GB。数分かかります)' : '初回だけ。Java と重み(約 60MB)を取得します')}
                            </small>
                          </>
                        ) : <small>準備がまだ({info.reason})</small>
                    ) : null}
                    {job?.status === 'failed' ? <small className="err">{job.error}</small> : null}
                    {job?.status === 'done' && job.note ? <small className="err">{job.note}</small> : null}
                    {!running && has && job?.status !== 'failed' ? <small>済み</small> : null}
                  </div>
                );
              })}
            </div>
            {tab === 'diverge' ? (
              <div className="queueList">
                <p className="hint">AI が別々の手を、互いに相手の手を低く見ながら推している判断です(自分の手は関係なし)。割れ具合の大きい順。</p>
                <ul>
                  {diverge.map((it: DivergenceItem) => {
                    const d = it.decision;
                    const k = game.kyokus[d.kyoku];
                    return (
                      <li key={d.id}>
                        <button type="button" className={`item diverge${selected === d.id ? ' on' : ''}`} onClick={() => goToItem(it)}>
                          <span className="whereK">
                            {kyokuLabel(k)}
                            <small>{junOf(k, d)}巡目 ・ {KIND_LABEL[d.kind]}{d.seat !== selfSeat ? ` ・ ${game.names[d.seat]}` : ''}</small>
                          </span>
                          <span className="picks">
                            {!showAi ? <span className="aiHidden">?</span> : it.picks.map((p) => (
                              <span key={p.action} className="pick">
                                <span className="dots">
                                  {p.models.map((id) => {
                                    const m = game.models.find((x) => x.id === id);
                                    return m ? <span key={id} className={`dot ${toneClass(m, game.models)}`} title={m.label} /> : null;
                                  })}
                                </span>
                                <ActionView d={d} action={p.action} />
                              </span>
                            ))}
                          </span>
                          <span className="loss">{pct(it.score)}</span>
                          <span className="mark">{reviews[reviewKey(game.id, d.id)]?.gap ? '★' : ''}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
                {!diverge.length ? (
                  <p className="hint">{game.models.length < 2 ? 'AI が 2 つ以上入ると出ます。' : `極端に割れた判断はありません${divergeAll ? '' : '(「他家の局面も」で 4 人ぶんを見られます)'}。`}</p>
                ) : null}
              </div>
            ) : (
            <div className="queueList">
              {(chrono ? [null] : TIERS).map((tier) => {
                const items = tier ? visible.filter((it) => it.tier === tier) : visible;
                if (!items.length) return null;
                return (
                  <div key={tier ?? 'all'}>
                    {tier ? (
                      <h3>
                        <span className={`tier tier${tier}`}>{tier}</span>
                        {TIER_LABEL[tier]}
                        <span className="count">{items.length}</span>
                      </h3>
                    ) : null}
                    <ul>
                      {items.map((it) => {
                        const d = it.decision;
                        const k = game.kyokus[d.kyoku];
                        const bests = [...new Set(it.disagree.map((id) => d.evals[id].best))];
                        return (
                          <li key={d.id}>
                            <button type="button" className={`item${selected === d.id ? ' on' : ''}${isDone(it) ? ' done' : ''}`} onClick={() => goToItem(it)}>
                              <span className="whereK">
                                {kyokuLabel(k)}
                                <small>{tier ? null : <span className={`tier tier${it.tier} small`}>{it.tier}</span>}{junOf(k, d)}巡目 ・ {KIND_LABEL[d.kind]}</small>
                              </span>
                              <span className="vs">
                                <ActionView d={d} action={d.actual} />
                                <span className="arrow">→</span>
                                {showAi ? bests.map((a) => (
                                  <ActionView key={a} d={d} action={a} />
                                )) : <span className="aiHidden">?</span>}
                              </span>
                              <span className="loss">{pct(it.loss)}</span>
                              <span className="mark">{reviews[reviewKey(game.id, d.id)]?.gap ? '★' : ''}{isDone(it) ? '✓' : ''}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
              {!queue.length ? <p className="hint">{game.models.length ? 'AI と食い違った判断はありません。' : 'AI の解析がまだありません。上のボタンで解析すると、ここに反省キューが出ます。'}</p> : null}
            </div>
            )}

            {current ? (
              <div className="review">
                <h3>この判断の記録</h3>
                <div className="tags">
                  {CAUSE_TAGS.map((t) => (
                    <button
                      key={t}
                      type="button"
                      className={`tag${review.tags.includes(t) ? ' on' : ''}`}
                      onClick={() => saveReview({ tags: review.tags.includes(t) ? review.tags.filter((x) => x !== t) : [...review.tags, t] })}
                    >
                      {t}
                    </button>
                  ))}
                </div>
                <label className="check">
                  <input type="checkbox" checked={review.gap} onChange={(e) => saveReview({ gap: e.target.checked })} />
                  ★ 保存する(「保存」の一覧に出る)
                </label>
                <textarea
                  key={current.decision.id}
                  defaultValue={review.memo}
                  placeholder="メモ(なぜそう打ったか、次はどうするか)"
                  rows={3}
                  onBlur={(e) => e.target.value !== review.memo && saveReview({ memo: e.target.value })}
                />
                <div className="reviewButtons">
                  {tab === 'queue' ? (
                    <button type="button" className="primary" onClick={checkAndNext}>
                      {review.checked ? '次へ' : 'チェックして次へ'}
                    </button>
                  ) : null}
                  {review.checked ? (
                    <button type="button" onClick={() => saveReview({ checked: false })}>チェックを外す</button>
                  ) : null}
                </div>
              </div>
            ) : (
              <p className="hint reviewNone">この局面に手前の席の判断はありません。判断のある局面(自分の手番や鳴ける場面)に来ると、ここで保存・タグ・メモを付けられます。</p>
            )}
          </aside>
        </>
      ) : (
        <main className="main emptyMain">
          <p>左の「取り込み」に天鳳の牌譜リンクか NAGA の解析レポートの URL を貼ると、牌譜と反省キューが開きます。</p>
        </main>
      )}
    </div>
  );
}
