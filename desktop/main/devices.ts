import { BrowserWindow, session, type Session, type WebContents } from 'electron';
import { appUrl } from '../pages';

interface ListedDevice {
  id: string;
  label: string;
}

let pendingPick: ((id: string) => void) | undefined;
let pickerWindow: BrowserWindow | undefined;
let pickerPayload: { title: string; devices: ListedDevice[] } = { title: 'Choose a device', devices: [] };

export function currentPicker() {
  return pickerPayload;
}

export function resolvePick(id: string) {
  const resolve = pendingPick;
  pendingPick = undefined;
  if (pickerWindow && !pickerWindow.isDestroyed()) pickerWindow.close();
  pickerWindow = undefined;
  resolve?.(id);
}

function preloadPath(): string {
  return (globalThis as { browserlinuxPreload?: string }).browserlinuxPreload ?? '';
}

async function pickDevice(title: string, devices: ListedDevice[]) {
  if (pendingPick) resolvePick('');
  const picked = new Promise<string>((resolve) => { pendingPick = resolve; });
  const parent = BrowserWindow.getFocusedWindow() ?? undefined;
  const win = new BrowserWindow({
    width: 420,
    height: 360,
    parent,
    modal: !!parent,
    show: false,
    title,
    backgroundColor: '#111111',
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  pickerPayload = { title, devices };
  pickerWindow = win;
  win.on('closed', () => {
    if (pickerWindow === win) resolvePick('');
  });
  await win.loadURL(appUrl('/device-picker.html'));
  win.show();
  return picked;
}

function labelOf(device: { deviceName?: string; productName?: string; manufacturerName?: string; portName?: string; displayName?: string; deviceId?: string; portId?: string }) {
  return device.productName || device.displayName || device.deviceName || device.portName
    || [device.manufacturerName, device.deviceId || device.portId].filter(Boolean).join(' ')
    || 'Unknown device';
}

export function installDevicePermissions(ses: Session = session.defaultSession) {
  ses.setPermissionRequestHandler((_contents, permission, callback) => {
    const allowed = new Set(['media', 'mediaKeySystem', 'pointerLock', 'fullscreen', 'clipboard-sanitized-write', 'idle-detection', 'notifications']);
    callback(allowed.has(permission));
  });
  ses.setDevicePermissionHandler((details) => details.deviceType === 'usb' || details.deviceType === 'serial' || details.deviceType === 'hid');
  if ('setUSBProtectedClassesHandler' in ses) {
    ses.setUSBProtectedClassesHandler(() => []);
  }

  ses.on('select-usb-device', (event, details, callback) => {
    event.preventDefault();
    const devices = details.deviceList.map((device) => ({ id: device.deviceId, label: labelOf(device) }));
    void pickDevice('Choose a USB device', devices).then((id) => callback(id));
  });

  ses.on('select-serial-port', (event, portList, _webContents, callback) => {
    event.preventDefault();
    const devices = portList.map((port) => ({ id: port.portId, label: labelOf(port) }));
    void pickDevice('Choose a serial port', devices).then((id) => callback(id));
  });
}

export function watchBluetooth(contents: WebContents) {
  contents.on('select-bluetooth-device', (event, deviceList, callback) => {
    event.preventDefault();
    const devices = deviceList.map((device) => ({ id: device.deviceId, label: device.deviceName || device.deviceId }));
    void pickDevice('Choose a Bluetooth device', devices).then((id) => callback(id));
  });
}
