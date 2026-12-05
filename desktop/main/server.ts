import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { dirname, join, normalize, sep } from 'node:path';
import { appOrigin, appPages, appPort, documentCsp, isolationHeaders, type AppPage } from '../pages';
import { pickerHtml, pickerScript } from '../picker-page';

function mime(file: string) {
  if (file.endsWith('.html')) return 'text/html; charset=utf-8';
  if (file.endsWith('.js') || file.endsWith('.mjs')) return 'text/javascript; charset=utf-8';
  if (file.endsWith('.css')) return 'text/css; charset=utf-8';
  if (file.endsWith('.wasm')) return 'application/wasm';
  if (file.endsWith('.json')) return 'application/json';
  if (file.endsWith('.svg')) return 'image/svg+xml';
  if (file.endsWith('.png')) return 'image/png';
  if (file.endsWith('.txt') || file.endsWith('.md')) return 'text/plain; charset=utf-8';
  return 'application/octet-stream';
}

function contained(root: string, target: string) {
  const prefix = normalize(root + sep);
  const file = normalize(target);
  return file === normalize(root) || file.startsWith(prefix);
}

export function startStaticServer(rendererRoot: string) {
  const server = createServer(async (req, res) => {
    for (const [key, value] of Object.entries(isolationHeaders)) res.setHeader(key, value);
    const pathname = new URL(req.url ?? '/', appOrigin).pathname;
    if (pathname === '/device-picker.html' || pathname === '/device-picker.js') {
      res.setHeader('Content-Type', pathname.endsWith('.js') ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8');
      if (pathname.endsWith('.html')) res.setHeader('Content-Security-Policy', documentCsp);
      res.end(pathname.endsWith('.js') ? pickerScript : pickerHtml);
      return;
    }
    const mapped = appPages[pathname as AppPage];
    const relative = mapped ?? pathname.replace(/^\/+/, '');
    const file = normalize(join(rendererRoot, relative));
    if (!relative || !contained(rendererRoot, file)) {
      res.statusCode = 404;
      res.end('Not found.');
      return;
    }
    const info = await stat(file).catch(() => undefined);
    if (!info?.isFile()) {
      res.statusCode = 404;
      res.end('Not found.');
      return;
    }
    const bytes = await readFile(file);
    const body = mapped
      ? bytes.toString('utf8').replace(/(src|href)="(?!https?:|app:|data:|#|\/)([^"]+)"/g, (_match, attr: string, rel: string) => {
        const absolute = '/' + normalize(join(dirname(relative), rel)).replaceAll('\\', '/').replace(/^\/+/, '');
        return `${attr}="${absolute}"`;
      })
      : bytes;
    res.setHeader('Content-Type', mime(file));
    if (mapped || file.endsWith('.html')) res.setHeader('Content-Security-Policy', documentCsp);
    res.end(body);
  });
  return new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(appPort, '127.0.0.1', () => resolve());
  });
}
