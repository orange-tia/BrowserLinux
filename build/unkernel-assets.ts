import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const packageDirectory = dirname(require.resolve('unkernel/package.json'));

export async function prepareUnkernelAssets() {
  const prefix = 'linux/unkernel/';
  const dist = join(packageDirectory, 'dist');
  const kernel = await WebAssembly.compile(await readFile(join(dist, 'unkernel.wasm')));
  const [dataDiskTemplate] = WebAssembly.Module.customSections(kernel, 'unkernel.datadisk');
  if (!dataDiskTemplate) throw new Error('The unkernel package is missing its data disk template.');
  const workers = new Map<string, string>();

  // The SDK embeds its workers as string literals. Emit them as packaged module
  // files so Manifest V3 can load them under its extension script policy.
  function externalizeWorkers(source: string): string {
    const workerCall = /\b\w+\(("(?:\/\*unkernel-worker:([a-z]+)\*\/)(?:\\.|[^"\\\r\n])*")\)/g;
    return source.replace(workerCall, (_call, literal: string, kind: string) => {
      const file = `worker-${kind}.mjs`;
      const contents = externalizeWorkers(JSON.parse(literal));
      const existing = workers.get(file);
      if (existing !== undefined && existing !== contents) {
        throw new Error(`Conflicting unkernel worker sources for ${file}.`);
      }
      workers.set(file, contents);
      return `new URL("./${file}", import.meta.url)`;
    });
  }

  const worklets: { relativeDest: string; contents: string }[] = [];
  const source = await readFile(join(dist, 'web.mjs'), 'utf8');
  const audioStart = 'function mayStart() {';
  if (!source.includes(audioStart)) throw new Error('The pinned unkernel SDK has a different audio startup check.');
  const web = externalizeWorkers(source)
    // Chrome permits playback in the offscreen extension document, which cannot receive gestures.
    .replace(audioStart, `${audioStart}\n\tif (globalThis.__browserlinuxHostAudio) return true;\n\tif (location.protocol === 'chrome-extension:' && location.pathname === '/vm-host.html') return true;`)
    .replace(/const (AUDIO_WORKLET|CAPTURE_WORKLET) = `\n([\s\S]*?)\n`;/g, (_match, name: string, contents: string) => {
      const file = name === 'AUDIO_WORKLET' ? 'playback-worklet.mjs' : 'capture-worklet.mjs';
      const script = contents.replace(/\$\{([A-Z_]+)\}/g, (_reference, constant: string) => {
        const value = source.match(new RegExp(`^const ${constant} = ([0-9.]+);$`, 'm'))?.[1];
        if (!value) throw new Error(`The unkernel audio worklet constant ${constant} is missing.`);
        return value;
      });
      worklets.push({ relativeDest: prefix + file, contents: script });
      return `const ${name} = new URL('./${file}', import.meta.url).href;`;
    })
    .replace(/URL\.createObjectURL\(new Blob\(\[(AUDIO_WORKLET|CAPTURE_WORKLET)\], \{ type: "text\/javascript" \}\)\)/g, '$1');
  if (!workers.has('worker-web.mjs')) {
    throw new Error('The pinned unkernel SDK does not contain the expected browser worker.');
  }
  if (worklets.length !== 2) throw new Error('The pinned unkernel SDK does not contain both audio worklets.');
  return [
    { relativeDest: `${prefix}web.mjs`, contents: web },
    { relativeDest: `${prefix}data-disk-template.base64`, contents: Buffer.from(dataDiskTemplate).toString('base64') },
    ...worklets,
    ...Array.from(workers, ([file, contents]) => ({ relativeDest: prefix + file, contents })),
    ...[
      'virgl.mjs', 'virgl.wasm', 'kwvk-naga.wasm',
      '_chunks/core.mjs', '_chunks/client.mjs', '_chunks/vk-host.mjs',
      '_chunks/vk-shader.mjs', '_chunks/rolldown-runtime.mjs',
    ].map((file) => ({
      absoluteSrc: join(dist, file),
      relativeDest: prefix + file,
    })),
    ...['LICENSE', 'LICENSE-MIT', 'THIRD-PARTY.md'].map((file) => ({
      absoluteSrc: join(packageDirectory, file),
      relativeDest: prefix + file,
    })),
  ];
}
