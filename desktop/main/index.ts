import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync, type WriteStream } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cpus, totalmem } from 'node:os';
import {
  app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, screen, shell,
} from 'electron';
import { appOrigin, appUrl, currentOrigin, pagePath, setRuntimeOrigin, type AppPage } from '../pages';
import { currentPicker, installDevicePermissions, resolvePick, watchBluetooth } from './devices';
import { installNetworkBridge } from './network';
import { startStaticServer } from './server';
import { launchedMarker, storageGet, storageRemove, storageSet } from './storage';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '../../..');
const rendererRoot = join(here, '../renderer');
const preloadPath = join(here, '../preload/index.cjs');
const runtimeId = 'browserlinux';

app.setName('BrowserLinux');
if (!app.isPackaged) app.setPath('userData', join(app.getPath('appData'), 'BrowserLinux'));

app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('enable-features', 'WebGPU');

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

const pageSize: Record<AppPage, [number, number]> = {
  '/sidepanel.html': [1120, 760],
  '/console.html': [900, 640],
  '/display.html': [1100, 760],
  '/session.html': [1280, 800],
  '/machine.html': [980, 820],
  '/options.html': [980, 820],
  '/preview.html': [900, 700],
  '/setup.html': [720, 640],
  '/vm-host.html': [800, 600],
};

let host: BrowserWindow | undefined;
let hostReady = false;
const hostWaiters: Array<() => void> = [];
let quitting = false;
let saveStream: WriteStream | undefined;
let nextMessage = 0;
let nextPort = 0;
const messageWaiters = new Map<number, (response: unknown) => void>();
const hostCommands = new Map<number, (result: unknown) => void>();
const ports = new Map<number, { id: number; contentsId: number; closed?: boolean }>();

function whenHostReady() {
  if (hostReady) return Promise.resolve();
  return new Promise<void>((resolve) => hostWaiters.push(resolve));
}

function markHostReady() {
  if (hostReady) return;
  hostReady = true;
  for (const resolve of hostWaiters) resolve();
  hostWaiters.length = 0;
}

interface WindowBounds { x?: number; y?: number; width: number; height: number }

function boundsFile() {
  return join(app.getPath('userData'), 'data', 'windows.json');
}

function readBounds() {
  try { return JSON.parse(readFileSync(boundsFile(), 'utf8')) as Record<string, WindowBounds>; }
  catch { return {}; }
}

function rememberBounds(page: string, win: BrowserWindow) {
  if (win.isDestroyed()) return;
  const all = readBounds();
  all[page] = win.getBounds();
  try {
    mkdirSync(dirname(boundsFile()), { recursive: true });
    writeFileSync(boundsFile(), JSON.stringify(all));
  } catch (error) {
    console.error(error);
  }
}

function restoredBounds(page: AppPage, fallback: [number, number]) {
  const saved = readBounds()[page];
  const [width, height] = fallback;
  if (!saved) return { width, height };
  const visible = screen.getAllDisplays().some((display) => {
    const area = display.workArea;
    const x = saved.x ?? area.x;
    const y = saved.y ?? area.y;
    return x < area.x + area.width - 80 && x + 80 > area.x && y < area.y + area.height - 80 && y + 80 > area.y;
  });
  return visible ? saved : { width: saved.width, height: saved.height };
}

function iconPath() {
  const built = join(rendererRoot, 'icon/128.png');
  return existsSync(built) ? built : join(repoRoot, 'public/icon/128.png');
}

function liveContents(win: BrowserWindow | undefined) {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
  return win.webContents;
}

function wireContents(win: BrowserWindow) {
  const contents = win.webContents;
  const contentsId = contents.id;
  contents.setBackgroundThrottling(false);
  contents.on('console-message', (event) => {
    if (event.level === 'error' || event.level === 'warning') console.error(`[renderer] ${event.message}`);
  });
  watchBluetooth(contents);
  contents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(currentOrigin())) {
      void openPage(url);
    } else if (url.startsWith('https:') || url.startsWith('http:')) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });
  win.on('closed', () => {
    for (const port of ports.values()) {
      if (port.contentsId === contentsId) disconnectPort(port.id);
    }
  });
}

