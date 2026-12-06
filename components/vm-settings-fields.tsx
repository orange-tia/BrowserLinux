import { ArrowUpRight, Bluetooth, Cable, Cpu, HardDrive, Monitor, MonitorCog, Moon, Network, Package, Settings2, Usb, Volume2, type LucideIcon } from 'lucide-react';
import type { TailscaleStatus } from 'unkernel/web';
import { isDesktop } from '@/lib/is-desktop';
import { useKernelMemory64 } from '@/lib/use-kernel-memory64';
import { diskStepsGiB, guestResourceLimits, kernelMemoryLimitMiB, minimumGuestMemoryMiB, ramStepsMiB, rangedValues, type HostResources } from '@/lib/host-resources';
import { displayResolutions, formatCpu, formatDisk, formatRam, freeWispServer, guestPackages, minimumDiskGiB, networkModeLabels, tailnetEnabled, type VmSettings } from '@/lib/vm-settings';
import { CountSelect, QuantityField, SettingRow, SettingsGroup, Toggle } from './settings-controls';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { NativeSelect, NativeSelectOption } from './ui/native-select';
import { VmBootFields } from './vm-boot-fields';

type FieldSection = Exclude<keyof VmSettings, 'cpu' | 'memory'> | 'compute';
export type SettingsSection = FieldSection | 'general';

export const settingsMenu: readonly {
  label: string;
  sections: readonly { id: SettingsSection; label: string; description: string; icon: LucideIcon }[];
}[] = [
    {
      label: 'Machine',
      sections: [
        { id: 'general', label: 'General', description: 'Manage the VM name, view guest details, and read kernel logs.', icon: Settings2 },
        { id: 'compute', label: 'Compute', description: 'Virtual processors, guest RAM, and kernel execution', icon: Cpu },
        { id: 'boot', label: 'Boot', description: 'Choose the kernel, Linux image, and startup mode for this VM.', icon: MonitorCog },
        { id: 'storage', label: 'Storage', description: 'Manage the data disk and its backups', icon: HardDrive },
        { id: 'network', label: 'Network', description: 'Guest connectivity, tailnet routing, and local servers', icon: Network },
        { id: 'packages', label: 'Software', description: 'Install KDE Plasma or Kali tools inside Debian after the guest starts', icon: Package },
      ],
    },
    {
      label: 'Virtual hardware',
      sections: [
        { id: 'display', label: 'Display', description: 'Framebuffer, guest graphics, and video decoding', icon: Monitor },
        { id: 'sound', label: 'Sound & capture', description: 'Guest audio, microphone, and camera', icon: Volume2 },
        { id: 'serial', label: 'Serial ports', description: 'Map browser-approved serial devices to the guest', icon: Cable },
        { id: 'bluetooth', label: 'Bluetooth', description: 'Give the guest a Bluetooth Low Energy adapter', icon: Bluetooth },
        { id: 'usb', label: 'USB devices', description: 'Share supported USB devices with the guest', icon: Usb },
      ],
    },
    {
      label: 'Lifecycle',
      sections: [
        { id: 'session', label: 'Session', description: 'Background behavior and saved sessions', icon: Moon },
      ],
    },
  ];

interface SettingsFieldsProps {
  section: FieldSection;
  settings: VmSettings;
  onChange(settings: VmSettings): void;
  host?: HostResources;
  exitNodes?: TailscaleStatus['exitNodes'];
}

const serialValues = [[0, 'Off'], [1, '1 port'], [2, '2 ports'], [3, '3 ports'], [4, '4 ports']] as const;
const usbValues = [[0, 'Off'], ...Array.from({ length: 8 }, (_, slot) => [slot + 1, (slot + 1) + (slot ? ' ports' : ' port')] as const)] as const;

