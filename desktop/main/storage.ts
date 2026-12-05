import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { app, BrowserWindow } from 'electron';

export interface StorageChange {
  oldValue?: unknown;
  newValue?: unknown;
}

const identityPrefix = 'tailscaleIdentity:';

function dataRoot() {
  return join(app.getPath('userData'), 'data');
}

function fileForKey(key: string) {
  if (key === 'vmCatalog') return join(dataRoot(), 'catalog.json');
  if (key === 'globalSettings') return join(dataRoot(), 'settings.json');
  if (key.startsWith(identityPrefix)) return join(dataRoot(), 'identities', `${key.slice(identityPrefix.length)}.json`);
  return join(dataRoot(), 'keys', `${encodeURIComponent(key)}.json`);
}

async function readJson(file: string) {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as unknown;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
}

async function writeJson(file: string, value: unknown) {
  await mkdir(dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, JSON.stringify(value));
  await rename(temporary, file);
}

export async function storageGet(keys: string[] | null) {
  const selected = keys ?? ['vmCatalog', 'globalSettings'];
  const items: Record<string, unknown> = {};
  await Promise.all(selected.map(async (key) => {
    const value = await readJson(fileForKey(key));
    if (value !== undefined) items[key] = value;
  }));
  if (!keys) {
    const { readdir } = await import('node:fs/promises');
    const directory = join(dataRoot(), 'identities');
    const names = await readdir(directory).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return [];
      throw error;
    });
    await Promise.all(names.filter((name) => name.endsWith('.json')).map(async (name) => {
      const id = name.slice(0, -'.json'.length);
      const key = identityPrefix + id;
      const value = await readJson(join(directory, name));
      if (value !== undefined) items[key] = value;
    }));
  }
  return items;
}

export async function storageSet(items: Record<string, unknown>) {
  const changes: Record<string, StorageChange> = {};
  await mkdir(dataRoot(), { recursive: true });
  for (const [key, value] of Object.entries(items)) {
    const file = fileForKey(key);
    const oldValue = await readJson(file);
    await writeJson(file, value);
    changes[key] = { oldValue, newValue: value };
  }
  broadcast(changes);
}

export async function storageRemove(keys: string[]) {
  const changes: Record<string, StorageChange> = {};
  for (const key of keys) {
    const file = fileForKey(key);
    const oldValue = await readJson(file);
    if (oldValue === undefined) continue;
    await rm(file, { force: true });
    changes[key] = { oldValue };
  }
  if (Object.keys(changes).length) broadcast(changes);
}

function broadcast(changes: Record<string, StorageChange>) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send('storage-changed', changes);
  }
}

export function launchedMarker() {
  return join(dataRoot(), 'launched');
}
