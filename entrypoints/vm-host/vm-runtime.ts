import type { Pty, TailscaleControlState, WorkerKernel } from 'unkernel/web';
import { browser } from 'wxt/browser';
import { bluetoothChannelPrefix } from '@/lib/bluetooth-protocol';
import { withBootAssets } from '@/lib/boot-library';
import type { GlobalSettings } from '@/lib/global-settings';
import type { HostResources } from '@/lib/host-resources';
import type { VmRecord } from '@/lib/vm-catalog';
import { vmStorageName } from '@/lib/vm-id';
import { startVmKernel } from '@/lib/vm-kernel';
import { viewHasConsole, viewHasDisplay, type VmPage } from '@/lib/vm-route';
import { clearSavedSession, hasSavedSession, loadSavedSession, storeSavedSession } from '@/lib/vm-session';
import { pendingGuestPackages, requiresVmReboot, withoutVmAuthKey, type GuestPackageSet, type VmSettings } from '@/lib/vm-settings';
import {
  errorMessage, type DisplayInput, type ViewEvent, type ViewRequest,
  type VmCommand, type VmCommandResult, type VmControlAction, type VmState,
} from '@/lib/vm-protocol';
import { activeDiskName, deleteDisk, diskStatus, exportDisk, importDisk, resetDisk, withStoppedDisk } from './data-disk';
import { Peripherals } from './peripherals';
import { fetchGuestPage } from './guest-preview';
import type { VmResources } from './resources';

export interface View {
  page: VmPage | '/sidepanel.html';
  port?: number;
  bluetoothChannel?: string;
  consoleOpen?: boolean;
  send(message: ViewEvent): void;
}

type RunningVm = Awaited<ReturnType<typeof startVmKernel>> & { settings: VmSettings; peripherals: Peripherals };

