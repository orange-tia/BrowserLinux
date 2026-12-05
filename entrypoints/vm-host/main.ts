import { browser } from 'wxt/browser';
import { installBackground } from '@/lib/background-app';
import type { VmRecord } from '@/lib/vm-catalog';
import { isVmId } from '@/lib/vm-id';
import {
  errorMessage, vmControlActions, vmPortPrefix, type ViewEvent, type ViewRequest, type VmCommandResult,
} from '@/lib/vm-protocol';
import { isVmPage, vmPageId, type VmPage } from '@/lib/vm-route';
import { VmResources } from './resources';
import { VmRuntime, type View } from './vm-runtime';

type MachineRef = Pick<VmRecord, 'id' | 'deleting'>;
interface ViewChannel {
  signal: AbortSignal;
  send(message: ViewEvent): void;
  listen(handle: (request: ViewRequest) => Promise<VmCommandResult>): void;
}

const resources = new VmResources();
const runtimes = new Map<string, VmRuntime>();
const managers = new Set<ViewChannel['send']>();

async function machineRecords() {
  const response = await browser.runtime.sendMessage({ type: 'vm-list-records' }) as { records?: MachineRef[]; error?: string };
  if (!response?.records) throw new Error(response?.error ?? 'Could not load the VM catalog.');
  return response.records;
}

function runtimeFor(machine: MachineRef) {
  let runtime = runtimes.get(machine.id);
  if (!runtime) {
    const vmId = machine.id;
    runtime = new VmRuntime(machine, resources, (state) => {
      for (const send of managers) send({ type: 'machine-state', vmId, state });
    }, () => runtimes.delete(vmId));
    runtimes.set(vmId, runtime);
  }
  return runtime;
}

function connectManager({ signal, send, listen }: ViewChannel) {
  // Browsing the catalog leaves machines idle. An explicit power action keeps its VM active.
  let selected: VmRuntime | undefined;
  const controlView: View = {
    page: '/sidepanel.html',
    send(event) {
      if (event.type === 'error') {
        selected?.disconnect(controlView);
        selected = undefined;
      }
    },
  };
  managers.add(send);
  const ready = machineRecords().then((records) => {
    if (signal.aborted) return;
    for (const machine of records) {
      send({ type: 'machine-state', vmId: machine.id, state: runtimeFor(machine).state });
    }
  });
  void ready.catch((error: unknown) => send({ type: 'error', message: errorMessage(error) }));

  listen(async (request) => {
    if (request.type !== 'vm-request') return;
    if (request.command.type !== 'vm-control') throw new Error('This action is unavailable in the VM manager.');
    const { vmId, action } = request.command;
    if (!vmControlActions.includes(action)) throw new Error('Unknown VM action.');
    await ready;
    if (signal.aborted) return;
    const vm = isVmId(vmId) ? runtimes.get(vmId) : undefined;
    if (!vm) throw new Error('This virtual machine no longer exists.');

    if (selected !== vm) {
      selected?.disconnect(controlView);
      selected = vm;
      vm.connect(controlView);
    }
    await vm.control(action);
  });

  return () => {
    managers.delete(send);
    selected?.disconnect(controlView);
  };
}

function connectMachine({ signal, send, listen }: ViewChannel, vmId: string, page: VmPage, url: URL) {
  const view: View = { page, port: page === '/preview.html' ? Number(url.searchParams.get('port')) : undefined, send };
  let runtime: VmRuntime | undefined;
  const ready = (async () => {
    let vm = runtimes.get(vmId);
    if (!vm) {
      const machine = (await machineRecords()).find(({ id }) => id === vmId);
      if (signal.aborted) return;
      if (!machine) throw new Error('This virtual machine no longer exists.');
      vm = runtimeFor(machine);
    }
    runtime = vm;
    vm.connect(view);
  })();
  void ready.catch((error: unknown) => send({ type: 'error', message: errorMessage(error) }));

  listen(async (request) => {
    await ready;
    if (!signal.aborted) return runtime?.receive(view, request);
  });
  return () => runtime?.disconnect(view);
}

function viewTarget(url: URL, target: string | undefined) {
  const page = url.pathname;
  if (page === '/sidepanel.html' && target === 'manager') return { kind: 'manager' } as const;
  if (isVmPage(page)) {
    const vmId = vmPageId(url);
    if (vmId && vmId === target) return { kind: 'machine', page, vmId } as const;
  }
}

browser.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== browser.runtime.id) return;
  if (message?.type === 'vm-settings-changed') {
    runtimes.get(message.vmId)?.settingsChanged(message.settings);
  } else if (message?.type === 'vm-catalog-changed' && managers.size) {
    for (const machine of message.records as MachineRef[]) runtimeFor(machine);
  }
});

browser.runtime.onConnect.addListener((port) => {
  if (!port.name.startsWith(vmPortPrefix) || !port.sender?.url?.startsWith(browser.runtime.getURL('/'))) return;
  const url = new URL(port.sender.url);
  const [name, viewId] = port.name.slice(vmPortPrefix.length).split(':');
  const target = viewId ? viewTarget(url, name) : undefined;
  if (!target) {
    port.disconnect();
    return;
  }

  const channel = new BroadcastChannel(port.name);
  const controller = new AbortController();
  const { signal } = controller;
  function send(message: ViewEvent) {
    if (!signal.aborted) channel.postMessage(message);
  }

  function listen(handle: (request: ViewRequest) => Promise<VmCommandResult>) {
    channel.onmessage = async ({ data }: MessageEvent<ViewRequest>) => {
      if (signal.aborted || !data?.type) return;
      try {
        const result = await handle(data);
        if (data.type === 'vm-request') send({ type: 'vm-result', id: data.id, result });
      } catch (error) {
        const message = errorMessage(error);
        if (data.type === 'vm-request') send({ type: 'vm-result', id: data.id, error: message });
        else send({ type: 'error', message });
      }
    };
  }

  const viewChannel = { signal, send, listen };
  const disconnect = target.kind === 'manager'
    ? connectManager(viewChannel)
    : connectMachine(viewChannel, target.vmId, target.page, url);
  port.onDisconnect.addListener(() => {
    controller.abort();
    channel.close();
    disconnect();
  });
});

export function hasBusyVm() {
  for (const runtime of runtimes.values()) {
    const phase = runtime.state.phase;
    if (phase === 'starting' || phase === 'running' || phase === 'suspending' || phase === 'stopping') return true;
  }
  return false;
}

export async function syncRunningDisks() {
  await Promise.all([...runtimes.values()].map((runtime) => runtime.syncDisk()));
}

interface DesktopHost {
  onHostCommand(handler: (command: string) => Promise<unknown> | unknown): void;
  hostReady(): void;
}

const desktopHost = (globalThis as { desktop?: DesktopHost }).desktop;
if (desktopHost?.onHostCommand) {
  void navigator.storage.persist().catch(() => {});
  desktopHost.onHostCommand(async (command) => {
    if (command === 'query-running') return hasBusyVm();
    if (command === 'sync-disks') {
      await syncRunningDisks();
      return true;
    }
  });
  installBackground();
  desktopHost.hostReady();
}
