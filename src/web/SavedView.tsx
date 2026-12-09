// 保存した判断の一覧(対局をまたぐ)。その局面の盤面をカードにして並べる。カードを押すと、その対局のその局面を開く。
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CAUSE_TAGS, type Game, type SavedItem } from '../core/types';
import { BAKAZE_LABEL } from '../core/tiles';
import { BoardView } from './BoardView';
import { Tile } from './Tile';
import { api } from './api';
import { KIND_LABEL, actionLabel, toneClass } from './labels';

function Action({ item, action }: { item: SavedItem; action: string }) {
  const d = item.decision;
  if (d.kind === 'dahai') return <Tile pai={action === d.actual && d.actualTile ? d.actualTile : action} title={actionLabel(d.kind, action)} />;
  return <span className="actionText">{actionLabel(d.kind, action)}</span>;
}

// 横に並べる数。選んだ数で画面の幅いっぱいに並べ、盤面はカードの幅に合わせて縮める
const COLUMN_CHOICES = [2, 3, 4, 5];
const COLUMNS_KEY = 'savedColumns';
/** 盤面の部品の元の一辺(styles.css の --board) */
const BOARD_PX = 700;
/** カードの内側の余白と枠(左右の合計) */
const CARD_PAD = 22;
const GRID_GAP = 14;

function loadColumns(): number {
  const n = Number(localStorage.getItem(COLUMNS_KEY));
  return COLUMN_CHOICES.includes(n) ? n : 2;
}

export function SavedView({ onOpen }: { onOpen: (gameId: string, decisionId: string) => void }) {
  const [items, setItems] = useState<SavedItem[] | null>(null);
  const [tag, setTag] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [columns, setColumns] = useState(loadColumns);
  const gridRef = useRef<HTMLUListElement>(null);
  const [scale, setScale] = useState(0.6);

  // 一覧の幅と並べる数から、盤面の倍率を決める
  useLayoutEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const fit = () => {
      const card = (el.clientWidth - GRID_GAP * (columns - 1)) / columns;
      setScale(Math.max(0.2, (card - CARD_PAD) / BOARD_PX));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [columns]);

  const chooseColumns = (n: number) => {
    setColumns(n);
    localStorage.setItem(COLUMNS_KEY, String(n));
  };

  useEffect(() => {
    api.saved().then(setItems).catch((e) => setError(String(e.message || e)));
  }, []);

  const tagCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const it of items ?? []) for (const t of it.review.tags) c[t] = (c[t] || 0) + 1;
    return c;
  }, [items]);
  const shown = (items ?? []).filter((it) => !tag || it.review.tags.includes(tag));

  return (
    <main className="page">
      <div className="pageHead">
        <h2>保存した判断</h2>
        <span className="count">{items ? `${shown.length} 件` : ''}</span>
        <span className="seg" title="横に並べる数">
          {COLUMN_CHOICES.map((n) => (
            <button key={n} type="button" className={columns === n ? 'on' : ''} onClick={() => chooseColumns(n)}>{n}列</button>
          ))}
        </span>
      </div>
      <div className="tags">
        <button type="button" className={`tag${tag === null ? ' on' : ''}`} onClick={() => setTag(null)}>すべて</button>
        {CAUSE_TAGS.filter((t) => tagCounts[t]).map((t) => (
          <button key={t} type="button" className={`tag${tag === t ? ' on' : ''}`} onClick={() => setTag(tag === t ? null : t)}>
            {t} {tagCounts[t]}
          </button>
        ))}
      </div>
      {error ? <p className="message">{error}</p> : null}
      {items && !items.length ? (
        <p className="hint">まだ保存した判断はありません。反省キューや「AI同士の違い」で判断を開いて「保存する」に印を付けると、ここに並びます。</p>
      ) : null}
      <ul className={`savedGrid cols${columns}`} ref={gridRef} style={{ '--mini': scale, '--cols': columns } as React.CSSProperties}>
        {shown.map((it) => {
          const d = it.decision;
          // AI の最善手ごとに、推している AI をまとめる(自分の手と同じものは出さない)
          const picks = new Map<string, string[]>();
          for (const m of it.models) {
            const ev = d.evals[m.id];
            if (ev && ev.best !== d.actual) picks.set(ev.best, [...(picks.get(ev.best) ?? []), m.id]);
          }
          // 盤面の部品は半荘を受け取るので、この局だけの半荘として渡す
          const mini = { names: it.names, kyokus: [it.kyokuData] } as Game;
          const open = () => onOpen(it.gameId, d.id);
          return (
            <li key={it.key}>
              <div
                className="savedCard"
                role="button"
                tabIndex={0}
                onClick={open}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    open();
                  }
                }}
              >
                <div className="when">
                  <strong>
                    {BAKAZE_LABEL[it.bakaze]}{it.kyoku}局 {it.honba}本場 ・ {it.jun}巡目 ・ {KIND_LABEL[d.kind]}
                    {it.isSelf ? '' : ` ・ ${it.seatName}`}
                  </strong>
                  <small>{it.date}時</small>
                </div>
                <div className="mini">
                  <BoardView game={mini} kyokuIndex={0} eventIndex={d.event} viewpoint={d.seat} dahai={d.kind === 'dahai' ? d : null} models={it.models} onViewpoint={() => {}} />
                </div>
                <div className="vs">
                  <Action item={it} action={d.actual} />
                  {picks.size ? <span className="arrow">→</span> : <span className="same">AI と同じ</span>}
                  {[...picks.entries()].map(([action, ids]) => (
                    <span key={action} className="pick">
                      <span className="dots">
                        {ids.map((id) => {
                          const m = it.models.find((x) => x.id === id)!;
                          return <span key={id} className={`dot ${toneClass(m, it.models)}`} title={m.label} />;
                        })}
                      </span>
                      <Action item={it} action={action} />
                    </span>
                  ))}
                </div>
                {it.review.tags.length || it.review.memo ? (
                  <div className="note">
                    {it.review.tags.map((t) => <span key={t} className="tag on">{t}</span>)}
                    {it.review.memo ? <span className="memo">{it.review.memo}</span> : null}
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </main>
  );
}
