import { connectToVm, type VmConnection } from '@/lib/vm-client';
import { vmPageId } from '@/lib/vm-route';
import { errorMessage, type DisplayInput, type VmCommand, type VmCommandResult, type VmState } from '@/lib/vm-protocol';
import type { DisplayFrame, InstanceStats, JitStats } from 'unkernel/web';

// The BrowserLinux side of the vendored unkernel desktop. The page's UI reads
// one kernel handle (KW.vm); this module owns the VM connection and provides
// that handle over the VM host protocol. See vendor/unkernel-web/README.md.

type Command = Parameters<VmConnection['request']>[0];

const encoder = new TextEncoder();

interface PtyEntry {
  output: ReadableStreamDefaultController<Uint8Array>;
  ended: (end: { type: 'exit'; code: number } | { type: 'signal'; signal: number } | { type: 'closed' } | { type: 'lost' }) => void;
}

interface FrameCache {
  sequence: number;
  frame?: { width: number; height: number; data: Uint8ClampedArray };
}

const zeroJit = (): JitStats => ({
  enabled: true, requested: true, compiled: 0, live: 0, maxLive: 0, freed: 0,
  compileMs: 0, maxCompileMs: 0, collected: 0, maxRetained: 0, gcNudges: 0,
} as unknown as JitStats);

function zeroStats(cpus: number): InstanceStats {
  return {
    uptimeMs: 0, switches: 0, idles: 0, yields: 0, cpus, compileMs: 0,
    block: { reads: 0, writes: 0, flushes: 0, discards: 0, async: 0, bytesRead: 0, bytesWritten: 0 },
    jit: zeroJit(),
    net: { rx: 0, tx: 0, tcpOpened: 0, udpOpened: 0, dns: 0 },
  } as InstanceStats;
}

/** One guest kwshm export, as the session page sees it: page runs of the kernel's shared memory. */
interface ShmRuns {
  size: number;
  inPlace: boolean;
  runs: { start: number; length: number }[];
}

/** A pending wland relay connection, once the host accepted it. */
interface VsockEntry {
  id: number;
  settle?: () => void;
  localPort: number;
  remotePort: number;
  readable: ReadableStream<Uint8Array>;
  readFrom: ReadableStreamDefaultController<Uint8Array>;
  eof: () => void;
  gone: () => void;
  closed: Promise<void>;
}

class HostConnection {
  readonly vmId: string;
  private connection?: VmConnection;
  private state: VmState = { phase: 'idle' };
  private consoleSinks = new Set<(bytes: Uint8Array) => void>();
  private stateSinks = new Set<(state: VmState) => void>();
  private ptys = new Map<number, PtyEntry>();
  private frameCache: FrameCache = { sequence: 0 };
  private framePolling = false;
  private frameWanted = false;
  private displayMode?: { width: number; height: number };
  private stats: InstanceStats;
  private statsTimer?: ReturnType<typeof setInterval>;
  private closed = false;
  // kwshm: the kernel's memory, shared by the VM host through this window's
  // process, plus the vsock relay's connections.
  private memory?: SharedArrayBuffer;
  private memoryChannel?: BroadcastChannel;
  private vsock: { port: number; pending: VsockEntry[]; idle: ((entry: VsockEntry | null) => void) | null; closed: boolean } | null = null;
  private subStreams = new Map<number, { out: ReadableStreamDefaultController<Uint8Array>; err: ReadableStreamDefaultController<Uint8Array> }>;
  private subEnded = new Map<number, (end: { type: 'exit'; code: number } | { type: 'signal'; signal: number } | { type: 'closed' } | { type: 'lost' }) => void>();
  private vsockStreams = new Map<number, VsockEntry>();

  private constructor(vmId: string, cpus: number) {
    this.vmId = vmId;
    this.stats = zeroStats(cpus);
    this.exited = new Promise((resolve) => { this.resolveExit = resolve; });
  }

