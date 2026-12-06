import type { KernelHandle } from 'unkernel/web';

const responseLimit = 8 * 1024 * 1024;

export interface GuestFetchInit {
  method?: string;
  headers?: [string, string][];
  body?: ArrayBuffer;
}

export async function fetchGuestPage(vm: KernelHandle, port: number, path: string, init: GuestFetchInit = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Enter a guest port from 1 to 65535.');
  const origin = new URL('http://127.0.0.1:' + port);
  const url = new URL(path, origin);
  if (url.origin !== origin.origin) throw new Error('Guest previews can only access the chosen guest server.');
  const response = await vm.fetch(url, {
    method: init.method ?? 'GET',
    headers: { 'accept-encoding': 'identity', ...(init.headers ? Object.fromEntries(init.headers) : {}) },
    ...(init.body ? { body: init.body } : {}),
    redirect: 'manual',
    signal: AbortSignal.timeout(12_000),
  });
  const contentType = response.headers.get('content-type') ?? 'text/plain';
  const parts: BlobPart[] = [];
  const reader = response.body?.getReader();
  let size = 0;
  if (reader) {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > responseLimit) throw new Error('This response is larger than the preview limit of 8 MiB.');
        parts.push(value.slice());
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
  }
  return {
    status: response.status, contentType, body: new Blob(parts, { type: contentType }),
    location: response.headers.get('location') ?? undefined,
  };
}
