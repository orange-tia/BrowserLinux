import type { VmConnection } from '@/lib/vm-client';

interface DesktopSave {
  pickSavePath(filename: string): Promise<boolean>;
  writeSaveChunk(chunk: Uint8Array): Promise<void>;
  finishSave(): Promise<void>;
  abortSave(): Promise<void>;
}

function desktopSave() {
  return (globalThis as { desktop?: DesktopSave }).desktop;
}

export async function downloadDiskBackup(connection: VmConnection, vmName: string) {
  const backup = await connection.request({ type: 'disk-export' });
  const filename = `${vmName.replace(/[^a-z0-9_-]+/gi, '-').replace(/^-+|-+$/g, '') || 'browserlinux'}-data.kwsparse.gz`;
  const desktop = desktopSave();
  if (desktop?.pickSavePath) {
    if (!(await desktop.pickSavePath(filename))) return;
    try {
      const bytes = new Uint8Array(await backup.arrayBuffer());
      const chunkSize = 8 * 1024 * 1024;
      for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
        await desktop.writeSaveChunk(bytes.subarray(offset, offset + chunkSize));
      }
      await desktop.finishSave();
    } catch (error) {
      await desktop.abortSave().catch(() => {});
      throw error;
    }
    return;
  }
  const url = URL.createObjectURL(backup);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