export class VmRuntime {
  #state: VmState = { phase: 'idle' };
  #views = new Set<View>();
  #running?: RunningVm;
  #log = '';
  #consoleLog = '';
  #lifecycle?: Promise<void>;
  #startingSettings?: VmSettings;
  #idleTimer?: ReturnType<typeof setTimeout>;
  #idleSeconds = -1;
  #autoResume = false;
  #ready: Promise<void>;
  #deletionPending: boolean;
  #removing = false;
  #installing = false;
  #ptys = new Map<number, Pty>();
  #nextPtyId = 1;
  #vsockListeners = new Set<{ close(): void }>();
  #subs = new Map<number, {
    stdin: WritableStream<Uint8Array | string>;
    stdout: ReadableStream<Uint8Array>;
    stderr: ReadableStream<Uint8Array>;
    ended: Promise<{ type: 'exit'; code: number } | { type: 'signal'; signal: number } | { type: 'closed' } | { type: 'lost' }>;
    kill(signal?: string): void;
  }>();
  #nextSubId = 1;
  #vsockStreams = new Map<number, {
    readable: ReadableStream<Uint8Array>;
    writable: WritableStream<Uint8Array | string>;
    close(): void;
    reset(): void;
  }>();
  #nextVsockId = 1;
  #memorySent = false;
  readonly id: string;

  constructor(
    machine: Pick<VmRecord, 'id' | 'deleting'>,
    private resources: VmResources,
    private onState: (state: VmState) => void,
    private onRemoved: () => void,
  ) {
    this.id = machine.id;
    this.#deletionPending = !!machine.deleting;
    this.#ready = hasSavedSession(this.id).then((saved) => {
      this.#update({ phase: saved ? 'suspended' : 'stopped' });
    }).catch((error: unknown) => this.#update({ phase: 'failed', diskNotice: errorMessage(error) }));
  }

  get state() { return this.#state; }

  connect(view: View) {
    this.#views.add(view);
    view.send({ type: 'vm-state', state: this.#state });
    if (view.page === '/machine.html') return;
    clearTimeout(this.#idleTimer);
    if (view.page === '/sidepanel.html') return;
    void this.#ready.then(() => {
      if (!this.#views.has(view)) return;
      if (this.#state.phase === 'suspended' && this.#autoResume) this.#start();
    });
  }

  disconnect(view: View) {
    this.#views.delete(view);
    if (viewHasDisplay(view.page)) this.#running?.vm.evdev?.releaseAll();
    if (view.bluetoothChannel) void this.#running?.peripherals.detachBluetoothBridge(view.bluetoothChannel).catch(() => {});
    this.#scheduleIdleSuspend();
  }

  settingsChanged(settings: VmSettings) {
    if (this.#state.phase === 'starting') this.#startingSettings = settings;
    if (!this.#running) return;
    this.#applyLiveSettings(settings);
    if (this.#state.phase === 'running') this.#installPending(this.#running.vm, settings);
    const settingsChanged = requiresVmReboot(this.#running.settings, settings);
    if (settingsChanged !== this.#state.settingsChanged) this.#update({ settingsChanged });
    this.#scheduleIdleSuspend();
  }

  #applyLiveSettings(settings: VmSettings) {
    this.#idleSeconds = settings.session.idleSeconds;
    if (this.#running?.audio) this.#running.audio.muted = settings.sound.muted;
  }

  async receive(view: View, request: ViewRequest): Promise<VmCommandResult> {
    switch (request.type) {
      case 'open-console':
        if (viewHasConsole(view.page)) {
          view.consoleOpen = true;
          console.error(`[host] open-console accepted from ${view.page}; console bytes so far: ${this.#consoleLog.length}`);
          view.send({ type: 'terminal-data', data: this.#consoleLog });
        } else console.error(`[host] open-console rejected for ${view.page}`);
        break;
      case 'terminal-input':
        if (viewHasConsole(view.page)) this.#running?.vm.write(request.data);
        break;
      case 'terminal-resize':
        if (viewHasConsole(view.page)) this.#running?.vm.resize(request.cols, request.rows);
        break;
      case 'display-input':
        if (viewHasDisplay(view.page)) this.#displayInput(request.input);
        break;
      case 'vm-request': return this.#command(view, request.command);
    }
  }

  async control(action: VmControlAction) {
    await this.#ready;
    if (action !== 'stop' && (this.#deletionPending || this.#removing)) throw new Error('This VM is being removed.');

    switch (action) {
      case 'start': return this.#start();
      case 'stop': return this.#stop();
      case 'suspend': return this.#suspend();
      case 'reboot':
        if (this.#state.phase === 'suspended') throw new Error('Resume or discard the saved session first.');
        await this.#stop();
        this.#start(false);
        return;
      default: throw new Error('Unknown VM action.');
    }
  }

  #trackPty(pty: Pty): { id: number; pid: number; pts: number; cols: number; rows: number; sessionId?: string } {
    const id = this.#nextPtyId++;
    this.#ptys.set(id, pty);
    const send = (event: ViewEvent) => { for (const view of this.#views) view.send(event); };
    void (async () => {
      const reader = pty.output.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          send({ type: 'pty-data', id, data: value });
        }
      } catch { /* the session ended under the read */ }
    })();
    void pty.ended.then((end) => {
      if (this.#ptys.get(id) !== pty) return;
      this.#ptys.delete(id);
      const kind = end.type === 'exit' ? { type: 'exit', code: end.code } as const
        : end.type === 'signal' ? { type: 'signal', signal: end.signal } as const
        : { type: end.type } as const;
      send({ type: 'pty-ended', id, end: kind });
    }, () => {});
    return {
      id, pid: pty.pid, pts: pty.pts, cols: pty.cols, rows: pty.rows,
      ...(pty.sessionId ? { sessionId: pty.sessionId } : {}),
    };
  }

  /**
   * Hand the kernel's shared memory to the desktop page, once: its kwshm
   * views and the vsock relay then read guest buffers in place.
   */
  #shareMemory(memory: SharedArrayBuffer | undefined) {
    if (this.#memorySent || !memory) return;
    this.#memorySent = true;
    try {
      const channel = new BroadcastChannel('browserlinux-vm-memory');
      (channel as unknown as { postMessage(message: unknown, transfer: unknown[]): void }).postMessage(memory, [memory]);
      channel.close();
    } catch (error) {
      this.#memorySent = false;
      this.#update({ error: `Could not share the kernel's memory with the desktop: ${errorMessage(error)}` });
    }
  }

  /** Accept the guest's wland relay on `port` and stream it to the desktop page. */
  async #relayVsock(view: View, live: WorkerKernel, port: number) {
    const listener = live.vsock!.listen(port);
    this.#vsockListeners.add(listener);
    const send = (event: ViewEvent) => view.send(event);
    try {
      for (;;) {
        const connection = await listener.accept();
        if (!connection) break;
        const id = this.#nextVsockId++;
        this.#vsockStreams.set(id, connection);
        send({ type: 'vsock-open', id, localPort: connection.localPort, remotePort: connection.remotePort });
        void (async () => {
          const reader = connection.readable.getReader();
          try {
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              send({ type: 'vsock-data', id, data: value });
            }
            send({ type: 'vsock-eof', id });
          } catch { send({ type: 'vsock-gone', id }); }
        })();
      }
    } catch (error) {
      send({ type: 'error', message: `The Wayland relay listener failed: ${errorMessage(error)}` });
    } finally {
      this.#vsockListeners.delete(listener);
    }
  }

  #installPending(vm: WorkerKernel, settings: VmSettings) {
    const sets = pendingGuestPackages(settings);
    if (!sets.length || this.#installing) return;
    if (settings.boot.mode === 'recovery' || settings.boot.image !== 'debian') return;
    if (settings.network.mode === 'offline') {
      this.#update({ taskNotice: 'Turn networking on and reboot to install the selected packages.' });
      return;
    }
    try {
      this.#installGuest(sets, vm);
    } catch (error) {
      this.#update({ taskNotice: errorMessage(error) });
    }
  }

  #installGuest(sets: GuestPackageSet[], vm: WorkerKernel) {
    if (!sets.length) return;
    if (this.#installing) throw new Error('A package install is already running.');
    if (this.#state.network?.mode === 'offline') throw new Error('Turn networking on and reboot before installing packages.');
    if (this.#state.hardware?.boot.image !== 'debian') throw new Error('Package install is available on Debian.');
    const label = sets.map((set) => set === 'plasma' ? 'KDE Plasma' : 'Kali tools').join(' and ');
    const packages = sets.flatMap((set) => set === 'plasma'
      ? ['plasma-desktop']
      : ['nmap', 'tcpdump', 'netcat-openbsd', 'aircrack-ng', 'hydra', 'john']).join(' ');
    this.#installing = true;
    this.#update({ taskNotice: `Installing ${label}… This can take a long time.` });
    const script = `export DEBIAN_FRONTEND=noninteractive; apt-get update && apt-get install -y ${packages}`;
    void vm.exec('/bin/sh', ['-c', script], { user: 'root', timeout: 60_000 }).then((result) => {
      this.#installing = false;
      const failed = result.exitCode !== 0;
      const detail = failed ? (result.stderr || result.stdout).trim().slice(-500) : '';
      const notes = [
        sets.includes('plasma') ? 'Open Display, then run startplasma-x11 from the console if the desktop does not appear.' : '',
        sets.includes('kali-tools') ? 'Kali tools come from Debian packages, not a Kali image.' : '',
      ].filter(Boolean).join(' ');
      this.#update({
        taskNotice: failed
          ? `${label} install failed${result.exitCode != null ? ` (exit ${result.exitCode})` : ''}. ${detail}`
          : `${label} installed. ${notes}`,
      });
      if (!failed) {
        void browser.runtime.sendMessage({ type: 'vm-save-packages', vmId: this.id, sets }).then((response) => {
          if (response?.error) this.#update({ taskNotice: `${label} installed. The choice could not be saved: ${response.error}` });
        }, () => {});
      }
    }, (error: unknown) => {
      this.#installing = false;
      this.#update({ taskNotice: errorMessage(error) });
    });
  }

  async syncDisk(timeoutMs = 5000) {
    const vm = this.#running?.vm;
    if (!vm || this.#state.phase !== 'running') return;
    if (!(await vm.sync({ timeout: timeoutMs }).catch(() => false))) {
      this.#update({ diskNotice: 'The guest could not confirm that all disk writes were saved.' });
    }
  }

  #start(resume = this.#state.phase === 'suspended') {
    if (this.#lifecycle || this.#removing || this.#deletionPending) return;
    this.#state = { phase: 'starting' };
    for (const view of this.#views) view.consoleOpen = false;
    this.#update({});
    this.#lifecycle = this.#run(resume).then(
      () => this.#update({ phase: this.#state.phase === 'suspending' ? 'suspended' : 'stopped' }),
      async (error: unknown) => this.#update({
        phase: resume && await hasSavedSession(this.id).catch(() => false) ? 'suspended' : 'failed', error: errorMessage(error),
      }),
    ).finally(() => {
      this.#startingSettings = undefined;
      this.#lifecycle = undefined;
    });
  }

  async #stop() {
    const vm = this.#running?.vm;
    if (!vm || this.#state.phase !== 'running') return;
    this.#update({ phase: 'stopping' });
    if (!(await vm.sync({ timeout: 5000 }).catch(() => false))) {
      this.#update({ diskNotice: 'The guest could not confirm that all disk writes were saved.' });
    }
    await vm.stop();
    await this.#lifecycle;
  }

  async #suspend(auto = false) {
    const running = this.#running;
    if (!running || this.#state.phase !== 'running') throw new Error('Start the VM before suspending it.');
    const { vm, settings } = running;
    this.#update({ phase: 'suspending' });
    try {
      await vm.snapshot({
        commitTimeoutMs: 60_000,
        commit: async (snapshot, signal) => {
          await storeSavedSession(this.id, {
            settings: withoutVmAuthKey(settings),
            consoleLog: this.#consoleLog,
          }, snapshot, running.imageStamp, signal);
          this.#autoResume = auto;
        },
      });
      await this.#lifecycle;
      if (auto && this.#hasActiveViews()) this.#start();
    } catch (error) {
      if (this.#running === running) this.#update({ phase: 'running' });
      throw error;
    }
  }

  #hasActiveViews() {
    return this.#views.values().some((view) => view.page !== '/machine.html');
  }

  async #remove() {
    if (this.#removing || (this.#lifecycle && this.#state.phase !== 'running')) {
      throw new Error('Wait for the current VM operation to finish and try again.');
    }
    this.#removing = true;
    try {
      await this.#stop();
      await withStoppedDisk(this.id, async () => {
        const marked = await browser.runtime.sendMessage({ type: 'vm-mark-deleting', vmId: this.id });
        if (marked?.error) throw new Error(marked.error);
        this.#deletionPending = true;
        await clearSavedSession(this.id);
        await deleteDisk(this.id);
        const removed = await browser.runtime.sendMessage({ type: 'vm-forget', vmId: this.id });
        if (removed?.error) throw new Error(removed.error);
      });
      for (const view of this.#views) view.send({ type: 'error', message: 'This virtual machine was deleted.' });
      this.onRemoved();
    } finally {
      this.#removing = false;
    }
  }

  #scheduleIdleSuspend() {
    clearTimeout(this.#idleTimer);
    if (this.#idleSeconds < 0 || this.#hasActiveViews() || this.#state.phase !== 'running') return;
    this.#idleTimer = setTimeout(() => {
      void this.#suspend(true).catch((error: unknown) => this.#update({ error: errorMessage(error) }));
    }, this.#idleSeconds * 1000);
  }

  #displayInput(input: DisplayInput) {
    const devices = this.#running?.vm.evdev;
    if (!devices) return;
    if (input.action === 'key') devices.key(input.code, input.down);
    else if (input.action === 'button') {
      if (devices.tabletOpen) devices.tabletButton(input.code, input.down);
      else devices.button(input.code, input.down);
    } else if (input.action === 'move') {
      if (devices.tabletOpen) devices.moveTo(input.x, input.y);
      else devices.move(input.dx, input.dy);
    } else if (input.action === 'wheel') {
      if (devices.tabletOpen) devices.tabletWheel(input.clicks);
      else devices.wheel(input.clicks);
    } else devices.releaseAll();
  }

  async #command(view: View, command: VmCommand): Promise<VmCommandResult> {
    await this.#ready;
    const running = this.#running;
    if (viewHasDisplay(view.page) && command.type === 'display-frame') {
      return this.#frame(running?.vm, command.since);
    }
    if (command.type === 'preview-fetch' && running && (command.port || view.port)) {
      return fetchGuestPage(running.vm, command.port ?? view.port!, command.path, {
        method: command.method, headers: command.headers, body: command.body,
      });
    }
    if (viewHasConsole(view.page) && command.type === 'vm-control' && command.vmId === this.id) {
      return this.control(command.action);
    }
    if (running && this.#state.phase === 'running') {
      const live = running.vm;
      if (command.type === 'vm-stats') return live.stats();
      if (command.type === 'guest-exec') {
        return await live.exec(command.file, command.args ?? [], {
          cwd: command.cwd, user: command.user, env: command.env, input: command.input as string | Uint8Array | undefined,
          maxBuffer: command.maxBuffer, encoding: command.encoding as 'buffer' | undefined,
        } as Parameters<WorkerKernel['exec']>[2]) as Awaited<VmCommandResult>; 
      }
      if (command.type === 'pty-open') {
        const pty = await live.spawn(command.file, command.args, {
          cols: command.cols, rows: command.rows, detachable: command.detachable, user: command.user, cwd: command.cwd,
        });
        return this.#trackPty(pty);
      }
      if (command.type === 'pty-attach') {
        const pty = await live.attach(command.sessionId, { cols: command.cols, rows: command.rows });
        return this.#trackPty(pty);
      }
      if (command.type === 'pty-input') {
        const session = this.#ptys.get(command.id);
        if (!session) throw new Error('This terminal session is gone.');
        await session.write(command.data);
        return;
      }
      if (command.type === 'pty-resize') {
        const session = this.#ptys.get(command.id);
        if (!session) throw new Error('This terminal session is gone.');
        session.resize(command.cols, command.rows, command.xpixel, command.ypixel);
        return;
      }
      if (command.type === 'pty-close') {
        void this.#ptys.get(command.id)?.close();
        return;
      }
      if (command.type === 'shm-open') {
        const file = await live.shm!.openId(command.id);
        let runs: { start: number; length: number }[] = [];
        let memory: SharedArrayBuffer | undefined;
        if (file.inPlace && file.size) {
          try {
            const views = file.views(0, file.size);
            runs = views.map((view) => ({ start: view.byteOffset, length: view.byteLength }));
            memory = views[0]!.buffer as SharedArrayBuffer;
          } catch { /* the page list is being replaced; the session falls back to reads */ }
        }
        this.#shareMemory(memory);
        return { size: file.size, inPlace: file.inPlace, runs };
      }
      if (command.type === 'shm-read') {
        const file = await live.shm!.openId(command.id);
        const bytes = await file.read(command.offset, command.length);
        return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      }
      if (command.type === 'vsock-listen') {
        void this.#relayVsock(view, live, command.port);
        return;
      }
      if (command.type === 'vsock-write') {
        const stream = this.#vsockStreams.get(command.id);
        if (!stream) throw new Error('This vsock stream is gone.');
        const writer = stream.writable.getWriter();
        await writer.write(command.data);
        writer.releaseLock();
        return;
      }
      if (command.type === 'vsock-close') {
        this.#vsockStreams.get(command.id)?.close();
        this.#vsockStreams.delete(command.id);
        return;
      }
      if (command.type === 'vsock-reset') {
        this.#vsockStreams.get(command.id)?.reset();
        this.#vsockStreams.delete(command.id);
        return;
      }
      if (command.type === 'sub-open') {
        const proc = await live.spawn(command.file, command.args, {
          pty: false, user: command.user, cwd: command.cwd, env: command.env,
        });
        const id = this.#nextSubId++;
        this.#subs.set(id, proc);
        const send = (event: ViewEvent) => view.send(event);
        void (async () => {
          const pump = async (stream: ReadableStream<Uint8Array>, kind: 'sub-stdout' | 'sub-stderr') => {
            const reader = stream.getReader();
            try {
              for (;;) {
                const { done, value } = await reader.read();
                if (done) break;
                send({ type: kind, id, data: value });
              }
            } catch { /* the program ended under the read */ }
          };
          await Promise.all([pump(proc.stdout, 'sub-stdout'), pump(proc.stderr, 'sub-stderr')]);
          if (this.#subs.get(id) !== proc) return;
          this.#subs.delete(id);
          const end = await proc.ended;
          const kind = end.type === 'exit' ? { type: 'exit', code: end.code } as const
            : end.type === 'signal' ? { type: 'signal', signal: end.signal } as const
            : { type: end.type } as const;
          send({ type: 'sub-ended', id, end: kind });
        })();
        return { id, pid: proc.pid };
      }
      if (command.type === 'sub-write') {
        const proc = this.#subs.get(command.id);
        if (!proc) throw new Error('This program is gone.');
        const writer = proc.stdin.getWriter();
        await writer.write(command.data);
        writer.releaseLock();
        return;
      }
      if (command.type === 'sub-close') {
        const proc = this.#subs.get(command.id);
        if (!proc) throw new Error('This program is gone.');
        await proc.stdin.close().catch(() => {});
        return;
      }
      if (command.type === 'sub-kill') {
        const proc = this.#subs.get(command.id);
        if (!proc) throw new Error('This program is gone.');
        proc.kill(command.signal);
        return;
      }
    }
    if (view.page !== '/machine.html') throw new Error('This action is available in VM settings.');
    if (command.type === 'vm-control') {
      if (command.vmId !== this.id) throw new Error('This action is unavailable in VM settings.');
      return this.control(command.action);
    }
    if (command.type === 'vm-delete') return this.#remove();
    if (this.#deletionPending || this.#removing) throw new Error('This VM is being removed.');
    if (command.type === 'diagnostics') return { log: this.#log + '\n' + this.#consoleLog, cmdline: running?.vm.cmdline };
    if (command.type === 'disk-status') return diskStatus(this.id, running?.vm);
    if (command.type === 'disk-export') return exportDisk(this.id, running?.vm);
    if (command.type === 'vm-discard-session') {
      if (this.#state.phase !== 'suspended') return;
      await withStoppedDisk(this.id, async () => {
        if (this.#state.phase !== 'suspended') throw new Error('The VM is already resuming.');
        await clearSavedSession(this.id);
        this.#update({ phase: 'stopped', error: undefined });
      });
      return;
    }
    if (command.type === 'disk-import' || command.type === 'disk-reset') {
      if (this.#state.phase === 'suspended') throw new Error('Discard or resume the saved session before changing this disk.');
      return command.type === 'disk-import' ? importDisk(this.id, command.file) : resetDisk(this.id);
    }
    if (command.type === 'device-status') return running?.peripherals.status() ?? { serial: [], usb: [], bluetooth: { enabled: false, devices: [] } };
    if (!running || this.#state.phase !== 'running') throw new Error('Start the VM first.');
    const { vm, peripherals } = running;
    switch (command.type) {
      case 'disk-sync':
        if (!(await vm.sync({ timeout: 10_000 }))) throw new Error('The guest did not confirm a disk sync.');
        return;
      case 'audio-resume':
        running.audio?.resume();
        running.microphone?.retry();
        running.camera?.retry();
        return;
      case 'guest-install':
        this.#installGuest([command.set], vm);
        return;
      case 'tailscale-logout':
        if (!vm.tailscale) throw new Error('Tailscale is disabled in this session.');
        await vm.tailscale.logout();
        return;
      case 'serial-attach': return peripherals.attachSerial(command.key, command.slot);
      case 'usb-attach': return peripherals.attachUsb(command.key, command.slot);
      case 'device-detach': return peripherals.detach(command.device, command.slot);
      case 'bluetooth-refresh': return peripherals.refreshBluetooth();
      case 'bluetooth-bridge': {
        if (!command.channel.startsWith(bluetoothChannelPrefix)) throw new Error('Invalid Bluetooth connection.');
        view.bluetoothChannel = command.channel;
        await peripherals.attachBluetoothBridge(command.channel, command.devices);
        if (!this.#views.has(view)) await peripherals.detachBluetoothBridge(command.channel);
        return;
      }
      case 'bluetooth-forget': return peripherals.forgetBluetooth(command.id);
      default: throw new Error('The VM action is unavailable in this view.');
    }
  }

  #frame(vm: WorkerKernel | undefined, since?: string) {
    if (!vm) return { frame: null };
    const scanout = vm.gl?.gpu?.scanout;
    const mode = vm.display?.mode;
    const sequence = scanout
      ? `gpu:${scanout.resource}:${scanout.seq}`
      : mode ? `fb:${mode.width}:${mode.height}:${vm.frameSeq}` : 'blank';
    if (sequence === since) {
      if (!scanout) vm.requestFrame();
      return { sequence };
    }
    return { sequence, frame: vm.frame() ?? null };
  }

  #update(patch: Partial<VmState>) {
    this.#state = { ...this.#state, ...patch };
    for (const view of this.#views) view.send({ type: 'vm-state', state: this.#state });
    this.onState(this.#state);
  }

  async #run(resume: boolean) {
    await navigator.locks.request(vmStorageName(this.id), { ifAvailable: true }, async (lock) => {
      if (!lock) throw new Error('The VM disk is already in use.');

      const config = await browser.runtime.sendMessage({ type: 'vm-boot-settings', vmId: this.id }) as {
        settings?: VmSettings;
        identity?: TailscaleControlState;
        global?: GlobalSettings;
        host?: HostResources;
        error?: string;
      };
      if (!config?.settings || !config.global || !config.host) throw new Error(config?.error ?? 'Could not load VM settings.');
      const { settings: configured, global, host, identity } = config;
      const saved = resume ? await loadSavedSession(this.id) : undefined;
      const settings = saved?.header.settings ?? configured;
      await withBootAssets(settings.boot, () => this.#boot(settings, configured, global, host, identity, saved));
    });
  }

  async #boot(
    settings: VmSettings,
    configured: VmSettings,
    global: GlobalSettings,
    host: HostResources,
    identity: TailscaleControlState | undefined,
    saved: Awaited<ReturnType<typeof loadSavedSession>> | undefined,
  ) {
    this.#log = '';
    this.#consoleLog = saved?.header.consoleLog ?? '';
    const controller = new AbortController();
    const consoleDecoder = new TextDecoder();
    const { mode, tailscaleWithWisp, exitNode, hostname, controlUrl } = settings.network;
    this.#update({ network: { mode, tailscaleWithWisp, exitNode, hostname, controlUrl } });
    let identityWrites = Promise.resolve();
    let vm: WorkerKernel | undefined;
    try {
      const runtime = await startVmKernel({
        settings,
        host,
        diskName: settings.storage.enabled ? await activeDiskName(this.id) : undefined,
        identity,
        restore: saved?.snapshot,
        signal: controller.signal,
        reserveResources: (allocation) => this.resources.reserve(this.id, allocation, global.resources, host),
        onDiskError: () => this.#update({ diskNotice: 'The guest reported a disk write error.' }),
        onLog: (message) => { this.#log = (this.#log + message + '\n').slice(-80_000); },
        onOutput: (bytes) => {
          const data = consoleDecoder.decode(bytes, { stream: true });
          this.#consoleLog = (this.#consoleLog + data).slice(-128_000);
          for (const view of this.#views) {
            if (view.consoleOpen) view.send({ type: 'terminal-data', data });
          }
        },
        onTailscale: (event) => {
          if (event.type === 'status') {
            const { state, authURL, error, exitNode, exitNodes } = event.status;
            this.#update({ tailscale: { state, authURL, error, exitNode, exitNodes } });
          } else if (event.type === 'state') {
            identityWrites = identityWrites.then(async () => {
              const response = await browser.runtime.sendMessage({
                type: 'vm-save-identity', vmId: this.id, identity: event.state, authKey: event.state.authorized ? settings.network.authKey : undefined,
              });
              if (response?.error) throw new Error(response.error);
            }).catch(() => {
              this.#update({ identityNotice: 'Could not save the Tailscale identity. You may need to sign in again.' });
            });
          }
        },
      });

      vm = runtime.vm;
      const allocation = { cpus: vm.stats().cpus, memoryMiB: vm.memoryMiB };
      this.resources.allocated(this.id, allocation);
      if (settings.storage.enabled) {
        const disk = vm.disks[0];
        if (!disk?.persistent) throw new Error(disk?.notice ?? 'Persistent storage could not be attached.');
      }
      const peripherals = new Peripherals(vm, settings);
      const applied = saved ? {
        ...settings,
        cpu: { ...settings.cpu, cores: allocation.cpus },
        memory: { ...settings.memory, mib: allocation.memoryMiB },
      } : settings;
      this.#running = { ...runtime, settings: applied, peripherals };
      void peripherals.restore().catch((error: unknown) => { this.#log += '\n' + errorMessage(error); });
      if (saved) await clearSavedSession(this.id);
      if (global.startup.openConsole && !this.#views.values().some(({ page }) => page === '/console.html')) {
        void browser.runtime.sendMessage({ type: 'vm-open-console', vmId: this.id }).catch(() => {});
      }
      const latest = this.#startingSettings ?? configured;
      this.#startingSettings = undefined;
      this.#applyLiveSettings(latest);
      this.#update({
        phase: 'running',
        settingsChanged: requiresVmReboot(applied, latest),
        hardware: { ...allocation, boot: settings.boot, transport: vm.transport, display: !!vm.display, audio: !!runtime.audio },
      });
      this.#scheduleIdleSuspend();
      this.#installPending(vm, latest);

      const { kind, reason } = await vm.exited;
      if (kind !== 'halt' && kind !== 'stopped') throw new Error(reason || `The guest exited (${kind}).`);
    } finally {
      const running = this.#running;
      this.#running = undefined;
      running?.peripherals.close();
      for (const [id, pty] of this.#ptys) {
        this.#ptys.delete(id);
        pty.close().catch(() => {});
      }
      for (const listener of this.#vsockListeners) listener.close();
      this.#vsockListeners.clear();
      for (const [id, proc] of this.#subs) {
        this.#subs.delete(id);
        proc.kill();
      }
      for (const [id, stream] of this.#vsockStreams) {
        this.#vsockStreams.delete(id);
        stream.reset();
      }
      this.#memorySent = false;
      clearTimeout(this.#idleTimer);
      controller.abort();
      try {
        await vm?.stop();
        await identityWrites;
      } finally {
        this.resources.release(this.id);
      }
    }
  }
}
