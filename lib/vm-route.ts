import { browser } from 'wxt/browser';
import { isVmId } from './vm-id';

export const kernelSettingsPath = '/options.html#kernels';
export const startConsoleHash = '#start';

export function imageSettingsPath(kernel: string) {
  return `/options.html?kernel=${encodeURIComponent(kernel)}#images`;
}

const vmPages = ['/console.html', '/display.html', '/session.html', '/preview.html', '/machine.html'] as const;
export type VmPage = (typeof vmPages)[number];

export function isVmPage(path: string): path is VmPage {
  return (vmPages as readonly string[]).includes(path);
}

export function viewHasConsole(page: string) {
  return page === '/console.html' || page === '/session.html';
}

export function viewHasDisplay(page: string) {
  return page === '/display.html' || page === '/session.html';
}

/**
 * The machine's desktop window: the vendored unkernel desktop, driven by the
 * VM host. The URL tells the page what the host is already running, so its
 * own boot options match.
 */
export function sessionPageUrl(vmId: string, machine: {
  id: string;
  settings: {
    cpu: { cores: number };
    memory: { mib: number };
    storage: { gib: number };
    boot: { kernel: string; image: string; runtime?: 'host' | 'desktop' };
  };
}) {
  const desktop = machine.settings.boot.runtime === 'desktop';
  const params: Record<string, string> = {
    sound: '1', mic: '0', cam: '0', gl: '0', vk: '0', autosuspend: '0', askleave: '0',
    cpus: String(machine.settings.cpu.cores || 1),
    mem: String(machine.settings.memory.mib || 512),
    datasize: String(machine.settings.storage.gib || 4),
    kernel: machine.settings.boot.kernel,
    ...(machine.settings.boot.image ? { image: machine.settings.boot.image } : {}),
  };
  if (desktop) {
    // The desktop window owns the kernel, the upstream way: shared kwshm,
    // the wland relay, and the machine's own data disk.
    params.blDisk = '';
    params.blDiskGiB = String(machine.settings.storage.gib || 4);
  } else {
    // Bridged: the VM host boots the machine; the window drives it.
    params.worker = '1';
    params.shm = '1';
    params.data = '0';
  }
  return vmPageUrl('/session.html', vmId, params);
}

export function vmPageId(url = new URL(location.href)) {
  const vmId = url.searchParams.get('vm');
  return isVmId(vmId) ? vmId : undefined;
}

export function vmPageUrl(page: VmPage, vmId: string, params: Record<string, string> = {}) {
  const url = new URL(browser.runtime.getURL(page));
  url.search = new URLSearchParams({ ...params, vm: vmId }).toString();
  return url.href;
}
