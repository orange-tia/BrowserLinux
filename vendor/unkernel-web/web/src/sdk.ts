// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Pooya Parsa <pooya@pi0.io>
// BrowserLinux bridge patch. Upstream, this module re-exported the SDK from
// source (js/) and made createKernel() boot the page's own kernel bundle.
// The vendored page runs on the BrowserLinux VM host instead: this module
// keeps the page's whole import surface, but the kernel-facing exports are
// a bridge over the host (entrypoints/session/host-bridge.ts). Pure helpers
// come from the published SDK package. See vendor/unkernel-web/README.md.
import {
  BootError, BTN_LEFT, BTN_MIDDLE, BTN_RIGHT, ConsoleRouter, CowDisk, KernelInstance,
  MemoryFs, NetStack, PtyError, SOUND_FORMAT_U8, SnapshotCommitError, VirtualLeController, WorkerKernel, autoMemoryMiB,
  bundledBoot, canonicalUuid, checkSupport, decodeSnapshot, deviceAddress, domButtonToLinux,
  domCodeToLinux, encodeSnapshot, fetchOver, fetchRoutes, formatAddress, gzipBlob, parseAddress,
  randomControllerAddress, snapshotDiskMismatch, wispBackend,
} from "unkernel/web";
import { DATA_DISK_NAME, openDistroDisk } from "./browserlinux-stubs.ts";
import { DEFAULT_MEMORY_FALLBACK_MIB } from "../../js/web/memory.ts";
import { hostBridge } from "../../../../entrypoints/session/host-bridge.ts";
import { DataDiskSpaceError, dataDiskInfo, fenceDataDisk, importDataDisk, openDataDisk, resetDataDisk } from "./browserlinux-stubs.ts";
import { kernelSmpUrl, kernelUrl, glUrl, vkShaderUrl } from "virtual:unkernel-kernel";

export {
  BTN_LEFT, BTN_MIDDLE, BTN_RIGHT, BootError, ConsoleRouter, CowDisk, KernelInstance,
  MemoryFs, NetStack, PtyError, SnapshotCommitError, WorkerKernel, autoMemoryMiB, bundledBoot,
  checkSupport, decodeSnapshot, deviceAddress, domButtonToLinux, domCodeToLinux, encodeSnapshot,
  fetchOver, fetchRoutes, formatAddress, gzipBlob, parseAddress, randomControllerAddress,
  snapshotDiskMismatch, SOUND_FORMAT_U8, VirtualLeController, canonicalUuid, wispBackend,
};
export type {
  ByteDuplex, DataDiskBackend, DiskSnapshotState, DisplayMode, ExecOptions, ExecResult, GuestConnection,
  HostCommandContext, InputState, InstanceStats, JitStats, KernelHandle, KernelSnapshot, NetBackend,
  NetSpec, Pty, SerialPortState, ShmFile, TailscaleClient, TailscaleControlState, TailscaleEvent,
  TailscaleExitNodeStatus, TailscaleSpec, TailscaleState, TailscaleStatus, UsbPortState, VsockConnection,
  VsockListener, WebSerialPort, WebUsbDevice,
} from "unkernel/web";
export { DEFAULT_MEMORY_FALLBACK_MIB };
export { DATA_DISK_NAME, DataDiskSpaceError, dataDiskInfo, fenceDataDisk, importDataDisk, openDataDisk, openDistroDisk, resetDataDisk };
export type { DataDiskInfo } from "./browserlinux-stubs.ts";

/** The kernel files the page would download; the VM host has them already. */
export { kernelSmpUrl, kernelUrl, glUrl, vkShaderUrl };

/** The kernel's SMP limit (NR_CPUS in the kernel config; js/core's constant). */
export const MAX_CPUS = 16;