export function VmSettingsFields({ section, settings, onChange, host, exitNodes }: SettingsFieldsProps) {
  const memory64 = useKernelMemory64(settings.boot.kernel);
  function update<Key extends keyof VmSettings>(key: Key, changes: Partial<VmSettings[Key]>) {
    onChange({ ...settings, [key]: { ...settings[key], ...changes } });
  }

  function text(label: string, value: string, onInput: (value: string) => void, options: {
    hint?: string; placeholder?: string; secret?: boolean; maxLength?: number; code?: boolean;
  } = {}) {
    return (
      <SettingRow label={label} hint={options.hint}>
        <Input className={options.code ? 'font-mono' : undefined}
          type={options.secret ? 'password' : 'text'} value={value} placeholder={options.placeholder}
          maxLength={options.maxLength} autoComplete="off" spellCheck={false}
          onChange={(event) => onInput(event.target.value)} />
      </SettingRow>
    );
  }

  const { cpu, memory, boot, storage, network, display, sound, serial, bluetooth, usb, session } = settings;

  switch (section) {
    case 'compute': {
      const limits = guestResourceLimits(host, memory64);
      const cpuChoices = rangedValues(Array.from({ length: limits.cpus }, (_, index) => index + 1), 1, limits.cpus, cpu.cores)
        .map((cores) => [cores, formatCpu(cores)] as const);
      const ramChoices = rangedValues(ramStepsMiB, minimumGuestMemoryMiB, limits.memoryMiB, memory.mib)
        .map((mib) => [mib, formatRam(mib)] as const);
      const cpuHint = host ? `${host.cpus} logical ${host.cpus === 1 ? 'processor' : 'processors'} on this computer.` : 'Detecting this computer’s processors…';
      const memory64Kernel = memory64 === true;
      const overKernel = !memory64Kernel && Number.isFinite(memory.mib) && memory.mib > kernelMemoryLimitMiB;
      const memoryHint = !host
        ? 'Detecting this computer’s memory…'
        : `${formatRam(host.memoryMiB)} of physical RAM. ${memory64Kernel
            ? `This machine runs the wasm64 kernel: guest RAM can go up to ${formatRam(limits.memoryMiB)}.`
            : `This kernel keeps guest RAM below ${formatRam(kernelMemoryLimitMiB)}.${overKernel ? ' Lower Guest RAM before starting.' : ''}`}`;
      return (
        <div className="grid gap-4">
          <SettingsGroup title="Resources">
            <QuantityField label="Virtual CPUs" hint={cpuHint} value={cpu.cores} disabled={!host} choices={cpuChoices}
              presets={[1, 2, 4, 8, limits.cpus]} onChange={(cores) => update('cpu', { cores })} />
            <QuantityField label="Guest RAM" hint={memoryHint} value={memory.mib} disabled={!host} choices={ramChoices}
              presets={[256, 512, 1024, 2048, 4096, ...(memory64Kernel ? [8192, limits.memoryMiB] : [])]}
              onChange={(mib) => update('memory', { mib })} />
            <Toggle label="Allow smaller allocation" hint="Try lower RAM values when the requested amount cannot be reserved." checked={memory.allowFallback} onChange={(allowFallback) => update('memory', { allowFallback })} />
          </SettingsGroup>
          <SettingsGroup title="Kernel execution">
            <Toggle label="JIT compiler" hint="Compile frequently used ARM instructions to WebAssembly." checked={cpu.jit} onChange={(jit) => update('cpu', { jit })} />
            <Toggle label="Verbose boot" hint="Include all kernel messages in the console." checked={cpu.verbose} onChange={(verbose) => update('cpu', { verbose })} />
            {text('Kernel command line', cpu.cmdline, (cmdline) => update('cpu', { cmdline }), { placeholder: 'console=hvc0 rdinit=/init', hint: 'Leave blank to use the default kernel arguments.', maxLength: 2048, code: true })}
          </SettingsGroup>
        </div>
      );
    }
    case 'boot':
      return <VmBootFields boot={boot} onChange={(next) => update('boot', next)} />;
    case 'packages': {
      const packages = guestPackages(settings);
      const debian = boot.image === 'debian' && boot.mode !== 'recovery';
      function setPackage(key: 'plasma' | 'kaliTools', checked: boolean) {
        onChange({ ...settings, packages: { ...packages, [key]: checked ? 'install' : 'off' } });
      }
      return (
        <SettingsGroup title="Debian packages">
          <p className="px-4 py-3.5 text-xs leading-relaxed text-muted-foreground sm:px-5">
            {debian
              ? 'Install after this Debian machine starts. Networking and a data disk are required. KDE Plasma is the desktop. Kali tools come from Debian packages, not a Kali image. This can take a long time.'
              : 'KDE Plasma and Kali tools can be installed on Debian. Choose that image in Boot.'}
          </p>
          <Toggle label="Install KDE Plasma" hint={packages.plasma === 'installed' ? 'Installed in this machine.' : 'Installs after the guest starts. 2 GiB of RAM is more comfortable. Open Display and run startplasma-x11 if the desktop does not appear.'}
            checked={packages.plasma !== 'off'} disabled={packages.plasma === 'installed'} onChange={(checked) => setPackage('plasma', checked)} />
          <Toggle label="Install Kali tools" hint={packages.kaliTools === 'installed' ? 'Installed from Debian packages.' : 'Installs after the guest starts. This does not turn the machine into a Kali image.'}
            checked={packages.kaliTools !== 'off'} disabled={packages.kaliTools === 'installed'} onChange={(checked) => setPackage('kaliTools', checked)} />
        </SettingsGroup>
      );
    }
    case 'storage':
      return (
        <SettingsGroup title="Persistent data disk">
          <Toggle label="Attach data disk" hint="Keep installed packages and files across boots. The guest can access the disk at /data." checked={storage.enabled} onChange={(enabled) => update('storage', { enabled })} />
          <QuantityField label="Disk capacity" hint={isDesktop() ? 'Grows on reboot. Storage is allocated as the disk is written.' : 'Grows on reboot. Chrome allocates storage as the disk is written.'}
            value={storage.gib} disabled={!storage.enabled}
            choices={rangedValues(diskStepsGiB, minimumDiskGiB, 1024, storage.gib).map((gib) => [gib, formatDisk(gib)] as const)}
            presets={[4, 8, 16, 32, 64, 128, 256]} onChange={(gib) => update('storage', { gib })} />
        </SettingsGroup>
      );
    case 'network':
      return (
        <div className="grid gap-4">
          <SettingsGroup title="Internet access">
            <SettingRow label="Connection" hint="Choose how the guest reaches the network.">
              <NativeSelect value={network.mode} onChange={(event) => update('network', { mode: event.target.value as VmSettings['network']['mode'] })}>
                {Object.entries(networkModeLabels).map(([mode, label]) => <NativeSelectOption key={mode} value={mode}>{label}</NativeSelectOption>)}
              </NativeSelect>
            </SettingRow>
            {network.mode === 'freewisp' && (
              <SettingRow variant="action" label="Public Wisp relay" hint={`Guest internet traffic goes through ${freeWispServer}`}>
                <Button asChild size="sm" variant="outline">
                  <a href="https://freewisp.org/" target="_blank" rel="noreferrer">Visit FreeWisp<ArrowUpRight aria-hidden="true" /></a>
                </Button>
              </SettingRow>
            )}
            {network.mode === 'wisp' && (
              <>
                {text('Wisp servers', network.wispServers, (wispServers) => update('network', { wispServers }), { placeholder: 'wss://wisp.example.com/', hint: 'Separate server URLs with commas.', code: true })}
                <Toggle label="Join Tailscale as well" hint="Use your tailnet alongside the Wisp connection." checked={network.tailscaleWithWisp} onChange={(tailscaleWithWisp) => update('network', { tailscaleWithWisp })} />
              </>
            )}
          </SettingsGroup>
          {tailnetEnabled(network) && (
            <SettingsGroup title="Tailscale">
              <SettingRow label="Exit node" hint="Use a MagicDNS or Tailscale IPv4 address. Leave blank for tailnet access.">
                <Input
                  className="font-mono" list="available-exit-nodes" value={network.exitNode} placeholder="my-device or 100.64.0.10"
                  onChange={(event) => update('network', { exitNode: event.target.value })}
                  autoComplete="off" spellCheck={false} maxLength={253}
                />
              </SettingRow>
              <datalist id="available-exit-nodes">
                {exitNodes?.map((node) => <option key={node.id} value={node.name} />)}
              </datalist>
              {text('Guest device name', network.hostname, (hostname) => update('network', { hostname }), { hint: 'The name shown in your tailnet.', maxLength: 63 })}
              <Toggle label="Accept subnet routes" checked={network.acceptRoutes} onChange={(acceptRoutes) => update('network', { acceptRoutes })} />
              {text('Login server', network.controlUrl, (controlUrl) => update('network', { controlUrl }), { placeholder: 'https://controlplane.tailscale.com', hint: 'Set an HTTPS Headscale server to use a different coordinator.', code: true })}
              {text('Server public key', network.controlKey, (controlKey) => update('network', { controlKey }), { placeholder: 'mkey:…', hint: 'Optional Noise public key for your login server.', code: true, maxLength: 69 })}
              {text('Authentication key', network.authKey, (authKey) => update('network', { authKey }), { placeholder: 'Optional', hint: 'Used to register the guest and cleared from storage after registration.', secret: true })}
              <p className="px-4 py-3 text-xs leading-relaxed text-muted-foreground sm:px-5">
                Sign in from the VM manager after the guest starts. Approve the exit route and guest device in your tailnet if required.{' '}
                <Button asChild variant="link" size="xs" className="h-auto p-0">
                  <a href="https://tailscale.com/docs/features/exit-nodes/configure" target="_blank" rel="noreferrer">Exit node setup</a>
                </Button>
              </p>
            </SettingsGroup>
          )}
        </div>
      );
    case 'display':
      return (
        <div className="grid gap-4">
          <SettingsGroup title="Virtual screen">
            <Toggle label="Framebuffer and input" hint="Expose /dev/fb0 and a virtual keyboard and pointer." checked={display.enabled || display.gpu} disabled={display.gpu} onChange={(enabled) => update('display', { enabled })} />
            <SettingRow label="Requested resolution" hint="The guest can negotiate a smaller mode.">
              <NativeSelect value={display.resolution} onChange={(event) => update('display', { resolution: event.target.value })}>
                {displayResolutions.map((size) => <NativeSelectOption key={size} value={size}>{size.replace('x', ' × ')}</NativeSelectOption>)}
              </NativeSelect>
            </SettingRow>
            <Toggle label="Virtio GPU" hint="Expose DRM and KMS devices for the guest desktop." checked={display.gpu} onChange={(gpu) => update('display', { gpu })} />
          </SettingsGroup>
          <SettingsGroup title="Graphics acceleration">
            <Toggle label="Guest OpenGL" hint="Render Mesa workloads through the browser’s WebGL2 device." checked={display.gl} onChange={(gl) => update('display', { gl })} />
            <Toggle label="Guest Vulkan" hint="Translate guest Vulkan commands through WebGPU." checked={display.vk} onChange={(vk) => update('display', { vk })} />
            <Toggle label="VA-API video decoding" hint="Expose the guest decoder through browser WebCodecs." checked={display.va} onChange={(va) => update('display', { va })} />
          </SettingsGroup>
        </div>
      );
    case 'sound':
      return (
        <SettingsGroup title="Media devices">
          <Toggle label="Sound playback" hint={isDesktop() ? 'Play the guest’s ALSA and OSS audio through this app.' : 'Play the guest’s ALSA and OSS audio through Chrome.'} checked={sound.playback} onChange={(playback) => update('sound', { playback })} />
          <Toggle label="Mute playback" checked={sound.muted} onChange={(muted) => update('sound', { muted })} />
          <Toggle label="Microphone" hint="Expose ALSA capture after you grant microphone access." checked={sound.microphone} onChange={(microphone) => update('sound', { microphone })} />
          <Toggle label="Camera" hint="Expose the browser camera at /dev/video0." checked={sound.camera} onChange={(camera) => update('sound', { camera })} />
        </SettingsGroup>
      );
    case 'serial':
      return (
        <SettingsGroup title="Virtual serial controller">
          <CountSelect label="Serial port count" hint="The guest enumerates the ports as /dev/ttyACM devices." value={serial.ports} choices={serialValues} onChange={(ports) => update('serial', { ports })} />
          <Toggle label="Reconnect approved ports" hint="Attach available browser-approved serial devices at boot." checked={serial.reconnect} disabled={!serial.ports} onChange={(reconnect) => update('serial', { reconnect })} />
        </SettingsGroup>
      );
    case 'bluetooth':
      return (
        <SettingsGroup title="Bluetooth adapter">
          <Toggle label="Bluetooth Low Energy" hint="Expose a virtual HCI adapter for approved GATT devices." checked={bluetooth.enabled} onChange={(enabled) => update('bluetooth', { enabled })} />
          {text('Extra GATT services', bluetooth.services, (services) => update('bluetooth', { services }), { hint: 'Enter service UUIDs separated by commas.', placeholder: '180d, ffe0', code: true })}
        </SettingsGroup>
      );
    case 'usb':
      return (
        <SettingsGroup title="Virtual USB controller">
          <CountSelect label="USB port count" hint="Reserve ports on the guest’s virtual root hub." value={usb.ports} choices={usbValues} onChange={(ports) => update('usb', { ports })} />
          <Toggle label="Reconnect approved USB devices" hint="Attach available browser-approved USB devices at boot." checked={usb.reconnect} disabled={!usb.ports} onChange={(reconnect) => update('usb', { reconnect })} />
        </SettingsGroup>
      );
    case 'session':
      return (
        <SettingsGroup title="When VM views close">
          <CountSelect label="Suspend in the background" hint="Save a snapshot after the last active view of the VM closes."
            value={session.idleSeconds} choices={[[-1, 'Keep running'], [0, 'Immediately'], [30, 'After 30 seconds'], [300, 'After 5 minutes']]}
            onChange={(idleSeconds) => update('session', { idleSeconds })} />
        </SettingsGroup>
      );
  }
}
