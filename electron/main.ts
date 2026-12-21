// 配布版のアプリ(Electron)。この中で server/ をそのまま動かし、窓でその画面を開く。
// データと Epsilon の置き場所は OS のユーザーデータのフォルダー(Mac: ~/Library/Application Support/Mahjong AI Review)。
import { app, BrowserWindow, dialog, shell } from 'electron';
import { createServer } from 'node:net';
import { join } from 'node:path';

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const s = createServer();
    s.on('error', fail);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as { port: number };
      s.close(() => done(port));
    });
  });
}

async function main() {
  // 確認用: 置き場所を変える
  if (process.env.MAR_USER_DATA) app.setPath('userData', process.env.MAR_USER_DATA);
  if (!app.requestSingleInstanceLock()) { app.quit(); return; }
  await app.whenReady();

  const user = app.getPath('userData');
  // server/ は読み込まれた時に環境変数を見るので、先に決めてから読み込む
  process.env.DATA_DIR ??= join(user, 'data');
  process.env.EPSILON_DIR ??= join(user, 'engines', 'epsilon');
  process.env.PXR_DIR ??= join(user, 'engines', 'pxr');
  process.env.PXR_SCRIPT ??= app.isPackaged ? join(process.resourcesPath, 'pxr', 'pxr_review.py') : join(app.getAppPath(), 'server', 'pxr_review.py');
  process.env.EPSILON_JAR ??= app.isPackaged ? join(process.resourcesPath, 'epsilon', 'epsilon-reviewer.jar') : join(app.getAppPath(), 'vendor', 'epsilon', 'epsilon-reviewer.jar');
  process.env.DIST_DIR ??= join(app.getAppPath(), 'dist');
  process.env.DEFAULT_SELF_NAME ??= '';
  // 開発用のサーバー(5178 / 5188)と同時に動かせるよう、空いている番号を使う
  process.env.API_PORT ??= String(await freePort());
  process.env.EPSILON_PORT ??= String(await freePort());

  const server = await import('../server/index');
  const { stopEpsilon } = await import('../server/epsilon');
  await server.listening;
  const url = `http://127.0.0.1:${process.env.API_PORT}/`;

  let win: BrowserWindow | null = null;
  const open = () => {
    win = new BrowserWindow({ width: 1440, height: 940, title: 'Mahjong AI Review', autoHideMenuBar: true });
    // 天鳳や NAGA へのリンクは、ふだんのブラウザで開く
    win.webContents.setWindowOpenHandler(({ url: target }) => { shell.openExternal(target); return { action: 'deny' }; });
    win.webContents.on('will-navigate', (e, target) => { if (!target.startsWith(url)) { e.preventDefault(); shell.openExternal(target); } });
    win.on('closed', () => { win = null; });
    win.loadURL(url);
  };
  open();
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } else open(); });
  app.on('activate', () => { if (!win) open(); });
  // 窓を閉じたら終わる(Mac でも。Epsilon を動かしたまま残さないため)
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', () => stopEpsilon());
}

main().catch((e) => {
  dialog.showErrorBox('Mahjong AI Review を起動できませんでした', e instanceof Error ? e.stack || e.message : String(e));
  app.exit(1);
});
