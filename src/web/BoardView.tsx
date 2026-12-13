import { useEffect, useMemo, useState } from 'react';
import { boardAt, type Meld } from '../core/board';
import { BAKAZE_LABEL, doraOf, kindOf } from '../core/tiles';
import type { AiModel, Decision, Game, Tile as TileCode } from '../core/types';
import { Tile } from './Tile';
import { pct, toneClass } from './labels';

interface Props {
  game: Game;
  kyokuIndex: number;
  eventIndex: number;
  /** 手前に置く席 */
  viewpoint: number;
  /** 今の局面での手前の席の打牌判断(あれば手牌の上にゲージを出す) */
  dahai: Decision | null;
  /** ゲージを出す AI。空ならゲージを出さない(AI の解析を隠している時) */
  models: AiModel[];
  onViewpoint: (seat: number) => void;
  /** 対戦用: 手前の席の手牌を押して切る。canDiscard が false の牌は暗くして押せない */
  play?: {
    canDiscard: (pai: TileCode, tsumo: boolean) => boolean;
    onDiscard: (pai: TileCode, tsumo: boolean) => void;
  };
  /** 対戦用: 発声(ポン・チー・リーチなど)を席の前に出す */
  say?: { seat: number; text: string; key: number } | null;
  /** 河のツモ切りの牌に色を載せる(載っていない牌が手出し) */
  markTsumogiri?: boolean;
  /**
   * 対戦用: 伏せた手牌からの手出しを見せる。ツモ牌を横に置いたまま、手牌のどこか 1 枚が抜けて、少ししてから詰まる。
   * 抜ける位置は乱数(本当の位置を見せると、並べ方から手牌を読めてしまうため)。ツモ切りは横のツモ牌が消えるだけ
   */
  tedashi?: { seat: number; hadTsumo: boolean; key: number } | null;
  /** 盤面の上に重ねるもの(対戦のボタンなど) */
  children?: React.ReactNode;
}

const WIND = ['東', '南', '西', '北'];
/** 手出しで抜けた所を空けておく時間 */
const TEDASHI_MS = 550;

function MeldView({ meld, seat }: { meld: Meld; seat: number }) {
  if (meld.type === 'ankan') {
    const c = meld.consumed;
    return (
      <span className="meld">
        <Tile pai="?" back />
        <Tile pai={c[1]} />
        <Tile pai={c[2]} />
        <Tile pai="?" back />
      </span>
    );
  }
  // 鳴いた相手の方向に、鳴いた牌を横向きで置く(上家=左、対面=中、下家=右)
  const rel = meld.from != null ? (meld.from - seat + 4) % 4 : 3;
  const at = rel === 3 ? 0 : rel === 2 ? 1 : meld.consumed.length;
  const own = meld.consumed.map((pai, i) => <Tile key={`own-${i}`} pai={pai} />);
  // 加槓の牌は横に並べず、鳴いた牌の上に重ねる(PAIFUL の牌譜ビューアと同じ)
  const called =
    meld.called && meld.added ? (
      <span key="called" className="stacked">
        <Tile pai={meld.added} side />
        <Tile pai={meld.called} side />
      </span>
    ) : meld.called || meld.added ? (
      <Tile key="called" pai={(meld.called || meld.added) as TileCode} side />
    ) : null;
  if (called) own.splice(at, 0, called);
  return <span className="meld">{own}</span>;
}

function Gauge({ pai, dahai, models }: { pai: TileCode; dahai: Decision; models: AiModel[] }) {
  const kind = kindOf(pai);
  return (
    <span className="gauge">
      {models.map((m) => {
        const ev = dahai.evals[m.id];
        if (!ev) return null;
        const v = ev.options.find((o) => o.action === kind)?.value ?? 0;
        return (
          <span
            key={m.id}
            className={`bar ${toneClass(m, models)}`}
            style={{ height: v > 0.0005 ? `${Math.max(4, v * 100)}%` : 0 }}
            title={`${m.label}: ${pct(v)}`}
          />
        );
      })}
    </span>
  );
}