// The VM host owns the devices these built: the page runs none of them.
export const opfsAvailable = (): boolean => false;
export const opfsBlocker = (): string => "Disks are managed by the BrowserLinux VM host.";
export const webCpuBlocker = (): string | null => null;
export const createAudioOut = (): never => { throw new Error("Sound belongs to the BrowserLinux VM host."); };
export const createAudioIn = (): never => { throw new Error("The microphone belongs to the BrowserLinux VM host."); };
export const createCamera = (): never => { throw new Error("The camera belongs to the BrowserLinux VM host."); };
export const webSerial = (): undefined => undefined;
export const webSerialBackend = (): undefined => undefined;
export const webSerialBlocker = (): string => "Serial devices are attached on the machine's page.";
export const serialPortLabel = (port?: { name?: string }): string => port?.name ?? "Serial device";
export const WebSerialBackend = class {};
export const webBluetooth = (): undefined => undefined;
export const webBluetoothAvailable = (): boolean => false;
export const webBluetoothBlocker = (): string => "Bluetooth adapters are attached on the machine's page.";
export const WEB_BLUETOOTH_BLOCKLIST: string[] = [];
export const WebBluetoothCentral = class {};
export const webUsb = (): undefined => undefined;
export const webUsbBackend = (): undefined => undefined;
export const webUsbBlocker = (): string => "USB devices are attached on the machine's page.";
export const WebUsbBackend = class {};
// Guest .wasm programs run on the page's own engine upstream; BrowserLinux
// does not serve them, and the boot only asks for a handle to close.
export const serveWasiPrograms = (vsock: unknown): { close(): void } | undefined => {
  if (!vsock) return undefined;
  console.warn("[bridge] guest WASI programs are not served; .wasm programs will not run");
  return { close: () => {} };
};
export const loadTailscale = async (): Promise<null> => null;

/** Suspend on the VM host: it saves the session; Resume reloads this page onto it. */
export async function browserlinuxSuspend(): Promise<{ bytes: number; ms: number }> {
  const bridge = await hostBridge();
  await bridge.suspendViaHost();
  return { bytes: 0, ms: 0 };
}

/** The page's Reboot: sync the guest's disks, then reboot the machine on the host. */
export async function browserlinuxBeforeReboot(): Promise<void> {
  const bridge = await hostBridge();
  try { await bridge.request({ type: "disk-sync" }); } catch { /* the guest may be gone already */ }
  await bridge.rebootViaHost();
}

/** An empty module stands in for the kernel bundle the VM host has compiled already. */
const dummyModule = new WebAssembly.Module(new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]));

export async function loadKernelModule(url: string, opts: { what?: string; onProgress?: (d: { url: string; loaded: number; total: number; done: boolean }) => void } = {}) {
  opts.onProgress?.({ url, loaded: 0, total: 0, done: false });
  opts.onProgress?.({ url, loaded: 0, total: 0, done: true });
  return dummyModule;
}

/**
 * The kernel handle the page's UI drives, over the VM host. The shape is the
 * worker kernel's: everything the page reads elsewhere is undefined, so the
 * UI's own availability gates (Wayland, guest GL and Vulkan, the device
 * panels) switch off by themselves.
 */