function createWindow(page: AppPage, url: string, options: { show: boolean }) {
  const bounds = restoredBounds(page, pageSize[page]);
  const manager = page === '/sidepanel.html';
  const win = new BrowserWindow({
    ...bounds,
    minWidth: manager ? 860 : 360,
    minHeight: manager ? 640 : 480,
    show: false,
    title: 'BrowserLinux',
    backgroundColor: '#111111',
    icon: iconPath(),
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      // The desktop window and the VM host share one renderer process, so
      // the kernel's shared memory reaches the desktop's kwshm views.
      ...(page === '/vm-host.html' || page === '/session.html' ? { affinity: 'vm-core' } : {}),
    },
  });
  wireContents(win);
  let boundsTimer: ReturnType<typeof setTimeout> | undefined;
  const saveBounds = () => {
    clearTimeout(boundsTimer);
    boundsTimer = setTimeout(() => rememberBounds(page, win), 200);
  };
  win.on('resize', saveBounds);
  win.on('move', saveBounds);
  win.on('close', () => rememberBounds(page, win));
  win.once('ready-to-show', () => {
    if (options.show) win.show();
  });
  void win.loadURL(url);
  return win;
}

function existingPage(url: string) {
  const target = new URL(url);
  return BrowserWindow.getAllWindows().find((win) => {
    if (win.isDestroyed() || win === host) return false;
    try {
      const contents = liveContents(win);
      if (!contents) return false;
      const current = new URL(contents.getURL());
      return current.pathname === target.pathname && current.search === target.search;
    } catch {
      return false;
    }
  });
}

async function openPage(url: string) {
  const absolute = appUrl(url);
  if (!absolute.startsWith(`${currentOrigin()}/`) && absolute !== currentOrigin()) {
    if (absolute.startsWith('https:') || absolute.startsWith('http:')) await shell.openExternal(absolute);
    return;
  }
  const page = pagePath(absolute);
  if (page === '/sidepanel.html') {
    const manager = existingPage(appUrl('/sidepanel.html'));
    if (manager) {
      if (manager.isMinimized()) manager.restore();
      manager.show();
      manager.focus();
      return;
    }
  }
  const open = existingPage(absolute);
  if (open) {
    open.show();
    open.focus();
    return;
  }
  createWindow(page, absolute, { show: page !== '/vm-host.html' });
}

function showManager(view: 'machines' | 'settings' = 'machines') {
  const url = view === 'settings' ? '/sidepanel.html#settings' : '/sidepanel.html';
  void openPage(url);
  const manager = existingPage(appUrl('/sidepanel.html'));
  const contents = liveContents(manager);
  if (!contents) return;
  const send = () => contents.send('desktop-navigate', view);
  if (contents.isLoading()) contents.once('did-finish-load', send);
  else send();
}

function createHost() {
  hostReady = false;
  host = createWindow('/vm-host.html', appUrl('/vm-host.html'), { show: false });
  host.setSkipTaskbar(true);
  host.excludedFromShownWindowsMenu = true;
  host.webContents.on('did-fail-load', (_event, code, description) => {
    console.error(`VM host failed to load (${code}: ${description}).`);
  });
  host.on('closed', () => {
    host = undefined;
    hostReady = false;
  });
}

function disconnectPort(id: number) {
  const port = ports.get(id);
  if (!port || port.closed) return;
  port.closed = true;
  liveContents(host)?.send('port-disconnect', id);
  for (const win of BrowserWindow.getAllWindows()) {
    const contents = liveContents(win);
    if (contents?.id === port.contentsId) contents.send('port-disconnect', id);
  }
}

async function hostCommand(command: string, timeoutMs = 8000) {
  await whenHostReady();
  if (!host || host.isDestroyed()) throw new Error('The VM host is not running.');
  const id = ++nextMessage;
  return new Promise<unknown>((resolve, reject) => {
    const timer = setTimeout(() => {
      hostCommands.delete(id);
      reject(new Error('The VM host did not respond.'));
    }, timeoutMs);
    hostCommands.set(id, (result) => {
      clearTimeout(timer);
      resolve(result);
    });
    liveContents(host)?.send('host-command', { id, command });
  });
}

