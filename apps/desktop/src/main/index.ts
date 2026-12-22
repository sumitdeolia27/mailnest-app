import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createDemoProvider } from '@mailnest/demo-provider';
import {
  app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, Notification, powerMonitor, protocol, safeStorage, session, shell, type IpcMainInvokeEvent,
} from 'electron';
import { CHANGED } from '../shared/channels';
import { APP_ORIGIN, APP_SCHEME, serveAppFile } from './app-protocol';
import { GmailAccounts } from './auth/gmail-accounts';
import { GOOGLE, parseClientFile, type GoogleEndpoints, type OAuthClient } from './auth/oauth';
import { Vault } from './auth/vault';
import { EncryptedGroupStore } from './group-store';
import { EncryptedMailCache } from './mail-cache';
import { registerIpc, type Desktop } from './ipc';
import { MailService } from './mail-service';
import { readTheme, writeTheme } from './theme-file';

// The dev server is honoured only in an unpackaged build.
const devUrl = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL'];
const startUrl = devUrl ?? `${APP_ORIGIN}/index.html`;
const trustedOrigin = devUrl ? new URL(devUrl).origin : APP_ORIGIN;

let window: BrowserWindow | null = null;

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

const isOurPage = (url: string) => url === trustedOrigin || url.startsWith(`${trustedOrigin}/`);

function isTrustedFrame(event: IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame;
  return !!window && !!frame && frame === window.webContents.mainFrame && isOurPage(frame.url);
}

/** Tests may point an unpackaged build at a stand-in server on this computer. A packaged app ignores this. */
function googleEndpoints(): GoogleEndpoints {
  const standIn = app.isPackaged ? undefined : process.env['MAILNEST_STAND_IN_GOOGLE'];
  if (!standIn || !/^http:\/\/127\.0\.0\.1:\d+$/.test(standIn)) return GOOGLE;
  return { authorize: `${standIn}/authorize`, token: `${standIn}/token`, revoke: `${standIn}/revoke`, gmail: `${standIn}/gmail` };
}

/** Filled in at build time from google-client.local.json, or null when the build has none. */
declare const __GOOGLE_CLIENT_FILE__: string | null;

/** The sign-in client built into this copy. A stand-in Google for tests never gets the real one. */
function builtInClient(endpoints: GoogleEndpoints): OAuthClient | null {
  if (endpoints !== GOOGLE || !__GOOGLE_CLIENT_FILE__) return null;
  try {
    return parseClientFile(__GOOGLE_CLIENT_FILE__);
  } catch {
    return null;
  }
}

const LARGEST_SIGN_IN_FILE = 20_000;

