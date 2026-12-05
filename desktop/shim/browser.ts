import pkg from '../../package.json';
import { appUrl } from '../pages';

const runtimeId = 'browserlinux';

interface DesktopBridge {
  sendMessage(message: unknown, senderUrl: string): Promise<unknown>;
  onRuntimeMessage(listener: (payload: RuntimePayload) => void): () => void;
  respondRuntimeMessage(id: number, response: unknown): void;
  portOpen(name: string, senderUrl: string): Promise<number>;
  portClose(id: number): void;
  onPortConnect(listener: (port: { id: number; name: string; url: string }) => void): () => void;
  onPortDisconnect(listener: (id: number) => void): () => void;
  storageGet(keys: string[] | null): Promise<Record<string, unknown>>;
  storageSet(items: Record<string, unknown>): Promise<void>;
  storageRemove(keys: string[]): Promise<void>;
  onStorageChanged(listener: (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>) => void): () => void;
  openPage(url: string): Promise<void>;
  hostResources(): Promise<{ cpus: number; memoryMiB: number }>;
  pickSavePath(filename: string): Promise<boolean>;
  writeSaveChunk(chunk: Uint8Array): Promise<void>;
  finishSave(): Promise<void>;
  abortSave(): Promise<void>;
}

interface RuntimePayload {
  id: number;
  message: unknown;
  sender: { id: string; url?: string };
}

interface PortDisconnect {
  addListener(listener: () => void): void;
  removeListener(listener: () => void): void;
}

function desktop() {
  const bridge = (globalThis as { desktop?: DesktopBridge }).desktop;
  if (!bridge) throw new Error('The desktop bridge is unavailable.');
  return bridge;
}

function pageUrl(path: string) {
  if (path.startsWith('https:') || path.startsWith('http:')) return path;
  const origin = location.origin;
  return origin + (path.startsWith('/') ? path : `/${path}`);
}

type StorageListener = (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, area: 'local') => void;
type MessageListener = (
  message: { type?: string; [key: string]: unknown },
  sender: { id: string; url?: string },
  sendResponse: (response?: unknown) => void,
) => boolean | void;
type ConnectListener = (port: {
  name: string;
  sender: { id: string; url: string };
  disconnect(): void;
  onDisconnect: PortDisconnect;
}) => void;

const storageListeners = new Map<StorageListener, () => void>();
const messageListeners = new Set<MessageListener>();
const connectListeners = new Set<ConnectListener>();
let runtimeBound = false;
let portsBound = false;

function bindRuntime() {
  if (runtimeBound) return;
  runtimeBound = true;
  desktop().onRuntimeMessage((payload) => {
    let responded = false;
    let async = false;
    const sendResponse = (response?: unknown) => {
      if (responded) return;
      responded = true;
      desktop().respondRuntimeMessage(payload.id, response);
    };
    for (const listener of messageListeners) {
      if (listener(payload.message as { type?: string }, payload.sender, sendResponse) === true) async = true;
    }
    if (!async && !responded) sendResponse(undefined);
  });
}

function bindPorts() {
  if (portsBound) return;
  portsBound = true;
  const disconnecters = new Map<number, Set<() => void>>();
  desktop().onPortConnect((info) => {
    const listeners = new Set<() => void>();
    disconnecters.set(info.id, listeners);
    const port = {
      name: info.name,
      sender: { id: runtimeId, url: info.url },
      disconnect() { desktop().portClose(info.id); },
      onDisconnect: {
        addListener(listener: () => void) { listeners.add(listener); },
        removeListener(listener: () => void) { listeners.delete(listener); },
      },
    };
    for (const listener of connectListeners) listener(port);
  });
  desktop().onPortDisconnect((id) => {
    const listeners = disconnecters.get(id);
    disconnecters.delete(id);
    if (!listeners) return;
    for (const listener of listeners) listener();
  });
}