  static async open(cpus: number): Promise<HostConnection> {
    const vmId = vmPageId();
    if (!vmId) throw new Error('Open the desktop for a machine from the VM manager.');
    const bridge = new HostConnection(vmId, cpus);
    bridge.connection = await connectToVm(vmId, (event) => bridge.receive(event), () => {
      if (!bridge.closed) console.warn('[host] the VM connection closed; reload the desktop window');
    });
    // The opener (Start in the manager) starts the machine; a start request
    // from here would reboot a running guest and reset the console stream.
    console.warn('[bridge] connected; sending open-console');
    bridge.connection.send({ type: 'open-console' });
    // The VM host shares the kernel's memory over this window's process; the
    // vsock relay rides the view channel.
    bridge.memoryChannel = new BroadcastChannel('browserlinux-vm-memory');
    bridge.memoryChannel.onmessage = (event) => {
      bridge.memory = event.data as SharedArrayBuffer;
      console.warn(`[bridge] kernel memory received: ${bridge.memory ? bridge.memory.byteLength : 0} bytes`);
    };
    return bridge;
  }

  private receive(event: Parameters<Parameters<typeof connectToVm>[1]>[0]) {
    if (event.type === 'terminal-data') {
      this.consolePackets++;
      if (this.consolePackets === 1 || this.consolePackets === 100) console.warn(`[bridge] console packets: ${this.consolePackets}`);
      const bytes = encoder.encode(event.data);
      for (const sink of this.consoleSinks) sink(bytes);
    } else if (event.type === 'vm-state') {
      if (event.state.phase !== this.state.phase) console.warn(`[bridge] phase: ${this.state.phase} → ${event.state.phase}${event.state.error ? ` (${event.state.error})` : ''}`);
      this.state = event.state;
      for (const sink of this.stateSinks) sink(event.state);
    } else if (event.type === 'pty-data') {
      this.ptys.get(event.id)?.output.enqueue(event.data);
    } else if (event.type === 'pty-ended') {
      const pty = this.ptys.get(event.id);
      if (!pty) return;
      this.ptys.delete(event.id);
      try { pty.output.close(); } catch { /* already closed */ }
      pty.ended(event.end);
    } else if (event.type === 'vsock-open') {
      const entry = this.vsockOpen(event.id, event.localPort, event.remotePort);
      this.vsockStreams.set(event.id, entry);
      const relay = this.vsock;
      if (relay && !relay.closed) {
        const idle = relay.idle;
        relay.idle = null;
        if (idle) idle(entry);
        else relay.pending.push(entry);
      } else this.request({ type: 'vsock-reset', id: event.id }).catch(() => {});
    } else if (event.type === 'vsock-data') {
      this.vsockStreams.get(event.id)?.readFrom.enqueue(event.data);
    } else if (event.type === 'vsock-eof') {
      const entry = this.vsockStreams.get(event.id);
      if (entry) { this.vsockStreams.delete(event.id); entry.eof(); entry.settle?.(); }
    } else if (event.type === 'vsock-gone') {
      const entry = this.vsockStreams.get(event.id);
      if (entry) { this.vsockStreams.delete(event.id); try { entry.readFrom.error(new Error('reset')); } catch { /* closed */ } entry.gone(); entry.settle?.(); }
    } else if (event.type === 'sub-stdout') {
      this.subStreams.get(event.id)?.out.enqueue(event.data);
    } else if (event.type === 'sub-stderr') {
      this.subStreams.get(event.id)?.err.enqueue(event.data);
    } else if (event.type === 'sub-ended') {
      const pipes = this.subStreams.get(event.id);
      if (pipes) { this.subStreams.delete(event.id); try { pipes.out.close(); } catch { /* closed */ } try { pipes.err.close(); } catch { /* closed */ } }
      this.subEnded.get(event.id)?.(event.end);
      this.subEnded.delete(event.id);
    } else if (event.type === 'error') {
      console.error('[host]', event.message);
    }
  }

  /** Accept a relay connection from the host: its guest-to-page side rides the channel. */
  private vsockOpen(id: number, localPort: number, remotePort: number): VsockEntry {
    let readFrom!: ReadableStreamDefaultController<Uint8Array>;
    let settleClosed!: (value: void) => void;
    const readable = new ReadableStream<Uint8Array>({ start(c) { readFrom = c; } });
    const closed = new Promise<void>((resolve) => { settleClosed = resolve; });
    return {
      id, localPort, remotePort, readable, readFrom, closed, settle: settleClosed,
      eof: () => {},
      gone: () => {},
    };
  }

