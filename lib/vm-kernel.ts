import { kernelMemory64Capability, type BootSettings } from './boot-library';
import { moduleIsMemory64 } from 'unkernel/web';
import type { CreateKernelOptions, KernelSnapshot, NetSpec, TailscaleControlState, TailscaleEvent, WorkerOption } from 'unkernel/web';
import type { HostResources } from './host-resources';
import { loadUnkernel } from './unkernel';
import { freeWispServer, gibibyte, loadBootFiles, splitList, tailnetEnabled, validateGuestResources, type VmSettings } from './vm-settings';

export interface VmAllocation {
  cpus: number;
  memoryMiB: number;
}

interface StartVmKernelOptions {
  settings: VmSettings;
  host: HostResources;
  diskName?: string;
  identity?: TailscaleControlState;
  restore?: KernelSnapshot;
  signal: AbortSignal;
  reserveResources(allocation: VmAllocation): void;
  onTailscale: (event: TailscaleEvent) => void;
  onDiskError: () => void;
  onOutput: (bytes: Uint8Array) => void;
  onLog: (message: string) => void;
}

function makeNetwork(settings: VmSettings['network'], identity?: TailscaleControlState): NetSpec | undefined {
  if (settings.mode === 'offline') return;
  let servers: string[] = [];
  if (settings.mode === 'freewisp') servers = [freeWispServer];
  else if (settings.mode === 'wisp') servers = splitList(settings.wispServers);
  return {
    kind: 'net',
    backend: { kind: 'wisp', servers },
    tailscale: tailnetEnabled(settings) ? {
      hostname: settings.hostname,
      exitNode: settings.exitNode || undefined,
      acceptRoutes: settings.acceptRoutes,
      controlURL: settings.controlUrl || undefined,
      controlPublicKey: settings.controlKey || undefined,
      authKey: settings.authKey || undefined,
      state: identity,
    } : undefined,
  };
}

export async function startVmKernel({
  settings, host, diskName, identity, restore, signal, reserveResources, onTailscale, onDiskError, onOutput, onLog,
}: StartVmKernelOptions) {
  const { cpu, memory, storage, display, sound, boot, network } = settings;
  const cores = restore?.cpus ?? cpu.cores;
  const memoryMiB = restore ? restore.memory.byteLength / (1024 ** 2) : memory.mib;
  const memory64 = await kernelMemory64Capability(boot.kernel);
  validateGuestResources(cores, memoryMiB, host, memory64);
  const [sdk, { kernel, image }] = await Promise.all([loadUnkernel(), loadBootFiles(boot)]);
  signal.throwIfAborted();
  const cpuBlocker = sdk.webCpuBlocker({ worker: true });
  if (cores > 1 && cpuBlocker) throw new Error(cpuBlocker + ' Set this VM to one vCPU in Compute for a fresh boot.');
  reserveResources({ cpus: cores, memoryMiB });

  let kernelUrl: string | undefined;
  let imageUrl: string | undefined;
  const media: {
    audio?: ReturnType<typeof sdk.createAudioOut>;
    microphone?: ReturnType<typeof sdk.createAudioIn>;
    camera?: ReturnType<typeof sdk.createCamera>;
  } = {};
  async function release() {
    if (kernelUrl) URL.revokeObjectURL(kernelUrl);
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    await Promise.allSettled(Object.values(media).map(async (device) => device.close()));
  }

  try {
    kernelUrl = URL.createObjectURL(kernel);
    if (image) imageUrl = URL.createObjectURL(image.file);
    if (image && restore) {
      const [root, ...disks] = restore.disks;
      if (root?.stamp !== image.stamp) {
        throw new Error('The saved session requires a different image. Discard the session to boot the configured image.');
      }
      // Unkernel restores against this boot's temporary disk URL.
      restore = { ...restore, disks: [{ ...root, stamp: `base ${imageUrl} ${image.file.size} ` }, ...disks] };
    }
    if (sound.playback) media.audio = sdk.createAudioOut({ muted: sound.muted, log: onLog });
    if (sound.microphone) media.microphone = sdk.createAudioIn({ log: onLog });
    if (sound.camera) media.camera = sdk.createCamera({ log: onLog });

    const [width = 1024, height = 768] = display.resolution.split('x').map(Number);
    const cmdline = [
      cpu.cmdline.trim() || 'console=hvc0 rdinit=/init',
      boot.mode === 'safe' ? 'kw.root=initramfs' : '',
      cpu.verbose ? 'ignore_loglevel' : '',
      display.gl ? 'kw.gl=1' : '',
      // The guest's wland relay, for the desktop window's Wayland apps. It
      // dials only when an app speaks Wayland, so an unused relay is idle.
      'kw.wayland=1',
    ].filter(Boolean).join(' ');

    const options: CreateKernelOptions & WorkerOption & { worker: true } = {
      worker: true,
      kernel: kernelUrl,
      transferRestore: true,
      cpus: cores,
      jit: cpu.jit,
      cmdline,
      memoryMiB,
      memoryFallbackMiB: memory.allowFallback ? undefined : [],
      distro: imageUrl,
      disks: storage.enabled ? [{ kind: 'data', backend: 'opfs', template: 'bundled', name: diskName, size: Math.floor(storage.gib * gibibyte) }] : [],
      display: display.enabled || display.gpu ? { width, height } : false,
      gpu: display.gpu,
      // kwshm, for the desktop window's Wayland apps. A session suspended
      // before this was on rejects its restore: discard and start fresh.
      shm: true,
      vsock: true,
      gl: display.gl,
      vk: display.vk,
      va: display.va,
      sound: media.audio,
      soundIn: media.microphone,
      camera: media.camera,
      serial: settings.serial.ports,
      bluetooth: settings.bluetooth.enabled,
      usb: settings.usb.ports,
      net: makeNetwork(network, identity),
      restore,
      signal,
      onTailscale,
      onDiskError,
      onOutput,
      log: onLog,
    };
    const vm = await sdk.createKernel(options);
    void vm.exited.then(release, release);
    return { vm, imageStamp: image?.stamp, ...media };
  } catch (error) {
    await release();
    throw error;
  }
}


