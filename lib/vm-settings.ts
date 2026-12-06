import { browser } from 'wxt/browser';
import { findBootFiles, type BootSettings } from './boot-library';
import { isDesktop } from './is-desktop';
import { kernelMemory64Capability } from './boot-library';
import { guestResourceLimits, kernelMemoryLimitMiB, minimumGuestMemoryMiB, type HostResources } from './host-resources';
import { formatDistroName } from './unkernel-release';

export const bootModeLabels = { normal: 'Normal', safe: 'Safe mode', recovery: 'Unkernel recovery shell' } as const;

export const networkModeLabels = {
  offline: 'Offline',
  tailscale: 'Tailscale',
  freewisp: 'FreeWisp',
  wisp: 'Custom Wisp Server',
} as const;
export const freeWispServer = 'wss://wisp.freewisp.org/';

export interface NetworkSettings {
  mode: keyof typeof networkModeLabels;
  wispServers: string;
  tailscaleWithWisp: boolean;
  exitNode: string;
  hostname: string;
  acceptRoutes: boolean;
  controlUrl: string;
  controlKey: string;
  authKey: string;
}

export interface VmSettings {
  cpu: { cores: number; jit: boolean; verbose: boolean; cmdline: string };
  memory: { mib: number; allowFallback: boolean };
  boot: BootSettings;
  storage: { enabled: boolean; gib: number };
  network: NetworkSettings;
  display: {
    enabled: boolean; resolution: string; gpu: boolean; gl: boolean; vk: boolean; va: boolean;
  };
  sound: { playback: boolean; muted: boolean; microphone: boolean; camera: boolean };
  serial: { ports: number; reconnect: boolean };
  bluetooth: { enabled: boolean; services: string };
  usb: { ports: number; reconnect: boolean };
  session: { idleSeconds: number };
  packages: GuestPackageSettings;
}

export const guestPackageSets = ['plasma', 'kali-tools'] as const;
export type GuestPackageSet = (typeof guestPackageSets)[number];
export type GuestPackageStatus = 'off' | 'install' | 'installed';

export interface GuestPackageSettings {
  plasma: GuestPackageStatus;
  kaliTools: GuestPackageStatus;
}

export const displayResolutions = ['640x480', '800x600', '1024x768', '1280x720', '1600x900', '1920x1080'] as const;
export const gibibyte = 1024 ** 3;
export const minimumDiskGiB = 4;

export function createVmSettings(): VmSettings {
  return {
    cpu: { cores: 1, jit: true, verbose: false, cmdline: '' },
    memory: { mib: 512, allowFallback: true },
    boot: { kernel: '', image: '', mode: 'normal', runtime: 'host' },
    storage: { enabled: true, gib: minimumDiskGiB },
    network: {
      mode: 'offline', wispServers: '', tailscaleWithWisp: false, exitNode: '',
      hostname: `browserlinux-${crypto.randomUUID().slice(0, 8)}`,
      acceptRoutes: false, controlUrl: '', controlKey: '', authKey: '',
    },
    display: { enabled: true, resolution: '1024x768', gpu: false, gl: false, vk: false, va: false },
    sound: { playback: true, muted: false, microphone: false, camera: false },
    serial: { ports: 0, reconnect: false },
    bluetooth: { enabled: false, services: '' },
    usb: { ports: 0, reconnect: false },
    session: { idleSeconds: -1 },
    packages: { plasma: 'off', kaliTools: 'off' },
  };
}

export function guestPackages(settings: { packages?: GuestPackageSettings }): GuestPackageSettings {
  const packages = settings.packages;
  const status = (value: GuestPackageStatus | undefined): GuestPackageStatus => value === 'install' || value === 'installed' ? value : 'off';
  return { plasma: status(packages?.plasma), kaliTools: status(packages?.kaliTools) };
}

export function pendingGuestPackages(settings: { packages?: GuestPackageSettings }) {
  const packages = guestPackages(settings);
  const sets: GuestPackageSet[] = [];
  if (packages.plasma === 'install') sets.push('plasma');
  if (packages.kaliTools === 'install') sets.push('kali-tools');
  return sets;
}

