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
import { createKernelOn, type CreateKernelOptions, type KernelHandle, type KernelInstance, type WorkerOption } from "../../js/core/instance.ts";
import type { WorkerKernel } from "../../js/core/worker-host.ts";
import { webPlatform } from "../../js/web/platform.ts";
import { findBootFiles, type BootSettings } from "../../../../lib/boot-library";
import { activeDiskName } from "../../../../entrypoints/vm-host/data-disk";
import { BaseDisk } from "../../js/core/block.ts";
import { DistroDisk } from "../../js/core/distro.ts";
import { openDataDisk as jsOpenDataDisk, openDistroDisk as jsOpenDistroDisk } from "../../js/web/disk.ts";
import { loadKernelModule as jsLoadKernelModule, type LoadOptions, type KernelSource } from "../../js/core/load.ts";
import { smpKernelFromBundle } from "../../js/core/kpatch.ts";
import { serveWasiPrograms as jsServeWasiPrograms } from "../../js/web/wasi.ts";
import { createAudioOut as jsCreateAudioOut, type AudioOut } from "../../js/web/audio.ts";
import { createAudioIn as jsCreateAudioIn, type AudioIn } from "../../js/web/audio-in.ts";
import { createCamera as jsCreateCamera, type Camera } from "../../js/web/camera.ts";
import { webSerial as jsWebSerial, webSerialBackend as jsWebSerialBackend, WebSerialBackend as JsWebSerialBackend } from "../../js/web/serial.ts";
import { webBluetooth as jsWebBluetooth, webBluetoothBackend as jsWebBluetoothBackend, WebBluetoothCentral as JsWebBluetoothCentral, WEB_BLUETOOTH_BLOCKLIST as JsBtBlocklist, webBluetoothAvailable as jsBtAvailable } from "../../js/web/bluetooth.ts";
import { webUsb as jsWebUsb, webUsbBackend as jsWebUsbBackend, WebUsbBackend as JsWebUsbBackend } from "../../js/web/usb.ts";
import { opfsAvailable as jsOpfsAvailable } from "../../js/web/opfs.ts";
export type { CreateKernelOptions, KernelHandle, KernelInstance, WorkerOption, AudioOut, AudioIn, Camera, GuestConnect };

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
export { DATA_DISK_NAME, DataDiskSpaceError, dataDiskInfo, fenceDataDisk, importDataDisk, resetDataDisk };
export const openDataDisk = (o: Parameters<typeof jsOpenDataDisk>[0]) =>
  o.backend === "opfs" && o.name ? jsOpenDataDisk(o) : stubsOpenDataDisk(o);
const { openDataDisk: stubsOpenDataDisk } = await import("./browserlinux-stubs.ts");
export const openDistroDisk = (url: string, opts?: { log?: (msg: string) => void }) =>
  url.startsWith("browserlinux-image:") && runtime() === "desktop"
    ? browserlinuxDistroDisk(url, opts?.log)
    : stubsOpenDistroDisk(url, opts);
const { openDistroDisk: stubsOpenDistroDisk } = await import("./browserlinux-stubs.ts");
export type { DataDiskInfo } from "./browserlinux-stubs.ts";

/** The kernel files the page would download; the VM host has them already. */
export { kernelSmpUrl, kernelUrl, glUrl, vkShaderUrl };

/** The kernel's SMP limit (NR_CPUS in the kernel config; js/core's constant). */
export const MAX_CPUS = 16;

// On the desktop runtime these are the real browser-device hosts; on the
// host runtime the page gets inert stand-ins, because the VM host owns the
// devices (sound plays there, serial/USB/Bluetooth attach on the machine's
// page).
export const opfsAvailable = (): boolean => runtime() === "desktop" ? jsOpfsAvailable() : false;
export const opfsBlocker = (): string => runtime() === "desktop" ? "" : "Disks are managed by the BrowserLinux VM host.";
export const webCpuBlocker = (): string | null => null;
export const createAudioOut = (opts: Record<string, any> = {}): AudioOut =>
  runtime() === "desktop" ? jsCreateAudioOut(opts as never) : {
    state: "idle", playing: false, muted: !!opts.muted, stats: () => ({} as never), close: async () => {},
  } as unknown as AudioOut;
export const createAudioIn = (opts: Record<string, any> = {}): AudioIn =>
  runtime() === "desktop" ? jsCreateAudioIn(opts as never) : {
    state: "idle", stats: () => ({} as never), retry: () => {}, close: async () => {},
  } as unknown as AudioIn;
