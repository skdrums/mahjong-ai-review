// PAIFUL(https://paiful.com)から牌譜を取る。
// 牌譜の取得は会員のログインが要る(PAIFUL の API が、ログインした会員に見せてよい牌譜かを確かめて、取得用の URL を返す)。
//   - 接続先(API の場所と、ログインに使う Firebase のウェブ API キー)はこのリポジトリに書かず、手元で設定する:
//     環境変数 PAIFUL_API_BASE / PAIFUL_FIREBASE_API_KEY か、data/paiful.json の { "apiBase": …, "firebaseApiKey": … }
//   - ログインはメールアドレスとパスワード。パスワードは Firebase のログインに 1 回送るだけで、保存しない。
//     保存するのは更新用のトークンだけ(data/paiful-session.json。ログアウトで消える)
//   - まとめての取得は作らない(貼られたリンクを 1 件ずつ取るだけ)
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { PaifulRef } from '../src/core/paiful';

const DATA_DIR = resolve(process.env.DATA_DIR || 'data');
const CONFIG_FILE = join(DATA_DIR, 'paiful.json');
const SESSION_FILE = join(DATA_DIR, 'paiful-session.json');

interface Config { apiBase: string; firebaseApiKey: string }
interface Session { email: string; refreshToken: string }

function readJson<T>(path: string): T | null {
  try {
    return existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as T) : null;
  } catch {
    return null;
  }
}

function config(): Config | null {
  const file = readJson<Partial<Config>>(CONFIG_FILE) || {};
  const apiBase = String(process.env.PAIFUL_API_BASE || file.apiBase || '').trim().replace(/\/+$/, '');
  const firebaseApiKey = String(process.env.PAIFUL_FIREBASE_API_KEY || file.firebaseApiKey || '').trim();
  if (!/^https:\/\//.test(apiBase) || !firebaseApiKey) return null;
  return { apiBase, firebaseApiKey };
}

function session(): Session | null {
  const s = readJson<Partial<Session>>(SESSION_FILE);
  return s?.refreshToken ? { email: String(s.email || ''), refreshToken: s.refreshToken } : null;
}

export interface PaifulStatus {
  /** 接続先が設定されている */
  configured: boolean;
  /** ログイン中のメールアドレス。ログインしていなければ null */
  email: string | null;
}

export function paifulStatus(): PaifulStatus {
  return { configured: !!config(), email: session()?.email ?? null };
}

const NOT_CONFIGURED = 'PAIFUL の接続先が設定されていません(README の「PAIFUL の牌譜」を見てください)。牌譜のファイルがあれば「PAIFUL の牌譜ファイルを取り込む」から取り込めます';

// ID トークンは 1 時間で切れる。切れる少し前まで使い回す
let cached: { token: string; until: number } | null = null;

async function firebase(url: string, body: Record<string, unknown>): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch {
    throw new Error('PAIFUL のログインのサーバーに繋がりません');
  }
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    const code = String(data?.error?.message || `HTTP ${res.status}`);
    if (/INVALID_LOGIN_CREDENTIALS|EMAIL_NOT_FOUND|INVALID_PASSWORD|INVALID_EMAIL|MISSING_PASSWORD/.test(code)) throw new Error('メールアドレスかパスワードが違います(Google でログインしている会員は、PAIFUL のログイン画面の「パスワードを忘れた方」からパスワードを設定すると使えます)');
    if (/USER_DISABLED/.test(code)) throw new Error('このアカウントは使えません');
    if (/TOO_MANY_ATTEMPTS/.test(code)) throw new Error('試行が多すぎます。しばらく待ってからやり直してください');
    if (/TOKEN_EXPIRED|INVALID_REFRESH_TOKEN|USER_NOT_FOUND|INVALID_GRANT/.test(code)) throw new LoginNeeded();
    throw new Error(`PAIFUL のログインに失敗しました(${code})`);
  }
  return data;
}

class LoginNeeded extends Error {
  constructor() { super('PAIFUL にログインしてください(左の「設定」の PAIFUL)'); }
}

/** ログインして、更新用のトークンを保存する。パスワードは保存しない */
export async function paifulLogin(email: string, password: string): Promise<PaifulStatus> {
  const c = config();
  if (!c) throw new Error(NOT_CONFIGURED);
  if (!email.trim() || !password) throw new Error('メールアドレスとパスワードを入れてください');
  const data = await firebase(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(c.firebaseApiKey)}`, {
    email: email.trim(), password, returnSecureToken: true,
  });
  mkdirSync(DATA_DIR, { recursive: true });
  writeFileSync(SESSION_FILE, JSON.stringify({ email: String(data.email || email.trim()), refreshToken: String(data.refreshToken) }), { mode: 0o600 });
  cached = { token: String(data.idToken), until: Date.now() + (Number(data.expiresIn) || 3600) * 1000 - 60_000 };
  return paifulStatus();
}

export function paifulLogout(): PaifulStatus {
  rmSync(SESSION_FILE, { force: true });
  cached = null;
  return paifulStatus();
}

async function idToken(c: Config): Promise<string> {
  if (cached && cached.until > Date.now()) return cached.token;
  const s = session();
  if (!s) throw new LoginNeeded();
  let data: any;
  try {
    data = await firebase(`https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(c.firebaseApiKey)}`, { grant_type: 'refresh_token', refresh_token: s.refreshToken });
  } catch (e) {
    if (e instanceof LoginNeeded) paifulLogout(); // 更新用のトークンが無効になった(パスワードの変更など)
    throw e;
  }
  cached = { token: String(data.id_token), until: Date.now() + (Number(data.expires_in) || 3600) * 1000 - 60_000 };
  return cached.token;
}

/** 牌譜ビューアのリンクが指す牌譜(JSON)を取る */
export async function fetchPaifulPaifu(ref: PaifulRef): Promise<unknown> {
  const c = config();
  if (!c) throw new Error(NOT_CONFIGURED);
  const token = await idToken(c);
  const path = `paifu/${ref.gameId}/${ref.fileName}`;
  let res: Response;
  try {
    res = await fetch(`${c.apiBase}/api/paifu/download-url?path=${encodeURIComponent(path)}`, { headers: { authorization: `Bearer ${token}` } });
  } catch {
    throw new Error('PAIFUL のサーバーに繋がりません');
  }
  const data: any = await res.json().catch(() => ({}));
  if (res.status === 401) { cached = null; throw new LoginNeeded(); }
  if (res.status === 402) throw new Error(String(data?.message || 'この牌譜は、今のプランでは見られません'));
  if (res.status === 404) throw new Error('牌譜が見つかりません(公開されていないか、リンクが違います)');
  if (!res.ok || !data?.success || typeof data.signedUrl !== 'string') throw new Error(`PAIFUL から牌譜を取得できませんでした(${data?.message || data?.error || `HTTP ${res.status}`})`);
  if (!/^https:\/\//.test(data.signedUrl)) throw new Error('PAIFUL が返した牌譜の場所が不正です');
  const file = await fetch(data.signedUrl);
  if (!file.ok) throw new Error(`牌譜を取得できませんでした(HTTP ${file.status})`);
  return file.json();
}
