import { contextBridge, ipcRenderer } from 'electron';

type StorageChanges = Record<string, { oldValue?: unknown; newValue?: unknown }>;
type Remove = () => void;

const storageListeners = new Set<(changes: StorageChanges) => void>();
const runtimeListeners = new Set<(payload: { id: number; message: unknown; sender: { id: string; url?: string } }) => void>();
const portConnectListeners = new Set<(port: { id: number; name: string; url: string }) => void>();
const portDisconnectListeners = new Set<(id: number) => void>();
const hostHandlers = new Set<(command: string) => Promise<unknown> | unknown>();
const navigateListeners = new Set<(view: 'machines' | 'settings') => void>();

ipcRenderer.on('storage-changed', (_event, changes: StorageChanges) => {
  for (const listener of storageListeners) listener(changes);
});

ipcRenderer.on('runtime-message', (_event, payload) => {
  for (const listener of runtimeListeners) listener(payload);
});

ipcRenderer.on('port-connect', (_event, port) => {
  for (const listener of portConnectListeners) listener(port);
});

ipcRenderer.on('port-disconnect', (_event, id: number) => {
  for (const listener of portDisconnectListeners) listener(id);
});

ipcRenderer.on('desktop-navigate', (_event, view: 'machines' | 'settings') => {
  for (const listener of navigateListeners) listener(view);
});

ipcRenderer.on('host-command', (_event, payload: { id: number; command: string }) => {
  void (async () => {
    let result: unknown;
    let error: string | undefined;
    try {
      for (const handler of hostHandlers) result = await handler(payload.command);
    } catch (failure) {
      error = failure instanceof Error ? failure.message : String(failure);
    }
    ipcRenderer.send('host-command-result', { id: payload.id, result, error });
  })();
});

contextBridge.exposeInMainWorld('desktop', {
  sendMessage: (message: unknown, senderUrl: string) => ipcRenderer.invoke('runtime-message', message, senderUrl),
  onRuntimeMessage(listener: (payload: { id: number; message: unknown; sender: { id: string; url?: string } }) => void): Remove {
    runtimeListeners.add(listener);
    return () => runtimeListeners.delete(listener);
  },
  respondRuntimeMessage: (id: number, response: unknown) => ipcRenderer.send('runtime-message-response', { id, response }),
  portOpen: (name: string, senderUrl: string) => ipcRenderer.invoke('port-open', name, senderUrl) as Promise<number>,
  portClose: (id: number) => { ipcRenderer.send('port-close', id); },
  onPortConnect(listener: (port: { id: number; name: string; url: string }) => void): Remove {
    portConnectListeners.add(listener);
    return () => portConnectListeners.delete(listener);
  },
  onPortDisconnect(listener: (id: number) => void): Remove {
    portDisconnectListeners.add(listener);
    return () => portDisconnectListeners.delete(listener);
  },
  storageGet: (keys: string[] | null) => ipcRenderer.invoke('storage-get', keys),
  storageSet: (items: Record<string, unknown>) => ipcRenderer.invoke('storage-set', items),
  storageRemove: (keys: string[]) => ipcRenderer.invoke('storage-remove', keys),
  onStorageChanged(listener: (changes: StorageChanges) => void): Remove {
    storageListeners.add(listener);
    return () => storageListeners.delete(listener);
  },
  openPage: (url: string) => ipcRenderer.invoke('open-page', url),
  hostResources: () => ipcRenderer.invoke('host-resources'),
  pickSavePath: (filename: string) => ipcRenderer.invoke('pick-save-path', filename) as Promise<boolean>,
  writeSaveChunk: (chunk: Uint8Array) => ipcRenderer.invoke('write-save-chunk', chunk),
  finishSave: () => ipcRenderer.invoke('finish-save'),
  abortSave: () => ipcRenderer.invoke('abort-save'),
  onHostCommand(handler: (command: string) => Promise<unknown> | unknown): Remove {
    hostHandlers.add(handler);
    return () => hostHandlers.delete(handler);
  },
  hostReady: () => { ipcRenderer.send('host-ready'); },
  onNavigate(listener: (view: 'machines' | 'settings') => void): Remove {
    navigateListeners.add(listener);
    return () => navigateListeners.delete(listener);
  },
  showView: (view: 'machines' | 'settings') => ipcRenderer.invoke('show-view', view),
  pickerDevices: () => ipcRenderer.invoke('picker-devices'),
  chooseDevice: (id: string) => { ipcRenderer.send('pick-device', id); },
});