export const createCamera = (opts: Record<string, any> = {}): Camera =>
  runtime() === "desktop" ? jsCreateCamera(opts as never) : {
    state: {}, format: null, close: async () => {},
  } as unknown as Camera;
export const webSerial = (): ReturnType<typeof jsWebSerial> => runtime() === "desktop" ? jsWebSerial() : undefined;
export const webSerialBackend = (): ReturnType<typeof jsWebSerialBackend> => runtime() === "desktop" ? jsWebSerialBackend() : undefined;
export const webSerialBlocker = (): string => runtime() === "desktop" ? "" : "Serial devices are attached on the machine's page.";
export const serialPortLabel = (port?: { name?: string }): string => port?.name ?? "Serial device";
export const WebSerialBackend = JsWebSerialBackend;
export const webBluetooth = (): ReturnType<typeof jsWebBluetooth> => runtime() === "desktop" ? jsWebBluetooth() : undefined;
export const webBluetoothAvailable = (): boolean => runtime() === "desktop" ? jsBtAvailable() : false;
export const webBluetoothBlocker = (): string => runtime() === "desktop" ? "" : "Bluetooth adapters are attached on the machine's page.";
export const WEB_BLUETOOTH_BLOCKLIST: string[] = JsBtBlocklist;
export const WebBluetoothCentral = JsWebBluetoothCentral;
export const webUsb = (): ReturnType<typeof jsWebUsb> => runtime() === "desktop" ? jsWebUsb() : undefined;
export const webUsbBackend = (): ReturnType<typeof jsWebUsbBackend> => runtime() === "desktop" ? jsWebUsbBackend() : undefined;
export const webUsbBlocker = (): string => runtime() === "desktop" ? "" : "USB devices are attached on the machine's page.";
export const WebUsbBackend = JsWebUsbBackend;
// Guest .wasm programs run on the page's own engine: real on the desktop
// runtime, not served on the host runtime (the boot only needs a handle).
export const serveWasiPrograms = (vsock: never, opts?: { log?: (m: string) => void }): { close(): void } | undefined => {
  if (runtime() === "desktop") return jsServeWasiPrograms(vsock, opts);
  if (!vsock) return undefined;
  console.warn("[bridge] guest WASI programs are not served; .wasm programs will not run");
  return { close: () => {} };
};
export const loadTailscale = async (): Promise<null> => null;

// Where this desktop's machine runs: the VM host (bridged) or here (the
// upstream way), chosen per machine under Boot.
const runtime = (): "host" | "desktop" => (new URLSearchParams(location.search).get("runtime") === "desktop" ? "desktop" : "host");
const browserlinuxBoot = (): BootSettings => {
  const params = new URLSearchParams(location.search);
  return { kernel: params.get("kernel") ?? "", image: params.get("image") ?? "", mode: "normal" };
};

/** The machine's kernel, compiled from the boot library's bytes. */
export async function browserlinuxKernelModule(): Promise<WebAssembly.Module> {
  const { kernel } = await findBootFiles(browserlinuxBoot());
  if (!kernel) throw new Error("The machine's kernel is not downloaded.");
  return WebAssembly.compile(await kernel.arrayBuffer());
}

/** The machine's distro image, read in place from the boot library (OPFS). */
export async function browserlinuxDistroDisk(url: string, log?: (msg: string) => void): Promise<DistroDisk> {
  const { image } = await findBootFiles(browserlinuxBoot());
  if (!image) throw new Error("The machine's image is not downloaded.");
  const base = {
    size: image.file.size,
    identity: image.stamp,
    read: async (offset: number, length: number): Promise<Uint8Array> =>
      new Uint8Array(await image.file.slice(offset, offset + length).arrayBuffer()),
  };
  return DistroDisk.open(new BaseDisk(base), { name: url, log });
}

/** The machine's data disk name (OPFS), for the desktop's own data layer. */
export async function browserlinuxDiskName(): Promise<string> {
  const vmId = new URLSearchParams(location.search).get("vm") ?? "";
  return await activeDiskName(vmId);
}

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