function localPort(name: string) {
  let id: number | undefined;
  let closed = false;
  const listeners = new Set<() => void>();
  const fire = () => {
    if (closed) return;
    closed = true;
    for (const listener of listeners) listener();
  };
  const port = {
    name,
    disconnect() {
      if (id !== undefined) desktop().portClose(id);
      fire();
    },
    onDisconnect: {
      addListener(listener: () => void) { listeners.add(listener); },
      removeListener(listener: () => void) { listeners.delete(listener); },
    },
    attach(next: number) {
      id = next;
      if (closed) desktop().portClose(next);
    },
    fail: fire,
  };
  return port;
}

const viewPorts = new Map<number, ReturnType<typeof localPort>>();

function bindViewPorts() {
  desktop().onPortDisconnect((id) => {
    const port = viewPorts.get(id);
    if (!port) return;
    viewPorts.delete(id);
    port.fail();
  });
}

let viewPortsBound = false;

export const browser = {
  runtime: {
    id: runtimeId,
    getURL: pageUrl,
    getManifest: () => ({
      name: 'BrowserLinux',
      version: pkg.version,
      description: 'Run and manage Linux virtual machines with a terminal, graphical display, persistent disks, and configurable networking.',
    }),
    async sendMessage(message: unknown) {
      return desktop().sendMessage(message, location.href);
    },
    onMessage: {
      addListener(listener: MessageListener) {
        bindRuntime();
        messageListeners.add(listener);
      },
      removeListener(listener: MessageListener) {
        messageListeners.delete(listener);
      },
    },
    connect(info: { name: string }) {
      if (!viewPortsBound) {
        viewPortsBound = true;
        bindViewPorts();
      }
      const port = localPort(info.name);
      void desktop().portOpen(info.name, location.href).then((id) => {
        viewPorts.set(id, port);
        port.attach(id);
      }).catch(() => port.fail());
      return port;
    },
    onConnect: {
      addListener(listener: ConnectListener) {
        bindPorts();
        connectListeners.add(listener);
      },
      removeListener(listener: ConnectListener) {
        connectListeners.delete(listener);
      },
    },
    async getContexts() {
      return [{ documentUrl: pageUrl('/vm-host.html'), contextType: 'OFFSCREEN_DOCUMENT' }];
    },
    openOptionsPage() {
      return desktop().openPage(pageUrl('/options.html'));
    },
    onInstalled: {
      addListener() {},
      removeListener() {},
    },
  },
  storage: {
    local: {
      async get(keys?: string | string[] | null | Record<string, unknown>) {
        const list = keys == null || typeof keys === 'object' && !Array.isArray(keys)
          ? null
          : typeof keys === 'string' ? [keys] : keys;
        return desktop().storageGet(list);
      },
      set(items: Record<string, unknown>) {
        return desktop().storageSet(items);
      },
      remove(keys: string | string[]) {
        return desktop().storageRemove(typeof keys === 'string' ? [keys] : keys);
      },
    },
    onChanged: {
      addListener(listener: StorageListener) {
        const remove = desktop().onStorageChanged((changes) => listener(changes, 'local'));
        storageListeners.set(listener, remove);
      },
      removeListener(listener: StorageListener) {
        storageListeners.get(listener)?.();
        storageListeners.delete(listener);
      },
    },
  },
  tabs: {
    async create(props: { url?: string }) {
      if (props.url) await desktop().openPage(props.url.includes('://') ? props.url : pageUrl(props.url));
      return { id: 0 };
    },
  },
  windows: {
    async getCurrent() {
      return { id: 1 };
    },
  },
  sidePanel: {
    async open() {
      await desktop().openPage(pageUrl('/sidepanel.html'));
    },
    async setPanelBehavior() {},
  },
  action: {
    async setIcon() {},
  },
  offscreen: {
    async createDocument() {},
  },
  permissions: {
    async request() {
      return true;
    },
  },
  system: {
    cpu: {
      async getInfo() {
        const host = await desktop().hostResources();
        return { numOfProcessors: host.cpus };
      },
    },
    memory: {
      async getInfo() {
        const host = await desktop().hostResources();
        return { capacity: host.memoryMiB * 1024 ** 2 };
      },
    },
  },
};
