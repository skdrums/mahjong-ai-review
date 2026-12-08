import type { Tile as TileCode } from '../core/types';

const urls = import.meta.glob('./tiles/*.png', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

const JI: Record<string, string> = { E: 'j_ton', S: 'j_nan', W: 'j_sha', N: 'j_pe', P: 'j_haku', F: 'j_hatsu', C: 'j_chun' };

function fileOf(pai: TileCode): string | null {
  if (JI[pai]) return JI[pai];
  const m = pai.match(/^([1-9])([mps])(r?)$/);
  if (!m) return null;
  return `${m[3] ? 'r' : ''}${m[2]}${m[1]}`;
}

export function tileUrl(pai: TileCode): string | null {
  const f = fileOf(pai);
  return f ? urls[`./tiles/${f}.png`] ?? null : null;
}

interface Props {
  pai: TileCode;
  /** 横向き(鳴いた牌・立直宣言牌) */
  side?: boolean;
  back?: boolean;
  className?: string;
  title?: string;
}

export function Tile({ pai, side, back, className, title }: Props) {
  const url = back ? null : tileUrl(pai);
  return (
    <span className={`t${side ? ' side' : ''}${url ? '' : ' back'}${className ? ` ${className}` : ''}`} title={title}>
      {url ? <img src={url} alt={pai} draggable={false} /> : null}
    </span>
  );
}
