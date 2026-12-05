import type { IncomingMessage, ServerResponse } from 'node:http';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, normalize, sep } from 'node:path';
import type { Plugin, ViteDevServer } from 'vite';
import { prepareUnkernelAssets } from '../build/unkernel-assets';
import { pickerHtml, pickerScript } from './picker-page';
import { appPages, isolationHeaders } from './pages';

const devCsp = "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; object-src 'self'; worker-src 'self';";

const generated = join(import.meta.dirname, '.generated');

function contained(root: string, target: string) {
  const prefix = normalize(root + sep);
  const file = normalize(target);
  return file === normalize(root) || file.startsWith(prefix);
}

async function writeAssets(directory: string) {
  const assets = await prepareUnkernelAssets();
  for (const asset of assets) {
    const dest = join(directory, asset.relativeDest);
    await mkdir(dirname(dest), { recursive: true });
    if ('contents' in asset && asset.contents !== undefined) await writeFile(dest, asset.contents);
    else if ('absoluteSrc' in asset) await copyFile(asset.absoluteSrc, dest);
  }
}

function mime(file: string) {
  if (file.endsWith('.wasm')) return 'application/wasm';
  if (file.endsWith('.json')) return 'application/json';
  if (file.endsWith('.txt') || file.endsWith('.md')) return 'text/plain; charset=utf-8';
  return 'text/javascript; charset=utf-8';
}

async function servePage(server: ViteDevServer, pathname: string) {
  const source = appPages[pathname as keyof typeof appPages];
  if (!source) return;
  const directory = `/${source.slice(0, source.lastIndexOf('/') + 1)}`;
  let html = await readFile(join(server.config.root, source), 'utf8');
  html = html.replace(/(src|href)="\.\/([^"]+)"/g, (_match, attr: string, rel: string) => `${attr}="${directory}${rel}"`);
  return server.transformIndexHtml(`/${source}`, html);
}

export function browserLinuxRenderer(): Plugin {
  return {
    name: 'browserlinux-renderer',
    configureServer(server) {
      server.middlewares.stack.unshift({
        route: '',
        handle: (req: IncomingMessage, res: ServerResponse, next: (error?: unknown) => void) => {
          void (async () => {
            const pathname = req.url?.split('?')[0] ?? '';
            const isolate = () => {
              for (const [key, value] of Object.entries(isolationHeaders)) res.setHeader(key, value);
            };
            if (pathname === '/device-picker.html' || pathname === '/device-picker.js') {
              isolate();
              res.statusCode = 200;
              res.setHeader('Content-Type', pathname.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8');
              if (pathname.endsWith('.html')) res.setHeader('Content-Security-Policy', devCsp);
              res.end(pathname.endsWith('.js') ? pickerScript : pickerHtml);
              return;
            }
            if (pathname.startsWith('/linux/')) {
              const file = normalize(join(generated, pathname));
              if (!contained(generated, file)) return next();
              isolate();
              res.statusCode = 200;
              res.setHeader('Content-Type', mime(file));
              res.end(await readFile(file));
              return;
            }
            const html = await servePage(server, pathname);
            if (html === undefined) return next();
            isolate();
            res.statusCode = 200;
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.setHeader('Content-Security-Policy', devCsp);
            res.end(html);
          })().catch(next);
        },
      });
    },
    async buildStart() {
      await writeAssets(generated);
    },
    async closeBundle() {
      if (this.environment?.name && this.environment.name !== 'client' && this.environment.name !== 'renderer') return;
      const outDir = this.environment?.config.build.outDir ?? join(import.meta.dirname, 'out/renderer');
      await writeAssets(outDir);
    },
  };
}
