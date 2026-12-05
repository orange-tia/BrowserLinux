import type { DisplayFrame, GattDeviceInfo, TailscaleStatus, UsbDeviceKey } from 'unkernel/web';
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
  'preview-fetch': { args: { path: string }; result: { status: number; contentType: string; body: Blob; location?: string } };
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

export type ViewEvent =
  | { type: 'vm-state'; state: VmState }
  | { type: 'machine-state'; vmId: string; state: VmState }
  | { type: 'error'; message: string }
  | { type: 'terminal-data'; data: string }
  | { type: 'vm-result'; id: number; result?: VmCommandResult; error?: string };

export function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
