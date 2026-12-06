import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import { unkernelPageDefines, unkernelPagePlugin } from '../build/unkernel-page';
import { browserLinuxRenderer } from './unkernel-plugin';
import { appPages, appPort, isolationHeaders } from './pages';

const desktop = import.meta.dirname;
const root = resolve(desktop, '..');

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: resolve(desktop, 'out/main'),
      emptyOutDir: true,
      rollupOptions: {
        input: resolve(desktop, 'main/index.ts'),
        output: { format: 'es', entryFileNames: 'index.js' },
      },
    },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: resolve(desktop, 'out/preload'),
      emptyOutDir: true,
      rollupOptions: {
        input: resolve(desktop, 'preload/index.ts'),
        output: { format: 'cjs', entryFileNames: 'index.cjs', exports: 'auto' },
      },
    },
  },
  renderer: {
    root,
    base: '/',
    publicDir: resolve(root, 'public'),
    server: {
      host: '127.0.0.1',
      port: appPort,
      strictPort: true,
      headers: isolationHeaders,
    },
    build: {
      outDir: resolve(desktop, 'out/renderer'),
      emptyOutDir: true,
      rollupOptions: {
        input: Object.fromEntries(Object.entries(appPages).map(([page, file]) => [page.slice(1, -'.html'.length), resolve(root, file)])),
      },
    },
    resolve: {
      alias: {
        '@': root,
        'wxt/browser': resolve(desktop, 'shim/browser.ts'),
      },
    },
    define: unkernelPageDefines,
    plugins: [react(), tailwindcss(), unkernelPagePlugin(), browserLinuxRenderer()],
  },
});