export function guestPackageLabel(settings: { packages?: GuestPackageSettings }) {
  const packages = guestPackages(settings);
  const names = [
    packages.plasma === 'off' ? '' : packages.plasma === 'installed' ? 'KDE Plasma installed' : 'KDE Plasma',
    packages.kaliTools === 'off' ? '' : packages.kaliTools === 'installed' ? 'Kali tools installed' : 'Kali tools',
  ].filter(Boolean);
  return names.length ? names.join(', ') : 'None';
}

export function tailnetEnabled(network: Pick<NetworkSettings, 'mode' | 'tailscaleWithWisp'>) {
  return network.mode === 'tailscale' || (network.mode === 'wisp' && network.tailscaleWithWisp);
}

export async function allowLoginServer(network: NetworkSettings) {
  if (!tailnetEnabled(network) || !network.controlUrl || network.controlKey) return;
  const url = new URL(network.controlUrl);
  if (url.origin === 'https://controlplane.tailscale.com') return;
  const granted = await browser.permissions.request({ origins: [`https://${url.hostname}/*`] });
  if (!granted) throw new VmSettingsError('network', 'Allow access to the login server or enter its public Noise key.');
}

export function tailnetLoginUrl(authUrl?: string, controlUrl?: string) {
  const url = URL.parse(authUrl ?? '');
  if (url?.protocol !== 'https:') return;
  if (url.origin === 'https://login.tailscale.com' || url.origin === URL.parse(controlUrl ?? '')?.origin) return url.href;
}

export function withoutVmAuthKey(settings: VmSettings): VmSettings {
  return settings.network.authKey ? { ...settings, network: { ...settings.network, authKey: '' } } : settings;
}

export function requiresVmReboot(previous: VmSettings, next: VmSettings) {
  const hardware = ['cpu', 'memory', 'boot', 'storage', 'display', 'serial', 'bluetooth', 'usb'] as const;
  return hardware.some((section) => JSON.stringify(previous[section]) !== JSON.stringify(next[section]))
    || (['playback', 'microphone', 'camera'] as const).some((device) => previous.sound[device] !== next.sound[device])
    || JSON.stringify(withoutVmAuthKey(previous).network) !== JSON.stringify(withoutVmAuthKey(next).network)
    || (!!next.network.authKey && next.network.authKey !== previous.network.authKey);
}

export function vmImageLabel(boot: BootSettings) {
  return boot.mode === 'recovery' ? bootModeLabels.recovery : formatDistroName(boot.image) || 'Choose an image';
}

export function formatRam(mib: number) {
  return mib >= 1024 && mib % 512 === 0 ? `${mib / 1024} GiB` : `${mib} MiB`;
}

export function formatCpu(cores: number) {
  return `${cores} ${cores === 1 ? 'vCPU' : 'vCPUs'}`;
}

export function formatDisk(gib: number) {
  return `${gib} GiB`;
}

export function splitList(value: string) {
  return value.split(/[\s,]+/).filter(Boolean);
}

export class VmSettingsError extends Error {
  constructor(readonly section: 'compute' | 'boot' | 'storage' | 'network' | 'bluetooth' | 'packages', message: string) {
    super(message);
  }
}

export async function loadBootFiles(boot: BootSettings) {
  if (!boot.kernel) throw new VmSettingsError('boot', 'Choose a kernel version in Boot.');
  const { kernel, image } = await findBootFiles(boot);
  const settingsLabel = isDesktop() ? 'Settings' : 'Extension Settings';
  if (!kernel) throw new VmSettingsError('boot', `Download unkernel ${boot.kernel} in ${settingsLabel} → Kernels.`);
  if (boot.mode !== 'recovery') {
    if (!boot.image) throw new VmSettingsError('boot', 'Choose a Linux image in Boot.');
    if (!image) throw new VmSettingsError('boot', `Download ${formatDistroName(boot.image)} for this kernel in ${settingsLabel} → Images.`);
  }
  return { kernel, image };
}

function isValidExitNode(name: string) {
  if (!name || name.length > 253) return false;
  const parts = name.replace(/\.$/, '').split('.');
  if (!parts.every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part))) return false;
  if (!/^[\d.]+$/.test(name)) return true;
  const octets = parts.map(Number);
  const [first, second = 0] = octets;
  return octets.length === 4 && octets.every((part) => part <= 255)
    && first === 100 && second >= 64 && second <= 127;
}

