import { app, BrowserWindow, dialog, session } from 'electron';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { isAbsolute, join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { createApp, desktopAccessHeader } from '../src/server.mjs';

app.setName('FloTravel');

const dataOverride = process.env.FLOTRAVEL_DESKTOP_DATA_DIR;
if (dataOverride && isAbsolute(dataOverride)) {
  mkdirSync(dataOverride, { recursive: true, mode: 0o700 });
  app.setPath('userData', dataOverride);
}

let window;
let origin;
let server;
let desktopSession;

function openWindow() {
  window = new BrowserWindow({
    title: 'FloTravel',
    width: 1220,
    height: 820,
    minWidth: 375,
    minHeight: 520,
    backgroundColor: '#f5f6fa',
    webPreferences: {
      session: desktopSession,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event, url) => {
    if (new URL(url).origin !== origin) event.preventDefault();
  });
  window.on('closed', () => { window = undefined; });
  return window.loadURL(origin);
}

async function start() {
  const desktopAccessToken = randomBytes(32).toString('hex');
  const dbFile = join(app.getPath('userData'), 'data', 'flotravel.sqlite');
  server = createApp({ dbFile, desktopAccessToken });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${server.address().port}`;

  desktopSession = session.fromPartition('persist:flotravel');
  desktopSession.setPermissionRequestHandler((_contents, _permission, allow) => allow(false));
  desktopSession.setPermissionCheckHandler(() => false);
  desktopSession.webRequest.onBeforeSendHeaders({ urls: ['http://127.0.0.1/*'] }, (details, done) => {
    if (new URL(details.url).origin !== origin) return done({ cancel: true });
    done({ requestHeaders: { ...details.requestHeaders, [desktopAccessHeader]: desktopAccessToken } });
  });
  await openWindow();
}

function startupFailed(error) {
  console.error(error);
  dialog.showErrorBox('FloTravel could not open', 'The local workspace could not start. Close FloTravel and try again.');
  app.quit();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    if (window) window.focus();
    else if (origin) openWindow().catch(startupFailed);
  });
  app.on('activate', () => {
    if (!window && origin) openWindow().catch(startupFailed);
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('before-quit', () => server?.close());
  app.whenReady().then(start).catch(startupFailed);
}
