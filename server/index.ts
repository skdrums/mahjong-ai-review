// ローカル専用の小さな API サーバー(127.0.0.1 のみ)。dist/ があれば画面も配る。
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { MIAI_MODES } from '../src/core/miai';
import { startEpsilonSetup } from './epsilonSetup';
import { startPxrSetup } from './pxrSetup';
import { ENGINES, engineInfo, listJobs, startJob, type Engine } from './jobs';
import { actPlay, createPlay, currentPlay, getPlay, nextKyoku, playView, reviewPlay, setAuto, waitPlay } from './play';
import { paifulLogin, paifulLogout, paifulStatus } from './paiful';
import { DATA_DIR, getGame, getReviews, getSettings, allStats, importGames, importPaifulDoc, listGames, saveReview, saveSettings, savedItems } from './store';

const PORT = Number(process.env.API_PORT || 5178);
const DIST = resolve(process.env.DIST_DIR || 'dist');
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json',
};

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  return text ? JSON.parse(text) : {};
}

async function api(req: IncomingMessage, res: ServerResponse, path: string) {
  const method = req.method || 'GET';
  let m: RegExpMatchArray | null;
  if (path === '/api/games' && method === 'GET') return send(res, 200, listGames());
  if ((m = path.match(/^\/api\/games\/([^/]+)$/)) && method === 'GET') {
    const game = getGame(decodeURIComponent(m[1]));
    return game ? send(res, 200, game) : send(res, 404, { error: '対局がありません' });
  }
  if (path === '/api/import' && method === 'POST') {
    const body = await readBody(req);
    const inputs: string[] = (Array.isArray(body.urls) ? body.urls : []).map(String).filter((s: string) => s.trim());
    if (!inputs.length) return send(res, 400, { error: 'URL がありません' });
    const results = await importGames(inputs);
    // 取り込んだら続けて Epsilon で解析する(準備ができていて、設定が on の時)
    if (getSettings().autoEpsilon && engineInfo().epsilon.available) {
      for (const r of results) if (r.ok && r.gameId && !r.existing) startJob(r.gameId, 'epsilon');
    }
    return send(res, 200, results);
  }
  // PAIFUL の牌譜のファイル(JSON)をそのまま取り込む(リンクから取れない時)
  if (path === '/api/import/paiful-file' && method === 'POST') {
    const body = await readBody(req);
    try {
      const r = importPaifulDoc(body.doc, { fileName: typeof body.name === 'string' ? body.name : undefined });
      if (!r.existing && getSettings().autoEpsilon && engineInfo().epsilon.available) startJob(r.gameId, 'epsilon');
      return send(res, 200, { input: String(body.name || ''), ok: true, ...r });
    } catch (e) {
      return send(res, 200, { input: String(body.name || ''), ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  if (path === '/api/paiful' && method === 'GET') return send(res, 200, paifulStatus());
  if (path === '/api/paiful/login' && method === 'POST') {
    const body = await readBody(req);
    try {
      return send(res, 200, await paifulLogin(String(body.email || ''), String(body.password || '')));
    } catch (e) {
      return send(res, 400, { error: e instanceof Error ? e.message : String(e) });
    }
  }
  if (path === '/api/paiful/logout' && method === 'POST') return send(res, 200, paifulLogout());
  if ((m = path.match(/^\/api\/games\/([^/]+)\/analyze$/)) && method === 'POST') {
    const body = await readBody(req);
    if (!ENGINES.includes(body.engine)) return send(res, 400, { error: 'engine は epsilon / miai / pxr のどれかです' });
    try {
      // 打ちかけの対戦は、対戦側のやり方(半荘を終わらせた牌譜を作る)で解析する
      const play = getPlay(decodeURIComponent(m[1]));
      if (play && play.phase !== 'finished') return send(res, 200, reviewPlay(play, body.engine as Engine, true));
      return send(res, 200, startJob(decodeURIComponent(m[1]), body.engine as Engine));
    } catch (e) {
      return send(res, 400, { error: e instanceof Error ? e.message : String(e) });
    }
  }
  if (path === '/api/jobs' && method === 'GET') return send(res, 200, listJobs());
  if (path === '/api/engines' && method === 'GET') return send(res, 200, engineInfo());
  if (path === '/api/engines/epsilon/setup' && method === 'POST') {
    startEpsilonSetup().catch(() => {}); // 進み具合と失敗は /api/engines で見る
    return send(res, 200, engineInfo());
  }
  if (path === '/api/engines/pxr/setup' && method === 'POST') {
    startPxrSetup().catch(() => {}); // 進み具合と失敗は /api/engines で見る
    return send(res, 200, engineInfo());
  }
  if (path === '/api/reviews' && method === 'GET') return send(res, 200, getReviews());
  if (path === '/api/saved' && method === 'GET') return send(res, 200, savedItems());
  if (path === '/api/stats' && method === 'GET') return send(res, 200, allStats());
  if (path === '/api/reviews' && method === 'PUT') {
    const body = await readBody(req);
    if (typeof body.key !== 'string' || !body.review) return send(res, 400, { error: 'key と review が必要です' });
    const r = body.review;
    return send(res, 200, saveReview(body.key, {
      checked: !!r.checked, tags: Array.isArray(r.tags) ? r.tags.map(String) : [], memo: String(r.memo || ''), gap: !!r.gap, updatedAt: '',
    }));
  }
  // --- AI との対戦 ---
  if (path === '/api/play' && method === 'GET') {
    const cur = currentPlay();
    return send(res, 200, cur ? playView(cur) : null);
  }
  if (path === '/api/play' && method === 'POST') return send(res, 200, playView(createPlay(await readBody(req))));
  if ((m = path.match(/^\/api\/play\/([^/]+)(?:\/(act|next|auto))?$/))) {
    const play = getPlay(decodeURIComponent(m[1]));
    if (!play) return send(res, 404, { error: '対戦がありません(サーバーを起動し直すと、打ちかけの対戦は消えます)' });
    if (!m[2] && method === 'GET') {
      await waitPlay(play, Number(new URL(req.url || '/', 'http://localhost').searchParams.get('v') ?? -1));
      return send(res, 200, playView(play));
    }
    if (method !== 'POST') return send(res, 404, { error: 'not found' });
    const body = await readBody(req);
    if (m[2] === 'act' && !actPlay(play, body)) return send(res, 400, { error: 'その手は今選べません' });
    if (m[2] === 'next' && !nextKyoku(play)) return send(res, 400, { error: '次の局へ進めません' });
    if (m[2] === 'auto') setAuto(play, body);
    return send(res, 200, playView(play));
  }
  if (path === '/api/settings' && method === 'GET') return send(res, 200, getSettings());
  if (path === '/api/settings' && method === 'PUT') {
    const body = await readBody(req);
    const patch: Record<string, unknown> = {};
    if (typeof body.selfName === 'string') patch.selfName = body.selfName.trim();
    if (typeof body.includeC === 'boolean') patch.includeC = body.includeC;
    if (typeof body.autoEpsilon === 'boolean') patch.autoEpsilon = body.autoEpsilon;
    if (Array.isArray(body.miaiModes)) patch.miaiModes = MIAI_MODES.filter((x) => body.miaiModes.includes(x));
    return send(res, 200, saveSettings(patch));
  }
  return send(res, 404, { error: 'not found' });
}

function serveStatic(res: ServerResponse, path: string) {
  let file = normalize(join(DIST, path));
  if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
  if (!existsSync(file)) { res.writeHead(404); res.end('dist/ がありません。npm run build を実行するか、npm run dev を使ってください'); return; }
  res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
}

/** 待ち受けを始めたら終わる(アプリの窓を開く合図) */
export const listening = new Promise<void>((ready) => createServer(async (req, res) => {
  const path = new URL(req.url || '/', 'http://localhost').pathname;
  try {
    if (path.startsWith('/api/')) await api(req, res, path);
    else serveStatic(res, path);
  } catch (e) {
    send(res, 500, { error: e instanceof Error ? e.message : String(e) });
  }
}).listen(PORT, '127.0.0.1', () => {
  console.log(`mahjong-ai-review  http://127.0.0.1:${PORT}  (data: ${DATA_DIR})`);
  ready();
}));
