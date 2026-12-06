import type { DisplayFrame, GattDeviceInfo, InstanceStats, TailscaleStatus, UsbDeviceKey } from 'unkernel/web';
import type { BootSettings } from './boot-library';
import type { NetworkSettings } from './vm-settings';

export const vmPortPrefix = 'browserlinux-view:';

export interface VmState {
  phase: 'idle' | 'starting' | 'running' | 'suspending' | 'suspended' | 'stopping' | 'stopped' | 'failed';
  network?: Pick<NetworkSettings, 'mode' | 'tailscaleWithWisp' | 'exitNode' | 'hostname' | 'controlUrl'>;
  hardware?: { cpus: number; memoryMiB: number; boot: BootSettings; transport: string; display: boolean; audio: boolean };
  tailscale?: Pick<TailscaleStatus, 'state' | 'authURL' | 'error' | 'exitNode' | 'exitNodes'>;
  settingsChanged?: boolean;
  identityNotice?: string;
  diskNotice?: string;
  taskNotice?: string;
  error?: string;
}

export const vmPhaseLabels: Record<VmState['phase'], string> = {
  idle: 'Checking state…', starting: 'Starting…', running: 'Running', stopping: 'Powering off…',
  suspending: 'Saving session…', suspended: 'Suspended', stopped: 'Powered off', failed: 'Could not start',
};

export interface DiskStatus {
  exists: boolean;
  size?: number;
  bytes?: number;
  quota?: number;
  usage?: number;
  persistent: boolean;
}

interface DeviceSlot {
  slot: number;
  label: string;
  attached: boolean;
  state: string;
  error?: string;
}

export type SerialKey = { usbVendorId?: number; usbProductId?: number; bluetoothServiceClassId?: number | string };

export interface PeripheralStatus {
  serial: DeviceSlot[];
  usb: DeviceSlot[];
  bluetooth: { enabled: boolean; devices: { id: string; name: string; connected: boolean }[] };
}

export const vmControlActions = ['start', 'stop', 'suspend', 'reboot'] as const;
export type VmControlAction = (typeof vmControlActions)[number];

interface VmCommands {
  'vm-control': { args: { vmId: string; action: VmControlAction }; result: void };
  'vm-delete': { args: object; result: void };
  'diagnostics': { args: object; result: { log: string; cmdline?: string } };
  'vm-stats': { args: object; result: InstanceStats };
  'guest-exec': {
    args: { file: string; args?: readonly string[]; cwd?: string; user?: string; env?: Record<string, string>; input?: string | Uint8Array; maxBuffer?: number; encoding?: 'utf8' | 'buffer' };
    result: { stdout: string; stderr: string; exitCode: number | null; signal: number | null };
  };
  'pty-open': {
    args: { file?: string; args?: readonly string[]; cols?: number; rows?: number; detachable?: boolean; user?: string; cwd?: string };
    result: { id: number; pid: number; pts: number; cols: number; rows: number; sessionId?: string };
  };
  'pty-attach': { args: { sessionId: string; cols?: number; rows?: number }; result: { id: number; pid: number; pts: number; cols: number; rows: number; sessionId?: string } };
  'pty-input': { args: { id: number; data: string | Uint8Array }; result: void };
  'pty-resize': { args: { id: number; cols: number; rows: number; xpixel?: number; ypixel?: number }; result: void };
  'pty-close': { args: { id: number }; result: void };
  // kwshm and vsock for the desktop window: the calls run on the VM host's
  // kernel; the desktop page holds the kernel's shared memory and speaks
  // for the relay's connections.
  'shm-open': { args: { id: number }; result: { size: number; inPlace: boolean; runs: { start: number; length: number }[] } };
  'shm-read': { args: { id: number; offset: number; length: number }; result: ArrayBuffer };
  'vsock-listen': { args: { port: number }; result: void };
  'vsock-write': { args: { id: number; data: Uint8Array }; result: void };
  'vsock-close': { args: { id: number }; result: void };
  'vsock-reset': { args: { id: number }; result: void };
  'sub-open': { args: { file?: string; args?: readonly string[]; cwd?: string; user?: string; env?: Record<string, string> }; result: { id: number; pid: number } };
  'sub-write': { args: { id: number; data: string | Uint8Array }; result: void };
  'sub-close': { args: { id: number }; result: void };
  'sub-kill': { args: { id: number; signal?: string }; result: void };
  'disk-status': { args: object; result: DiskStatus };
  'disk-export': { args: object; result: Blob };
  'disk-import': { args: { file: Blob }; result: number };
  'disk-reset': { args: object; result: void };
  'vm-discard-session': { args: object; result: void };
  'disk-sync': { args: object; result: void };
  'device-status': { args: object; result: PeripheralStatus };
  'serial-attach': { args: { key: SerialKey; slot?: number }; result: number };
  'usb-attach': { args: { key: UsbDeviceKey; slot?: number }; result: number };
  'device-detach': { args: { device: 'serial' | 'usb'; slot: number }; result: void };
  'bluetooth-refresh': { args: object; result: void };
  'bluetooth-bridge': { args: { channel: string; devices: GattDeviceInfo[] }; result: void };
  'bluetooth-forget': { args: { id: string }; result: void };
  'audio-resume': { args: object; result: void };
  'guest-install': { args: { set: 'plasma' | 'kali-tools' }; result: void };
  'tailscale-logout': { args: object; result: void };
  'display-frame': { args: { since?: string }; result: { sequence?: string; frame?: DisplayFrame | null } };
  'preview-fetch': { args: { path: string; port?: number; method?: string; headers?: [string, string][]; body?: ArrayBuffer }; result: { status: number; contentType: string; body: Blob; location?: string } };
}

export type VmCommand = {
  [Type in keyof VmCommands]: { type: Type } & VmCommands[Type]['args'];
}[keyof VmCommands];

export type VmCommandResult<Command extends VmCommand = VmCommand> = VmCommands[Command['type']]['result'];

export type DisplayInput =
  | { action: 'key' | 'button'; code: number; down: boolean }
  | { action: 'move'; x: number; y: number; dx: number; dy: number }
  | { action: 'wheel'; clicks: number }
  | { action: 'release' };

export type ViewInput =
  | { type: 'open-console' }
  | { type: 'terminal-input'; data: string }
  | { type: 'terminal-resize'; cols: number; rows: number }
  | { type: 'display-input'; input: DisplayInput };

export type ViewRequest = ViewInput | { type: 'vm-request'; id: number; command: VmCommand };

export type PtyEndKind =
  | { type: 'exit'; code: number }
  | { type: 'signal'; signal: number }
  | { type: 'closed' }
  | { type: 'lost' };

export type ViewEvent =
  | { type: 'vm-state'; state: VmState }
  | { type: 'machine-state'; vmId: string; state: VmState }
  | { type: 'error'; message: string }
  | { type: 'terminal-data'; data: string }
  | { type: 'pty-data'; id: number; data: Uint8Array }
  | { type: 'pty-ended'; id: number; end: PtyEndKind }
  | { type: 'vsock-open'; id: number; localPort: number; remotePort: number }
  | { type: 'vsock-data'; id: number; data: Uint8Array }
  | { type: 'vsock-eof'; id: number }
  | { type: 'vsock-gone'; id: number }
  | { type: 'sub-stdout'; id: number; data: Uint8Array }
  | { type: 'sub-stderr'; id: number; data: Uint8Array }
  | { type: 'sub-ended'; id: number; end: PtyEndKind }
  | { type: 'vm-result'; id: number; result?: VmCommandResult; error?: string };

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
