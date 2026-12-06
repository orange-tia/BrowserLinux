import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'wxt';
import { unkernelPageDefines, unkernelPagePlugin } from './build/unkernel-page';
import { prepareUnkernelAssets } from './build/unkernel-assets';
import { extensionIcons } from './lib/extension-icons';

export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  vite: () => ({ plugins: [tailwindcss(), unkernelPagePlugin()], define: unkernelPageDefines }),
  manifestVersion: 3,
  manifest: {
    name: 'BrowserLinux',
    minimum_chrome_version: '137',
    icons: extensionIcons('dark'),
    action: { default_title: 'BrowserLinux', default_icon: extensionIcons('dark') },
    commands: {
      _execute_action: { suggested_key: { default: 'Ctrl+B' } },
    },
    permissions: ['offscreen', 'storage', 'unlimitedStorage', 'system.cpu', 'system.memory'],
    host_permissions: [
      'https://controlplane.tailscale.com/*',
      'https://api.github.com/*',
      'https://github.com/*',
      'https://release-assets.githubusercontent.com/*',
    ],
    optional_host_permissions: ['https://*/*'],
    cross_origin_opener_policy: { value: 'same-origin' },
    cross_origin_embedder_policy: { value: 'require-corp' },
    content_security_policy: {
      extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
    },
  },
  hooks: {
    'prepare:publicPaths': (_wxt, paths) => {
      paths.push('/linux/unkernel/web.mjs');
    },
    'vite:build:extendConfig': (entrypoints, config) => {
      // WXT builds entrypoint groups separately. Give each group's notices a unique path.
      const group = entrypoints.map(({ name }) => name).join('-');
      config.build ??= {};
      config.build.license = { fileName: `licenses/bundle-${group}.md` };
    },
    'build:publicAssets': async (wxt, files) => {
      for (const file of ['LICENSE', 'THIRD-PARTY.md']) {
        files.push({ absoluteSrc: resolve(wxt.config.root, file), relativeDest: file });
      }
      for (const name of ['tailwindcss', 'tw-animate-css']) {
        files.push({
          absoluteSrc: resolve(wxt.config.root, 'node_modules', name, 'LICENSE'),
          relativeDest: `licenses/${name}.txt`,
        });
      }
      files.push(...await prepareUnkernelAssets());
    },
  },
});