  /**
   * A guest program on pipes (installer scripts): its streams ride the
   * channel, stdin carries its input, and an aborted signal kills it.
   */
  openSubprocess(opts: {
    file?: string; args?: readonly string[]; user?: string; cwd?: string; env?: Record<string, string>; signal?: AbortSignal;
  }): Promise<Record<string, any>> {
    const spawn = async () => await this.request({
      type: 'sub-open',
      ...(opts.file !== undefined ? { file: opts.file } : {}),
      ...(opts.args ? { args: opts.args } : {}),
      user: opts.user, cwd: opts.cwd, env: opts.env,
    }) as { id: number; pid: number };
    return spawn().then((opened) => {
      const id = opened.id;
      let outController!: ReadableStreamDefaultController<Uint8Array>;
      let errController!: ReadableStreamDefaultController<Uint8Array>;
      const stdout = new ReadableStream<Uint8Array>({ start(c) { outController = c; } });
      const stderr = new ReadableStream<Uint8Array>({ start(c) { errController = c; } });
      this.subStreams.set(id, { out: outController, err: errController });
      const proc: Record<string, any> = {
        pid: opened.pid,
        stdin: new WritableStream<Uint8Array | string>({
          write: (chunk) => this.request({ type: 'sub-write', id, data: chunk }).then(() => {}),
          close: () => this.request({ type: 'sub-close', id }).catch(() => {}).then(() => {}),
          abort: () => this.request({ type: 'sub-kill', id }).then(() => {}),
        }),
        stdout, stderr,
        ended: new Promise((resolve) => {
          this.subEnded.set(id, resolve);
        }),
        kill: (signal?: string) => this.request({ type: 'sub-kill', id, ...(signal ? { signal } : {}) }).then(() => {}),
        close: async () => { await this.request({ type: 'sub-close', id }).catch(() => {}); },
      };
      if (opts.signal) opts.signal.addEventListener('abort', () => { void proc.kill('SIGKILL'); }, { once: true });
      return proc;
    });
  }

  /**
   * The page's kwshm: guest exports are page runs of the kernel's shared
   * memory, read in place once the VM host shares that memory here, and
   * through the host otherwise.
   */
  shmHost() {
    const bridge = this;
    return {
      async openId(id: number) {
        const info = await bridge.request({ type: 'shm-open', id }) as ShmRuns;
        const views = (offset: number, length: number): Uint8Array[] => {
          if (!bridge.memory) throw Object.assign(new Error('the kernel memory is not shared with this page'), { code: 'EAGAIN' });
          const out: Uint8Array[] = [];
          let exportStart = 0;
          for (const run of info.runs) {
            const runEnd = exportStart + run.length;
            const from = Math.max(offset, exportStart);
            const to = Math.min(offset + length, runEnd);
            if (to > from) out.push(new Uint8Array(bridge.memory, run.start + (from - exportStart), to - from));
            exportStart = runEnd;
            if (exportStart >= offset + length) break;
          }
          return out;
        };
        const readSync = (offset: number, length: number, dst: Uint8Array) => {
          let at = 0;
          for (const piece of views(offset, length)) { dst.set(piece, at); at += piece.length; }
        };
        return {
          size: info.size,
          inPlace: !!bridge.memory && info.inPlace && info.runs.length > 0,
          views,
          readSync(offset: number, length: number, dst: Uint8Array) { readSync(offset, length, dst); },
          async read(offset: number, length: number) {
            if (bridge.memory) {
              const dst = new Uint8Array(length);
              readSync(offset, length, dst);
              return dst;
            }
            const bytes = await bridge.request({ type: 'shm-read', id, offset, length }) as ArrayBuffer;
            return new Uint8Array(bytes);
          },
          close: async () => {},
        };
      },
    };
  }

