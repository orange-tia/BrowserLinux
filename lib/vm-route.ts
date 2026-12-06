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

export function vmPageId(url = new URL(location.href)) {
  const vmId = url.searchParams.get('vm');
  return isVmId(vmId) ? vmId : undefined;
}

export function vmPageUrl(page: VmPage, vmId: string, params: Record<string, string> = {}) {
  const url = new URL(browser.runtime.getURL(page));
  url.search = new URLSearchParams({ ...params, vm: vmId }).toString();
  return url.href;
}