function installIpc() {
  ipcMain.on('host-ready', () => markHostReady());
  ipcMain.on('host-command-result', (event, payload: { id: number; result?: unknown; error?: string }) => {
    if (event.sender.id !== liveContents(host)?.id) return;
    const resolve = hostCommands.get(payload.id);
    hostCommands.delete(payload.id);
    if (payload.error) resolve?.(false);
    else resolve?.(payload.result);
  });

  ipcMain.handle('runtime-message', async (event, message: unknown, senderUrl: string) => {
    await whenHostReady();
    if (!host || host.isDestroyed()) throw new Error('The VM host is not running.');
    const id = ++nextMessage;
    const response = new Promise((resolve) => {
      const timer = setTimeout(() => {
        messageWaiters.delete(id);
        resolve(undefined);
      }, 30_000);
      messageWaiters.set(id, (value) => {
        clearTimeout(timer);
        resolve(value);
      });
    });
    liveContents(host)?.send('runtime-message', {
      id,
      message,
      sender: { id: runtimeId, url: senderUrl || event.sender.getURL() },
    });
    return response;
  });

  ipcMain.on('runtime-message-response', (event, payload: { id: number; response?: unknown }) => {
    if (event.sender.id !== liveContents(host)?.id) return;
    messageWaiters.get(payload.id)?.(payload.response);
    messageWaiters.delete(payload.id);
  });

  ipcMain.handle('port-open', (event, name: string, senderUrl: string) => {
    const id = ++nextPort;
    ports.set(id, { id, contentsId: event.sender.id });
    liveContents(host)?.send('port-connect', { id, name, url: senderUrl });
    return id;
  });
  ipcMain.on('port-close', (_event, id: number) => disconnectPort(id));

  ipcMain.handle('storage-get', (_event, keys: string[] | null) => storageGet(keys));
  ipcMain.handle('storage-set', (_event, items: Record<string, unknown>) => storageSet(items));
  ipcMain.handle('storage-remove', (_event, keys: string[]) => storageRemove(keys));
  ipcMain.handle('open-page', (_event, url: string) => openPage(url));
  ipcMain.handle('show-view', (_event, view: 'machines' | 'settings') => showManager(view === 'settings' ? 'settings' : 'machines'));
  ipcMain.handle('picker-devices', () => currentPicker());
  ipcMain.on('pick-device', (_event, id: string) => resolvePick(typeof id === 'string' ? id : ''));
  ipcMain.handle('host-resources', () => ({
    cpus: Math.max(1, cpus().length),
    memoryMiB: Math.floor(totalmem() / 1024 ** 2),
  }));

  ipcMain.handle('pick-save-path', async (_event, filename: string) => {
    await finishSave();
    const { canceled, filePath } = await dialog.showSaveDialog({
      defaultPath: typeof filename === 'string' && filename ? filename : 'browserlinux-data.kwsparse.gz',
      filters: [{ name: 'Sparse disk backup', extensions: ['gz'] }],
    });
    if (canceled || !filePath) return false;
    await mkdir(dirname(filePath), { recursive: true });
    saveStream = createWriteStream(filePath);
    return true;
  });
  ipcMain.handle('write-save-chunk', (_event, chunk: Uint8Array) => {
    if (!saveStream) throw new Error('Choose a backup file first.');
    return new Promise<void>((resolve, reject) => {
      saveStream?.write(Buffer.from(chunk), (error: Error | null | undefined) => error ? reject(error) : resolve());
    });
  });
  ipcMain.handle('finish-save', () => finishSave());
  ipcMain.handle('abort-save', async () => {
    const stream = saveStream;
    saveStream = undefined;
    if (!stream) return;
    stream.destroy();
  });
}

function finishSave() {
  const stream = saveStream;
  saveStream = undefined;
  if (!stream) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    stream.end(() => resolve());
    stream.on('error', reject);
  });
}