  /** The page's vsock listener, over the host's real listener. */
  vsockHost() {
    const bridge = this;
    return {
      listen(port: number) {
        void bridge.request({ type: 'vsock-listen', port }).catch((failure: unknown) =>
          console.error('[bridge] the vsock listener failed:', errorMessage(failure)));
        const state = { port, pending: [] as VsockEntry[], idle: null as null | ((entry: VsockEntry | null) => void), closed: false };
        bridge.vsock = state;
        const take = (): Promise<VsockEntry | null> => {
          const entry = state.pending.shift();
          if (entry) return Promise.resolve(entry);
          if (state.closed) return Promise.resolve(null);
          return new Promise((resolve) => { state.idle = resolve; });
        };
        const connectionOf = (entry: VsockEntry) => ({
          localPort: entry.localPort,
          remotePort: entry.remotePort,
          closed: entry.closed,
          readable: entry.readable,
          writable: new WritableStream<Uint8Array | string>({
            write(chunk) {
              const data = typeof chunk === 'string' ? encoder.encode(chunk) : chunk;
              return bridge.request({ type: 'vsock-write', id: entry.id, data }).then(() => {});
            },
            abort() {
              return bridge.request({ type: 'vsock-reset', id: entry.id }).then(() => {});
            },
          }),
          close: () => { entry.settle?.(); void bridge.request({ type: 'vsock-close', id: entry.id }).catch(() => {}); },
          reset: () => { entry.settle?.(); void bridge.request({ type: 'vsock-reset', id: entry.id }).catch(() => {}); },
        });
        return {
          port,
          accept: async () => {
            const entry = await take();
            return entry ? connectionOf(entry) : null;
          },
          close: () => { state.closed = true; },
          [Symbol.asyncIterator]: () => ({
            next: async () => {
              const entry = await take();
              return entry ? { value: connectionOf(entry), done: false } : { value: undefined, done: true };
            },
          }),
        };
      },
    };
  }

  private consolePackets = 0;

  get phase() { return this.state.phase; }
  get hardware() { return this.state.hardware; }

  onConsole(sink: (bytes: Uint8Array) => void) { this.consoleSinks.add(sink); }
  onState(sink: (state: VmState) => void): () => void {
    this.stateSinks.add(sink);
    sink(this.state);
    return () => this.stateSinks.delete(sink);
  }

  async request(command: Command): Promise<VmCommandResult> {
    const connection = this.connection;
    if (!connection || this.closed) throw new Error('The VM connection is closed.');
    return await connection.request(command);
  }

  writeConsole(data: string | Uint8Array) {
    this.connection?.send({ type: 'terminal-input', data: typeof data === 'string' ? data : String.fromCharCode(...data) });
  }
  resizeConsole(cols: number, rows: number) { this.connection?.send({ type: 'terminal-resize', cols, rows }); }
  displayInput(input: DisplayInput) { this.connection?.send({ type: 'display-input', input }); }

  // ---- guest terminals (PTY sessions on the VM host) -----------------------
  /** Spawn or reattach a guest PTY: the pieces the page's Pty shim wraps. */
  async openPty(opts: {
    file?: string; args?: readonly string[]; cols?: number; rows?: number; detachable?: boolean; user?: string; cwd?: string;
    sessionId?: string;
  }) {
    const size = { cols: opts.cols ?? 80, rows: opts.rows ?? 24 };
    const opened = await (opts.sessionId
      ? this.request({ type: 'pty-attach', sessionId: opts.sessionId, ...size })
      : this.request({
        type: 'pty-open', ...(opts.file !== undefined ? { file: opts.file } : {}), ...(opts.args ? { args: opts.args } : {}),
        detachable: opts.detachable, user: opts.user, cwd: opts.cwd, ...size,
      })) as { id: number; pid: number; pts: number; cols: number; rows: number; sessionId?: string };
    let end: ((end: { type: 'exit'; code: number } | { type: 'signal'; signal: number } | { type: 'closed' } | { type: 'lost' }) => void) | undefined;
    const ended = new Promise<{ type: 'exit'; code: number } | { type: 'signal'; signal: number } | { type: 'closed' } | { type: 'lost' }>((resolve) => { end = resolve; });
    let controller: ReadableStreamDefaultController<Uint8Array>;
    const output = new ReadableStream<Uint8Array>({
      start(c) { controller = c; },
    });
    const id = opened.id;
    this.ptys.set(id, {
      get output() { return controller!; },
      ended: (value) => {
        try { controller!.close(); } catch { /* already closed */ }
        end?.(value);
      },
    });
    // The receive() path enqueues through this bridge now that the entry exists.
    return {
      id, pid: opened.pid, pts: opened.pts, cols: opened.cols, rows: opened.rows,
      sessionId: opened.sessionId, output, ended,
      write: (data: string | Uint8Array) => this.request({ type: 'pty-input', id, data }).then(() => {}),
      resize: (cols: number, rows: number, xpixel?: number, ypixel?: number) => {
        void this.request({ type: 'pty-resize', id, cols, rows, ...(xpixel !== undefined ? { xpixel } : {}), ...(ypixel !== undefined ? { ypixel } : {}) }).catch(() => {});
      },
      close: () => this.request({ type: 'pty-close', id }).catch(() => {}) as Promise<void>,
    };
  }

