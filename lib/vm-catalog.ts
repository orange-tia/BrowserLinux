import type { TailscaleControlState } from 'unkernel/web';
import { browser } from 'wxt/browser';
import { bootAssetLock, removeBootAssetFiles, selectedImage, withBootAssetRemoval, type BootAsset } from './boot-library';
import { isKernelTag } from './unkernel-release';
import { isVmId } from './vm-id';
import { savedSessionBoot } from './vm-session';
import { guestPackages, loadBootFiles, withoutVmAuthKey, type GuestPackageSet, type VmSettings } from './vm-settings';

export interface VmRecord {
  id: string;
  name: string;
  settings: VmSettings;
  deleting?: true;
}

interface VmCatalog {
  machines: VmRecord[];
}

export const vmCatalogKey = 'vmCatalog';
export const vmNameLength = 64;
const catalogLock = 'browserlinux-catalog';

function identityKey(vmId: string) {
  return `tailscaleIdentity:${vmId}`;
}

export function vmCatalogFromStorage(value: unknown): VmCatalog {
  const machines = (value as VmCatalog | undefined)?.machines;
  if (!Array.isArray(machines)) return { machines: [] };
  return { machines: machines.filter((vm) => isVmId(vm?.id) && isKernelTag(vm.settings?.boot?.kernel)) };
}

export async function loadVmCatalog(): Promise<VmCatalog> {
  const saved = await browser.storage.local.get(vmCatalogKey);
  return vmCatalogFromStorage(saved[vmCatalogKey]);
}

export async function loadVm(vmId: string) {
  const vm = (await loadVmCatalog()).machines.find(({ id }) => id === vmId);
  if (!vm) throw new Error('This virtual machine no longer exists.');
  return vm;
}

async function updateCatalog<T>(update: (catalog: VmCatalog) => Promise<T>) {
  return navigator.locks.request(catalogLock, async () => update(await loadVmCatalog()));
}

async function referencedBootAssets({ machines }: VmCatalog) {
  const suspended = await Promise.all(machines.map(({ id }) => savedSessionBoot(id)));
  const used = new Set<string>();
  for (const boot of [...machines.map(({ settings }) => settings.boot), ...suspended]) {
    if (!boot) continue;
    used.add(bootAssetLock({ kernel: boot.kernel }));
    const image = selectedImage(boot);
    if (image) used.add(bootAssetLock({ kernel: boot.kernel, image }));
  }
  return used;
}

export async function loadBootUsage() {
  const used = await referencedBootAssets(await loadVmCatalog());
  const { held = [] } = await navigator.locks.query();
  for (const lock of held) if (lock.mode === 'shared' && lock.name) used.add(lock.name);
  return used;
}

export function removeUnusedBootAsset(asset: BootAsset) {
  return withBootAssetRemoval(asset, () => updateCatalog(async (catalog) => {
    if ((await referencedBootAssets(catalog)).has(bootAssetLock(asset))) throw new Error('This download is assigned to a VM.');
    await removeBootAssetFiles(asset);
  }));
}

export function vmName(value: string) {
  const name = value.trim();
  if (!name || name.length > vmNameLength) throw new Error(`Enter a name with up to ${vmNameLength} characters.`);
  return name;
}

export function createVm(name: string, settings: VmSettings) {
  const vm: VmRecord = { id: crypto.randomUUID(), name: vmName(name), settings };
  return updateCatalog(async (catalog) => {
    await loadBootFiles(settings.boot);
    await browser.storage.local.set({ [vmCatalogKey]: { machines: [...catalog.machines, vm] } });
    return vm;
  });
}

export function saveVm(previous: VmRecord, name: string, settings: VmSettings) {
  return updateCatalog(async (catalog) => {
    const current = catalog.machines.find(({ id }) => id === previous.id);
    if (!current || current.deleting) throw new Error('This virtual machine is being removed or has been deleted.');
    if (current.name !== previous.name || JSON.stringify(withoutVmAuthKey(current.settings)) !== JSON.stringify(withoutVmAuthKey(previous.settings))) {
      throw new Error('These settings changed in another tab. Discard your edits to load the latest settings.');
    }
    if (JSON.stringify(settings.boot) !== JSON.stringify(current.settings.boot)) await loadBootFiles(settings.boot);
    if (settings.network.authKey === previous.settings.network.authKey) {
      settings = { ...settings, network: { ...settings.network, authKey: current.settings.network.authKey } };
    }
    const vm: VmRecord = { id: previous.id, name: vmName(name), settings };
    await browser.storage.local.set({ [vmCatalogKey]: { machines: catalog.machines.map((record) => record.id === vm.id ? vm : record) } });
  });
}

export async function loadVmIdentity(vmId: string) {
  const key = identityKey(vmId);
  return (await browser.storage.local.get(key))[key] as TailscaleControlState | undefined;
}

export function saveVmIdentity(vmId: string, identity: TailscaleControlState, authKey?: string) {
  return updateCatalog(async (catalog) => {
    const vm = catalog.machines.find(({ id }) => id === vmId);
    if (!vm || vm.deleting) return;
    const writes: Record<string, unknown> = { [identityKey(vmId)]: identity };
    if (identity.authorized && authKey && vm.settings.network.authKey === authKey) {
      const next = { ...vm, settings: withoutVmAuthKey(vm.settings) };
      writes[vmCatalogKey] = { machines: catalog.machines.map((record) => record.id === vmId ? next : record) };
    }
    await browser.storage.local.set(writes);
  });
}

export function markGuestPackagesInstalled(vmId: string, sets: GuestPackageSet[]) {
  return updateCatalog(async (catalog) => {
    const vm = catalog.machines.find(({ id }) => id === vmId);
    if (!vm || vm.deleting) return;
    const packages = guestPackages(vm.settings);
    const next = { ...packages };
    if (sets.includes('plasma') && next.plasma === 'install') next.plasma = 'installed';
    if (sets.includes('kali-tools') && next.kaliTools === 'install') next.kaliTools = 'installed';
    if (next.plasma === packages.plasma && next.kaliTools === packages.kaliTools) return;
    const settings: VmSettings = { ...vm.settings, packages: next };
    await browser.storage.local.set({
      [vmCatalogKey]: { machines: catalog.machines.map((record) => record.id === vmId ? { ...record, settings } : record) },
    });
  });
}

export function markVmForDeletion(vmId: string) {
  return updateCatalog(async (catalog) => {
    const vm = catalog.machines.find(({ id }) => id === vmId);
    if (!vm || vm.deleting) return;
    await browser.storage.local.set({ [vmCatalogKey]: {
      machines: catalog.machines.map((record) => record.id === vmId ? { ...record, deleting: true } : record),
    } });
  });
}

export function forgetVm(vmId: string) {
  return updateCatalog(async (catalog) => {
    if (!catalog.machines.some((vm) => vm.id === vmId && vm.deleting)) return;
    await browser.storage.local.remove(identityKey(vmId));
    await browser.storage.local.set({ [vmCatalogKey]: { machines: catalog.machines.filter(({ id }) => id !== vmId) } });
  });
}