function installMenu() {
  const icon = iconPath();
  if (!app.isPackaged && process.platform === 'darwin' && existsSync(icon)) app.dock.setIcon(nativeImage.createFromPath(icon));
  app.setAboutPanelOptions({
    applicationName: 'BrowserLinux',
    applicationVersion: app.getVersion(),
    copyright: 'MIT License',
    iconPath: icon,
  });
  const reveal = {
    label: 'Reveal Data Folder',
    click: () => { void shell.openPath(app.getPath('userData')); },
  };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'CmdOrCtrl+,', click: () => showManager('settings') },
        reveal,
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    {
      label: 'File',
      submenu: [
        { label: 'New Virtual Machine', accelerator: 'CmdOrCtrl+N', click: () => { void openPage('/machine.html'); } },
        { type: 'separator' },
        { role: 'close' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'Window',
      submenu: [
        { label: 'Virtual Machines', accelerator: 'CmdOrCtrl+1', click: () => showManager('machines') },
        { type: 'separator' },
        { role: 'minimize' },
        { role: 'zoom' },
        { type: 'separator' },
        { role: 'front' },
      ],
    },
  ]));
  if (process.platform === 'darwin' && app.dock) {
    app.dock.setMenu(Menu.buildFromTemplate([
      { label: 'Show BrowserLinux', click: () => showManager('machines') },
      { type: 'separator' },
      { label: 'Quit BrowserLinux', click: () => app.quit() },
    ]));
  }
}

async function confirmQuit() {
  if (quitting) return;
  let running = false;
  try {
    running = await hostCommand('query-running') === true;
  } catch (error) {
    console.error(error);
  }
  if (running) {
    const { response } = await dialog.showMessageBox({
      type: 'warning',
      buttons: ['Cancel', 'Quit'],
      defaultId: 0,
      cancelId: 0,
      message: 'Virtual machines are still running.',
      detail: 'Quit syncs their disks, then powers them off. Memory is not saved.',
    });
    if (response !== 1) return;
    try { await hostCommand('sync-disks', 8000); } catch (error) { console.error(error); }
  }
  quitting = true;
  app.quit();
}

async function start() {
  (globalThis as { browserlinuxPreload?: string }).browserlinuxPreload = preloadPath;
  if (process.env.ELECTRON_RENDERER_URL) setRuntimeOrigin(process.env.ELECTRON_RENDERER_URL);
  else await startStaticServer(rendererRoot);
  installNetworkBridge();
  installDevicePermissions();
  installIpc();
  installMenu();
  await mkdir(dirname(launchedMarker()), { recursive: true });
  const firstLaunch = !existsSync(launchedMarker());
  if (firstLaunch) await writeFile(launchedMarker(), new Date().toISOString());
  createHost();
  const ready = whenHostReady();
  const timeout = new Promise<never>((_resolve, reject) => {
    setTimeout(() => reject(new Error('The VM host did not start.')), 20_000);
  });
  try {
    await Promise.race([ready, timeout]);
    const isolated = await host?.webContents.executeJavaScript('crossOriginIsolated').catch(() => false);
    console.log(`VM host crossOriginIsolated=${String(isolated)}`);
  } catch (error) {
    dialog.showErrorBox('BrowserLinux', error instanceof Error ? error.message : String(error));
  }
  if (firstLaunch) {
    const saved = await storageGet(['vmCatalog']);
    const machines = (saved.vmCatalog as { machines?: unknown[] } | undefined)?.machines;
    if (!machines?.length) await openPage('/setup.html');
  }
  await openPage('/sidepanel.html');
}

app.on('second-instance', () => { void openPage('/sidepanel.html'); });
app.on('activate', () => { void openPage('/sidepanel.html'); });
app.on('before-quit', (event) => {
  if (quitting) return;
  event.preventDefault();
  void confirmQuit();
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && !host) app.quit();
});

void app.whenReady().then(start).catch((error: unknown) => {
  console.error(error);
  dialog.showErrorBox('BrowserLinux', error instanceof Error ? error.message : String(error));
});