const desktop: Desktop = {
  copyText(text) {
    clipboard.writeText(text);
  },
  async pickSignInFile() {
    const { filePaths: [path] } = await dialog.showOpenDialog(window!, {
      title: 'Choose the Google sign-in file',
      defaultPath: app.getPath('downloads'),
      filters: [{ name: 'Google sign-in file', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (!path) return null;
    return (await stat(path)).size > LARGEST_SIGN_IN_FILE ? '' : readFile(path, 'utf8');
  },
  openInBrowser: (url) => shell.openExternal(url),
  theme: () => nativeTheme.themeSource,
  setTheme(theme) {
    // The page, the frame and the icons all follow this, as they follow Windows when it is 'system'.
    nativeTheme.themeSource = theme;
    if (!writeTheme(themeFile(), theme)) console.error('The appearance choice could not be saved.');
    return theme;
  },
};

const themeFile = () => join(app.getPath('userData'), 'appearance.json');

function createService(): MailService {
  const cipher = {
    available: () => safeStorage.isAsyncEncryptionAvailable(),
    encrypt: (text: string) => safeStorage.encryptStringAsync(text),
    decrypt: async (data: Buffer) => (await safeStorage.decryptStringAsync(data)).result,
  };
  // A separate session that lives in memory, so Chromium never writes mail to its disk cache.
  const network = session.fromPartition('google', { cache: false });
  const endpoints = googleEndpoints();
  const gmail = new GmailAccounts({
    vault: new Vault(join(app.getPath('userData'), 'gmail-account.bin'), cipher),
    endpoints,
    builtInClient: builtInClient(endpoints),
    fetch: (url, init) => network.fetch(url, init),
    openBrowser: (url) => shell.openExternal(url),
  });
  // Loading mail reports many small steps. One message covers all steps within a tenth of a second.
  let waiting: NodeJS.Timeout | null = null;
  return new MailService({
    createDemo: createDemoProvider,
    gmail,
    notify: ({ title, body }) => {
      // While MailNest is in front, the list already shows the new mail.
      if (!Notification.isSupported() || window?.isFocused()) return;
      const note = new Notification({ title, body, icon: appIcon('png') });
      note.on('click', () => {
        if (window?.isMinimized()) window.restore();
        window?.show();
        window?.focus();
      });
      note.show();
    },
    mailCache: new EncryptedMailCache(join(app.getPath('userData'), 'mail-cache.bin'), cipher),
    store: new EncryptedGroupStore(join(app.getPath('userData'), 'groups.bin'), cipher),
    onChange: () => {
      waiting ??= setTimeout(() => { waiting = null; window?.webContents.send(CHANGED); }, 100);
    },
  });
}

/** The installer copies the icons next to the app, where Windows can read them. */
const ICONS = app.isPackaged ? join(process.resourcesPath, 'icons') : join(__dirname, '../../resources');
/** The icon and first paint follow the look chosen in Settings, which by default is Windows' app mode, like the page itself. */
const appIcon = (kind: 'ico' | 'png' = process.platform === 'win32' ? 'ico' : 'png') =>
  join(ICONS, `${nativeTheme.shouldUseDarkColors ? 'icon-dark' : 'icon'}.${kind}`);
/**
 * Notifications go out under this ID. While developing it has to be the path of electron.exe,
 * which Windows also takes as Electron's own taskbar entry and shows with Electron's icon.
 */
const APP_ID = app.isPackaged ? 'app.mailnest.desktop' : process.execPath;
/** So the window gets an ID of its own for the taskbar, with MailNest's icon, name and relaunch command. */
const WINDOW_ID = 'app.mailnest.desktop';
function setTaskbarDetails(target: BrowserWindow): void {
  if (process.platform !== 'win32') return;
  target.setAppDetails({
    appId: WINDOW_ID,
    appIconPath: appIcon('ico'),
    appIconIndex: 0,
    relaunchCommand: [process.execPath, ...process.argv.slice(1)].map((part) => `"${part}"`).join(' '),
    relaunchDisplayName: 'MailNest',
  });
}
const frameColor = () => (nativeTheme.shouldUseDarkColors ? '#13151c' : '#F6F8FD');
function createWindow(): void {
  window = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 720,
    minHeight: 520,
    show: false,
    title: 'MailNest',
    backgroundColor: frameColor(),
    icon: appIcon(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webviewTag: false,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  setTaskbarDetails(window);
  window.once('ready-to-show', () => window?.show());
  window.on('closed', () => { window = null; });
  void window.loadURL(startUrl);
}

function buildMenu(): void {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'File', submenu: [{ role: 'quit' }] },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { role: 'resetZoom' },
        { role: 'togglefullscreen' },
        ...(app.isPackaged ? [] : [{ type: 'separator' as const }, { role: 'reload' as const }, { role: 'toggleDevTools' as const }]),
      ],
    },
  ]));
}

// Windows shows notifications only for an app with its own ID.
if (process.platform === 'win32') app.setAppUserModelId(APP_ID);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Also how the Open MailNest button on the page after Google sign-in arrives. Whatever the link says is ignored.
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.show();
    window?.focus();
  });
  // The installed app answers mailnest:// links, only to come to the front. The uninstaller removes the link type.
  if (app.isPackaged) app.setAsDefaultProtocolClient('mailnest');

  app.on('web-contents-created', (_event, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-attach-webview', (event) => event.preventDefault());
    contents.on('will-navigate', (event) => {
      if (!isOurPage(event.url)) event.preventDefault();
    });
  });

  void app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, allow) => allow(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    protocol.handle(APP_SCHEME, (request) => serveAppFile(join(__dirname, '../renderer'), request));
    const service = createService();
    void service.resume();
    powerMonitor.on('resume', () => service.poll());
    // Coming back to MailNest checks at once, so new mail is there when you look.
    app.on('browser-window-focus', () => service.poll(5_000));
    app.on('will-quit', () => service.close());
    registerIpc(ipcMain, service, desktop, isTrustedFrame);
    buildMenu();
    // Before the window exists, so the first paint is already in the chosen look.
    nativeTheme.themeSource = readTheme(themeFile());
    createWindow();
    app.on('activate', () => { if (!window) createWindow(); });
    nativeTheme.on('updated', () => {
      window?.setIcon(appIcon());
      if (window) setTaskbarDetails(window);
      window?.setBackgroundColor(frameColor());
    });
  });

  app.on('window-all-closed', () => app.quit());
}