export async function createKernel(opts: Record<string, any> = {}): Promise<WorkerKernel> {
  const cpus = Number(opts.cpus) > 0 ? Number(opts.cpus) : 1;
  const bridge = await hostBridge(cpus);
  bridge.watchExit();
  bridge.startStatsPolling();
  if (opts.display) bridge.startFramePolling();

  const outputs = new Set<(bytes: Uint8Array) => void>();
  const onOutput = opts.onOutput as ((bytes: Uint8Array) => void) | undefined;
  if (onOutput) outputs.add(onOutput);
  bridge.onConsole((bytes) => { for (const sink of outputs) sink(bytes); });

  const progress = opts.onProgress as ((stage: { stage: string; mib?: number; requestedMiB?: number; failures?: string[]; memory64?: boolean }) => void) | undefined;
  const requested = Number(opts.memoryMiB) > 0 ? Number(opts.memoryMiB) : 0;
  progress?.({ stage: "memory", mib: requested, requestedMiB: requested, failures: [], memory64: false });
  progress?.({ stage: "instantiate" });
  progress?.({ stage: "start" });

  let mode: { width: number; height: number } | undefined;
  bridge.onDisplayMode((next) => {
    mode = next;
    (opts.onDisplay as ((mode: { width: number; height: number }) => void) | undefined)?.(next);
  });

  const handle: Record<string, any> = {
    transport: "messages",
    // kwshm and the vsock listener, once the VM host shares the kernel's
    // memory with this window's process and relays the relay's connections.
    ...(opts.shm && opts.vsock ? { shm: bridge.shmHost(), vsock: bridge.vsockHost() } : {}),
    exited: bridge.exited,
    stats: () => bridge.cachedStats(),
    sync: async () => {
      try { await bridge.request({ type: "disk-sync" }); return true; } catch { return false; }
    },
    exportDisk: async (index: number) => {
      if (index !== 0) throw new Error("The VM host exports one data disk.");
      return await bridge.request({ type: "disk-export" }) as Blob;
    },
    onOutput: (sink: (bytes: Uint8Array) => void) => {
      outputs.add(sink);
      return () => outputs.delete(sink);
    },
    write: (data: string | Uint8Array) => bridge.writeConsole(data),
    resize: (cols: number, rows: number) => bridge.resizeConsole(cols, rows),
    exec: async (file: string, args: readonly string[] = [], o: Record<string, any> = {}) => {
      const result = await bridge.request({
        type: "guest-exec", file, ...(args.length ? { args } : {}), ...(o.cwd ? { cwd: o.cwd } : {}),
        ...(o.user ? { user: o.user } : {}), ...(o.env ? { env: o.env } : {}), ...(o.input ? { input: String(o.input) } : {}),
        ...(Number.isFinite(o.maxBuffer) ? { maxBuffer: Number(o.maxBuffer) } : {}),
      }) as { stdout: string; stderr: string; exitCode: number | null; signal: number | null };
      return { stdout: result.stdout, stderr: result.stderr, exitCode: result.exitCode, signal: result.signal };
    },
    spawn: async (file?: string, args?: readonly string[], o: Record<string, any> = {}) => bridge.openPty({
      file, args, cols: o.cols, rows: o.rows, detachable: o.detachable, user: o.user, cwd: o.cwd,
    }),
    attach: async (sessionId: string, o: Record<string, any> = {}) => bridge.openPty({ sessionId, cols: o?.cols, rows: o?.rows }),
    addCommand: (name: string, run: (url: string) => void) => { void name; void run; return Promise.resolve(); },
    fetch: async (input: string | URL | Request): Promise<Response> => {
      const url = new URL(input instanceof Request ? input.url : String(input), "http://localhost/");
      const port = Number(url.port) || (url.protocol === "https:" ? 443 : 80);
      const result = await bridge.request({ type: "preview-fetch", path: url.pathname + url.search, port }) as
        { status: number; contentType: string; body: Blob; location?: string };
      const headers = new Headers({ "content-type": result.contentType });
      if (result.location) headers.set("location", result.location);
      return new Response(result.body, { status: result.status, headers });
    },
    frame: (out?: Uint8ClampedArray) => {
      const frame = bridge.latestFrame();
      if (!frame) return null;
      if (out) out.set(frame.data);
      return { data: out ?? frame.data, width: frame.width, height: frame.height };
    },
    get frameSeq() { return bridge.frameSequence(); },
    requestFrame: () => bridge.requestFrame(),
    updateDisplaySize: () => {},
    evdev: {
      keyboardOpen: true, mouseOpen: true, tabletOpen: false,
      key: (code: number, down: boolean) => bridge.displayInput({ action: "key", code, down }),
      move: (dx: number, dy: number) => bridge.displayInput({ action: "move", x: 0, y: 0, dx, dy }),
      moveTo: (x: number, y: number) => bridge.displayInput({ action: "move", x, y, dx: 0, dy: 0 }),
      button: (code: number, down: boolean) => bridge.displayInput({ action: "button", code, down }),
      tabletButton: (code: number, down: boolean) => bridge.displayInput({ action: "button", code, down }),
      tabletWheel: (clicks: number) => bridge.displayInput({ action: "wheel", clicks }),
      wheel: (clicks: number) => bridge.displayInput({ action: "wheel", clicks }),
      releaseAll: () => bridge.displayInput({ action: "release" }),
    },
    get display() {
      return mode ? { width: mode.width, height: mode.height } : undefined;
    },
    snapshot: async () => { throw new Error("Suspend this machine from BrowserLinux, so the VM host saves the session."); },
  };
  return handle as unknown as WorkerKernel;
}