  /** The lifecycle promise behind the handle's `exited`: halted on a host stop, fatal on a boot failure. */
  exited: Promise<{ kind: string; code?: number; reason?: string }>;
  private resolveExit!: (value: { kind: string; code?: number; reason?: string }) => void;
  watchExit() {
    this.onState((state) => {
      if (state.phase !== 'stopped' && state.phase !== 'failed') return;
      this.resolveExit(state.phase === 'failed'
        ? { kind: 'fatal', reason: state.error }
        : { kind: 'halt', code: 0 });
    });
  }

  // ---- display frames -----------------------------------------------------
  /** The frame cache behind the handle's frame(), kept fresh by a slow poll. */
  latestFrame() { return this.frameCache.frame; }
  frameSequence() { return this.frameCache.sequence; }
  onDisplayMode(cb: (mode: { width: number; height: number }) => void) {
    if (this.displayMode) cb(this.displayMode);
    this.modeSinks.add(cb);
  }
  private modeSinks = new Set<(mode: { width: number; height: number }) => void>();

  requestFrame() {
    if (this.framePolling || this.closed) return;
    this.frameWanted = true;
    void this.pumpFrames();
  }

  startFramePolling() { this.frameWanted = true; void this.pumpFrames(); }

  private async pumpFrames() {
    if (this.framePolling) return;
    this.framePolling = true;
    try {
      for (;;) {
        if (!this.frameWanted || this.closed || this.state.phase !== 'running' || !this.state.hardware?.display) break;
        this.frameWanted = false;
        const result = await this.request({ type: 'display-frame', since: this.frameCache.sequence ? String(this.frameCache.sequence) : undefined }) as
          { sequence?: string; frame?: DisplayFrame | null } | undefined;
        const frame = result?.frame;
        if (frame) {
          const next = result?.sequence ? Number(result.sequence) : this.frameCache.sequence + 1;
          this.frameCache = {
            sequence: Number.isFinite(next) && next > 0 ? next : this.frameCache.sequence + 1,
            frame: { width: frame.width, height: frame.height, data: frame.data as Uint8ClampedArray },
          };
          if (!this.displayMode || this.displayMode.width !== frame.width || this.displayMode.height !== frame.height) {
            this.displayMode = { width: frame.width, height: frame.height };
            for (const sink of this.modeSinks) sink(this.displayMode);
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 30));
      }
    } catch { /* the connection closed or the VM stopped */ } finally {
      this.framePolling = false;
    }
  }

  // ---- stats --------------------------------------------------------------
  cachedStats(): InstanceStats { return this.stats; }
  startStatsPolling() {
    if (this.statsTimer || this.closed) return;
    this.statsTimer = setInterval(() => {
      if (this.state.phase !== 'running') return;
      void this.request({ type: 'vm-stats' }).then((stats) => {
        if (stats) this.stats = stats as InstanceStats;
      }, () => {});
    }, 500);
  }

  close() {
    this.closed = true;
    clearInterval(this.statsTimer);
    this.memoryChannel?.close();
    this.connection?.close();
  }

  // ---- lifecycle the page's chrome drives (Suspend, Reboot) ---------------
  private waitFor(phase: VmState['phase'], ms = 60_000) {
    return new Promise<void>((resolve, reject) => {
      if (this.state.phase === phase) return resolve();
      let off = () => {};
      const timer = setTimeout(() => { off(); reject(new Error(`The VM did not reach ${phase}.`)); }, ms);
      off = this.onState((state) => {
        if (state.phase !== phase) return;
        clearTimeout(timer);
        resolve();
      });
    });
  }

  suspendViaHost() {
    return Promise.all([
      this.request({ type: 'vm-control', vmId: this.vmId, action: 'suspend' }),
      this.waitFor('suspended'),
    ]).then(() => {});
  }

  rebootViaHost() {
    return this.request({ type: 'vm-control', vmId: this.vmId, action: 'reboot' }).catch(() => {});
  }
}

let bridge: Promise<HostConnection> | undefined;

/** The page's one VM connection (the vendored sdk.ts reaches it here). */
export function hostBridge(cpus = 1): Promise<HostConnection> {
  bridge ??= HostConnection.open(cpus);
  return bridge;
}

export type { HostConnection };