export function BoardView({ game, kyokuIndex, eventIndex, viewpoint, dahai, models, onViewpoint, play, say, markTsumogiri, tedashi, children }: Props) {
  const k = game.kyokus[kyokuIndex];
  const b = boardAt(k, eventIndex);
  const atEnd = eventIndex >= k.events.length - 1;

  // 手出しの見せ方: key が変わるたびに抜ける位置を引き直し、少ししたら詰める
  const tedashiKey = tedashi ? tedashi.key : -1;
  const gapAt = useMemo(() => Math.random(), [tedashiKey]);
  const [closed, setClosed] = useState(-1);
  useEffect(() => {
    if (tedashiKey < 0) return;
    const t = setTimeout(() => setClosed(tedashiKey), TEDASHI_MS);
    return () => clearTimeout(t);
  }, [tedashiKey]);

  // 実際に切った牌を1枚だけ持ち上げる(赤とふつうの5を区別。無ければ同じ種類の最初の1枚)
  let liftIndex = -1; // 手牌の index。ツモ牌は hand.length
  if (dahai) {
    const all = [...b.hands[viewpoint], ...(b.tsumo[viewpoint] ? [b.tsumo[viewpoint] as TileCode] : [])];
    const want = dahai.actualTile ?? dahai.actual;
    liftIndex = all.lastIndexOf(want);
    if (liftIndex < 0) liftIndex = all.map(kindOf).lastIndexOf(dahai.actual);
  }

  return (
    <div className="board">
      {[0, 1, 2, 3].map((rel) => {
        const seat = (viewpoint + rel) % 4;
        const isSelf = rel === 0;
        let hand = b.hands[seat];
        let tsumo = b.tsumo[seat];
        // 手出しの直後: 抜けた 1 枚ぶんを空けて、ツモ牌はまだ横に置いておく
        let gap = -1;
        if (tedashi && tedashi.seat === seat && !isSelf && closed !== tedashi.key && !tsumo) {
          const shown = tedashi.hadTsumo ? hand.length : hand.length + 1;
          gap = Math.min(shown - 1, Math.floor(gapAt * shown));
          if (tedashi.hadTsumo) tsumo = '?';
          else hand = [...hand, '?'];
        }
        const wind = WIND[(seat - k.oya + 4) % 4];
        return (
          <div key={seat} className={`seat rot${rel}`}>
            <button type="button" className={`plate${b.last && 'actor' in b.last && b.last.actor === seat ? ' turn' : ''}`} onClick={() => onViewpoint(seat)} title="この席を手前にする">
              <span className="wind">{wind}</span>
              <span className="name">{game.names[seat]}</span>
              <span className="score">{b.scores[seat].toLocaleString()}</span>
              {b.reached[seat] ? <span className="stick" /> : null}
            </button>
            {say && say.seat === seat ? <div key={say.key} className="say"><span>{say.text}</span></div> : null}
            <div className="river">
              {b.rivers[seat].map((r, i) => (
                <Tile key={i} pai={r.pai} side={r.riichi} className={`${r.taken ? 'taken' : ''}${markTsumogiri && r.tsumogiri ? ' tsumogiri' : ''}`} />
              ))}
            </div>
            <div className="handrow">
              <span className="hand">
                {hand.map((pai, i) => {
                  const can = isSelf && play ? play.canDiscard(pai, false) : false;
                  return (
                    <span
                      key={i}
                      className={`slot${isSelf && liftIndex === i ? ' lift' : ''}${isSelf && play ? (can ? ' can' : ' cannot') : ''}${gap === i ? ' gone' : ''}`}
                      onClick={can ? () => play!.onDiscard(pai, false) : undefined}
                    >
                      {isSelf && dahai && models.length ? <Gauge pai={pai} dahai={dahai} models={models} /> : null}
                      <Tile pai={pai} />
                    </span>
                  );
                })}
                {tsumo ? (
                  <span
                    className={`slot tsumo${isSelf && liftIndex === hand.length ? ' lift' : ''}${isSelf && play ? (play.canDiscard(tsumo, true) ? ' can' : ' cannot') : ''}`}
                    onClick={isSelf && play && play.canDiscard(tsumo, true) ? () => play.onDiscard(tsumo, true) : undefined}
                  >
                    {isSelf && dahai && models.length ? <Gauge pai={tsumo} dahai={dahai} models={models} /> : null}
                    <Tile pai={tsumo} />
                  </span>
                ) : null}
              </span>
              {b.melds[seat].length ? (
                <span className="melds">
                  {[...b.melds[seat]].reverse().map((m, i) => (
                    <MeldView key={i} meld={m} seat={seat} />
                  ))}
                </span>
              ) : null}
            </div>
          </div>
        );
      })}

      <div className="center">
        <div className="kyoku">
          {BAKAZE_LABEL[k.bakaze]}
          {k.kyoku}局
        </div>
        <div className="sub">
          {k.honba}本場 ・ 供託{b.kyotaku}
        </div>
        <div className="dora">
          <span className="doraLabel">ドラ</span>
          {b.doraMarkers.map((d, i) => (
            <Tile key={i} pai={doraOf(d)} />
          ))}
        </div>
        <div className="sub">残り {b.left}</div>
      </div>

      {atEnd && k.ends.length ? (
        <div className="result">
          {k.ends.map((e, i) => (
            <div key={i} className="resultRow">
              <strong>
                {e.type === 'ryukyoku'
                  ? '流局'
                  : e.actor === e.target
                    ? `${game.names[e.actor ?? 0]} ツモ`
                    : `${game.names[e.actor ?? 0]} ロン ← ${game.names[e.target ?? 0]}`}
              </strong>
              {e.type === 'ryukyoku' && e.ryukyokuName && e.ryukyokuName !== '荒牌平局' ? <span>{e.ryukyokuName}</span> : null}
              {e.type === 'hora' && e.fan != null ? <span>{e.fan >= 13 && e.yakuNames ? '役満' : `${e.hu}符${e.fan}翻`}</span> : null}
              {e.yakuNames ? <span className="yakus">{e.yakuNames.join(' ')}</span> : null}
              <span className="deltas">
                {e.deltas.map((d, s) => (d ? <span key={s} className={d > 0 ? 'plus' : 'minus'}>{game.names[s]} {d > 0 ? '+' : ''}{d.toLocaleString()}</span> : null))}
              </span>
            </div>
          ))}
        </div>
      ) : null}
      {children}
    </div>
  );
}