function prepareNetwork(input: NetworkSettings): NetworkSettings {
  const servers = splitList(input.wispServers);
  const network = {
    ...input,
    wispServers: servers.join(', '),
    exitNode: input.exitNode.trim().toLowerCase(),
    hostname: input.hostname.trim().toLowerCase(),
    controlUrl: input.controlUrl.trim().replace(/\/+$/, ''),
    controlKey: input.controlKey.trim(),
    authKey: input.authKey.trim(),
  };
  if (network.mode === 'wisp') {
    if (!servers.length || !servers.every((server) => {
      const url = URL.parse(server);
      return url?.protocol === 'wss:' && !url.username && !url.password && !url.hash;
    })) throw new VmSettingsError('network', 'Enter one or more secure Wisp WebSocket URLs beginning with wss://.');
  }
  if (!tailnetEnabled(network)) return network;
  if (network.exitNode && !isValidExitNode(network.exitNode)) {
    throw new VmSettingsError('network', 'Enter the exit node’s device name, MagicDNS name, or Tailscale IPv4 address.');
  }
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(network.hostname)) {
    throw new VmSettingsError('network', 'Enter a device name with up to 63 letters, numbers, or hyphens.');
  }
  if (network.controlUrl) {
    const url = URL.parse(network.controlUrl);
    if (url?.protocol !== 'https:' || url.username || url.password || url.hash || url.search) {
      throw new VmSettingsError('network', 'Enter an HTTPS address for the login server.');
    }
  }
  if (network.controlKey && !/^mkey:[a-f0-9]{64}$/i.test(network.controlKey)) {
    throw new VmSettingsError('network', 'Enter the login server’s public Noise key beginning with mkey:.');
  }
  return network;
}

export function validateGuestResources(cpus: number, memoryMiB: number, host?: HostResources, memory64 = false) {
  const limits = guestResourceLimits(host, memory64);
  if (!Number.isSafeInteger(cpus) || cpus < 1 || cpus > limits.cpus) {
    throw new VmSettingsError('compute', `Enter a whole vCPU count from 1 to ${limits.cpus}.`);
  }
  if (Number.isSafeInteger(memoryMiB) && memoryMiB > kernelMemoryLimitMiB && !memory64) {
    throw new VmSettingsError('compute', 'This kernel keeps guest RAM below 4 GiB. Use a data disk for more space.');
  }
  if (!Number.isSafeInteger(memoryMiB) || memoryMiB < minimumGuestMemoryMiB || memoryMiB > limits.memoryMiB) {
    throw new VmSettingsError('compute', `Enter a whole RAM size from ${minimumGuestMemoryMiB} to ${limits.memoryMiB} MiB.`);
  }
}

export async function prepareVmSettings(settings: VmSettings, host?: HostResources): Promise<VmSettings> {
  const memory64 = await kernelMemory64Capability(settings.boot.kernel);
  const packages = guestPackages(settings);
  const requested = pendingGuestPackages({ packages });
  if (requested.length) {
    if (settings.boot.mode === 'recovery' || settings.boot.image !== 'debian') {
      throw new VmSettingsError('packages', 'KDE Plasma and Kali tools can be installed on Debian.');
    }
    if (settings.network.mode === 'offline') throw new VmSettingsError('network', 'Turn networking on before installing packages.');
    if (!settings.storage.enabled) throw new VmSettingsError('storage', 'Attach a data disk so installed packages survive reboot.');
  }
  settings = { ...settings, packages };
  validateGuestResources(settings.cpu.cores, settings.memory.mib, host, memory64);
  if (!Number.isFinite(settings.storage.gib) || settings.storage.gib < minimumDiskGiB || settings.storage.gib > 1024) {
    throw new VmSettingsError('storage', `Enter a data disk capacity between ${minimumDiskGiB} and 1024 GiB.`);
  }
  const services = splitList(settings.bluetooth.services);
  if (!services.every((id) => /^(?:[a-f0-9]{4}|[a-f0-9]{8}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(id))) {
    throw new VmSettingsError('bluetooth', 'Enter Bluetooth service UUIDs separated by commas.');
  }
  return {
    ...settings,
    boot: { ...settings.boot, runtime: settings.boot.runtime === 'desktop' ? 'desktop' : 'host' },
    bluetooth: { ...settings.bluetooth, services: services.join(', ') },
    network: prepareNetwork(settings.network),
  };
}
