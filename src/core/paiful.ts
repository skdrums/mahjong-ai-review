// ============================================================================
// PAIFUL(https://paiful.com)の牌譜ビューアのリンク。
//   https://paiful.com/game/{試合ID}/{ファイル名}.json(後ろに ?r=局&e=手順&v=視点 が付くことがある)
// 牌譜そのものの変換は paifulPaifu.ts(サーバーとテストだけが使う)。ここは画面からも読む。
// ============================================================================

export interface PaifulRef {
  gameId: string;
  fileName: string;
}

const HOSTS = new Set(['paiful.com', 'www.paiful.com']);

/** PAIFUL の牌譜ビューアのリンクから、試合 ID とファイル名を取り出す。違えば null */
export function paifulRefFromInput(input: string): PaifulRef | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (!HOSTS.has(url.host)) return null;
  const m = url.pathname.match(/^\/game\/([^/]+)\/([^/]+\.json)$/);
  if (!m) return null;
  try {
    const ref = { gameId: decodeURIComponent(m[1]), fileName: decodeURIComponent(m[2]) };
    // 牌譜の置き場所(paifu/{試合ID}/{ファイル名})にそのまま入れるので、区切りや上の階層を指す名前は受け付けない
    if (/[/\\]/.test(ref.gameId + ref.fileName) || ref.gameId.startsWith('.') || ref.fileName.startsWith('.')) return null;
    return ref;
  } catch {
    return null;
  }
}

/** 保存する半荘の ID(ファイル名に使える文字だけ) */
export function paifulGameId(gameId: string): string {
  return `paiful-${gameId.replace(/[^0-9A-Za-z_-]/g, '_')}`;
}

/** Game.sources.paiful に入れる値(試合 ID / ファイル名) */
export function paifulSource(ref: PaifulRef): string {
  return `${ref.gameId}/${ref.fileName}`;
}

/** Game.sources.paiful → PAIFUL の牌譜ビューアの URL。ファイルから取り込んだ半荘(ファイル名が無い)は null */
export function paifulViewerUrl(source: string): string | null {
  const at = source.indexOf('/');
  if (at <= 0 || at === source.length - 1) return null;
  return `https://paiful.com/game/${encodeURIComponent(source.slice(0, at))}/${encodeURIComponent(source.slice(at + 1))}`;
}
