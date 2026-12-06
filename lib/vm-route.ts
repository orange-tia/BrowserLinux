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
 * own boot options match; `start` powers the machine on as the window opens.
 */
export function sessionPageUrl(vmId: string, machine: { settings: { cpu: { cores: number }; memory: { mib: number }; boot: { image: string } } }, start = false) {
  const params: Record<string, string> = {
    worker: '1', data: '0', sound: '0', mic: '0', cam: '0', gl: '0', vk: '0', shm: '0', autosuspend: '0',
    cpus: String(machine.settings.cpu.cores || 1),
    mem: String(machine.settings.memory.mib || 512),
  };
  if (machine.settings.boot.image) params.distro = machine.settings.boot.image;
  return vmPageUrl('/session.html', vmId, params) + (start ? startConsoleHash : '');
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
