export const appPort = 38471;
export const appOrigin = `http://127.0.0.1:${appPort}`;
export const isolationHeaders = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Cross-Origin-Resource-Policy': 'same-origin',
};
export const documentCsp = "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'; worker-src 'self';";

let runtimeOrigin = appOrigin;

export function setRuntimeOrigin(origin: string) {
  runtimeOrigin = origin.replace(/\/$/, '');
}

export function currentOrigin() {
  return runtimeOrigin;
}

export const appPages = {
  '/sidepanel.html': 'entrypoints/sidepanel/index.html',
  '/console.html': 'entrypoints/console/index.html',
  '/display.html': 'entrypoints/display/index.html',
  '/session.html': 'entrypoints/session/index.html',
  '/machine.html': 'entrypoints/machine/index.html',
  '/options.html': 'entrypoints/options/index.html',
  '/preview.html': 'entrypoints/preview/index.html',
  '/setup.html': 'entrypoints/setup/index.html',
  '/vm-host.html': 'entrypoints/vm-host/index.html',
} as const;

export type AppPage = keyof typeof appPages;

export function appUrl(path: string) {
  if (path.startsWith('https:') || path.startsWith('http:')) return path;
  return currentOrigin() + (path.startsWith('/') ? path : `/${path}`);
}

export function pagePath(url: string) {
  const path = new URL(url).pathname;
  return (path in appPages ? path : '/sidepanel.html') as AppPage;
}
