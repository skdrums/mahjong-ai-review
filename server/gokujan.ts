// 極雀(https://gokujan.com)の検討ページのリンクから、検討結果を取ってくる。
//   1. /api/v2/tasks/{ID}/result … モデル名と、検討結果の文書の場所(期限つきの印が付いた URL)
//   2. その URL                    … 検討結果の文書(src/core/gokujan.ts)
// 公開された API ではなく、検討ページが読んでいるものと同じ。極雀の利用規約はスクリプトでの大量の取得を禁じているので、
// 貼られたリンク 1 件につきこの 2 回だけ取りに行き、まとめての取得や繰り返しの取得はしない。
const BASE = process.env.GOKUJAN_BASE || 'https://gokujan.com';
const TIMEOUT_MS = 30000;

export interface GokujanReview {
  taskId: string;
  modelName: string;
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  doc: any;
}

async function getJson(path: string, what: string): Promise<unknown> {
  const res = await fetch(`${BASE}${path}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (res.status === 404) throw new Error('極雀にその検討結果がありません(リンクを確かめてください)');
  if (!res.ok) throw new Error(`極雀の${what}を取得できません(HTTP ${res.status})`);
  return res.json();
}

export async function fetchGokujanReview(taskId: string): Promise<GokujanReview> {
  /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
  const meta = ((await getJson(`/api/v2/tasks/${encodeURIComponent(taskId)}/result`, '検討結果')) as any)?.data;
  const jsonUrl: unknown = meta?.jsonUrl;
  // 取りに行く先は、同じ検討結果の文書だけにする
  if (typeof jsonUrl !== 'string' || !jsonUrl.startsWith(`/api/v2/tasks/${taskId}/data`)) throw new Error('極雀の検討がまだ終わっていないか、結果を読めない形です');
  if (meta.nplayer != null && meta.nplayer !== 4) throw new Error('4人打ち以外の検討結果には対応していません');
  return { taskId, modelName: String(meta.modelName || 'AI'), doc: await getJson(jsonUrl, '検討結果の本体') };
}