export async function loadKernelModule(src: string | URL | Uint8Array | WebAssembly.Module, opts: { what?: string; onProgress?: (d: { url: string; loaded: number; total: number; done: boolean }) => void } = {}) {
  const href = src instanceof URL ? src.href : typeof src === "string" ? src : undefined;
  if (runtime() === "host") {
    // The VM host already compiled the machine's kernel (UP and SMP alike).
    opts.onProgress?.({ url: href ?? "", loaded: 0, total: 0, done: true });
    return dummyModule;
  }
  // The SMP kernel: derived from the base bundle's patch section.
  if (typeof src === "string" && src.startsWith("browserlinux-kernel-smp:")) {
    const { kernel } = await findBootFiles(browserlinuxBoot());
    if (!kernel) throw new Error("The machine's kernel is not downloaded.");
    const bytes = smpKernelFromBundle(new Uint8Array(await kernel.arrayBuffer()));
    if (!bytes) throw new Error("The machine's kernel carries no SMP patch.");
    opts.onProgress?.({ url: src, loaded: bytes.length, total: bytes.length, done: true });
    return WebAssembly.compile(bytes);
  }
  const module = await browserlinuxKernelModule();
  opts.onProgress?.({ url: href ?? "", loaded: 0, total: 0, done: true });
  return module;
}

/**
 * The kernel handle the page's UI drives, over the VM host. The shape is the
 * worker kernel's: everything the page reads elsewhere is undefined, so the
 * UI's own availability gates (Wayland, guest GL and Vulkan, the device
 * panels) switch off by themselves.
 */
const platform = webPlatform(kernelUrl, undefined, undefined);

export async function createKernel(opts: Record<string, any> = {}): Promise<WorkerKernel> {
  if (runtime() === "desktop") {
    // The upstream way: the machine runs here, on this page's worker.
    return await createKernelOn(platform, opts as CreateKernelOptions & WorkerOption) as unknown as WorkerKernel;
  }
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
      const buffer = o.encoding === "buffer";
      const input = o.input !== undefined
        ? { input: o.input instanceof Uint8Array ? new Uint8Array(o.input) : String(o.input) }
        : {};
      const result = await bridge.request({
        type: "guest-exec", file, ...(args.length ? { args } : {}), ...(o.cwd ? { cwd: o.cwd } : {}),
        ...(o.user ? { user: o.user } : {}), ...(o.env ? { env: o.env } : {}), ...input,
        ...(Number.isFinite(o.maxBuffer) ? { maxBuffer: Number(o.maxBuffer) } : {}),
        ...(buffer ? { encoding: "buffer" } : {}),
      }) as { stdout: string | number[]; stderr: string | number[]; exitCode: number | null; signal: number | null };
      const toOut = (v: string | number[]) => (typeof v === "string" ? v : Uint8Array.from(v));
      return buffer
        ? { stdout: toOut(result.stdout), stderr: toOut(result.stderr), exitCode: result.exitCode, signal: result.signal }
        : { stdout: String(result.stdout), stderr: String(result.stderr), exitCode: result.exitCode, signal: result.signal };
    },
    spawn: async (file?: string, args?: readonly string[], o: Record<string, any> = {}) =>
      o.pty === false ? bridge.openSubprocess({ file, args, user: o.user, cwd: o.cwd, env: o.env, signal: o.signal })
        : bridge.openPty({
          file, args, cols: o.cols, rows: o.rows, detachable: o.detachable, user: o.user, cwd: o.cwd,
        }),
    attach: async (sessionId: string, o: Record<string, any> = {}) => bridge.openPty({ sessionId, cols: o?.cols, rows: o?.rows }),
    addCommand: (name: string, run: (url: string) => void) => {
      console.warn(`[bridge] the guest's ${name} command is not available`);
      return Promise.resolve();
    },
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
      key: (code: number, down: boolean) => { bridge.displayInput({ action: "key", code, down }); return true; },
      move: (dx: number, dy: number) => { bridge.displayInput({ action: "move", x: 0, y: 0, dx, dy }); return true; },
      moveTo: (x: number, y: number) => { bridge.displayInput({ action: "move", x, y, dx: 0, dy: 0 }); return true; },
      button: (code: number, down: boolean) => { bridge.displayInput({ action: "button", code, down }); return true; },
      tabletButton: (code: number, down: boolean) => { bridge.displayInput({ action: "button", code, down }); return true; },
      tabletWheel: (clicks: number) => { bridge.displayInput({ action: "wheel", clicks }); return true; },
      wheel: (clicks: number) => { bridge.displayInput({ action: "wheel", clicks }); return true; },
      releaseAll: () => bridge.displayInput({ action: "release" }),
    },
    get display() {
      return mode ? { width: mode.width, height: mode.height } : undefined;
    },
    snapshot: async () => { throw new Error("Suspend this machine from BrowserLinux, so the VM host saves the session."); },
  };
  return handle as unknown as WorkerKernel;
}
