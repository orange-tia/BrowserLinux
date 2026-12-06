import type { Plugin } from 'vite';

// The vendored unkernel desktop reads its kernel files and distro images from
// this virtual module (web/scripts/kernel-plugin.ts upstream). The BrowserLinux
// session page boots none of them: the VM host does, so the module carries the
// release's file names only, for the page's distro list and diagnostics.
const moduleId = '\0virtual:unkernel-kernel';

const moduleSource = [
  'export const kernelUrl = new URL("/vendor/unkernel-web/unkernel.wasm", location.origin);',
  'export const kernelSmpUrl = "browserlinux-kernel-smp:kernel";',
  'export const glUrl = null;',
  'export const vkShaderUrl = null;',
  'export const distros = [',
  '  { name: "alpine", url: "/distros/alpine.erofs", size: 0 },',
  '  { name: "debian", url: "/distros/debian.erofs", size: 0 },',
  '];',
  'export const kernelFrom = "the BrowserLinux VM host";',
].join('\n');

export function unkernelPagePlugin(): Plugin {
  return {
    name: 'browserlinux:unkernel-page',
    resolveId(source) {
      return source === 'virtual:unkernel-kernel' ? moduleId : null;
    },
    load(source) {
      return source === moduleId ? moduleSource : null;
    },
  };
}

// __KW_BUILD__ (the About dialog) and __KW_WISP__ (the page's default relay
// list) are build-time globals upstream; the guest's network belongs to the
// VM host here.
export const unkernelPageDefines = {
  __KW_BUILD__: JSON.stringify({ linux: '', kernel: 'host', commit: '', date: '' }),
  __KW_WISP__: '[]',
};
