import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { Monitor, Terminal } from 'lucide-react';
import { PageNotice } from '@/components/page-notice';
import { loadUnkernel } from '@/lib/unkernel';
import { useExtensionTheme, useGlobalPreferences, useVmCatalog } from '@/lib/use-settings';
import { useVmView } from '@/lib/use-vm-view';
import { startConsoleHash, vmPageId } from '@/lib/vm-route';
import { formatRam } from '@/lib/vm-settings';
import { errorMessage, vmPhaseLabels, type DisplayInput, type VmState } from '@/lib/vm-protocol';
import { openTerminalView } from '../console/terminal-view';
import '@/styles/global.css';
import '@xterm/xterm/css/xterm.css';

type WinId = 'terminal' | 'display';

interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  max: boolean;
  open: boolean;
}

const initialFrames: Record<WinId, Frame> = {
  terminal: { x: 36, y: 28, w: 560, h: 420, z: 2, max: false, open: true },
  display: { x: 430, y: 64, w: 680, h: 440, z: 1, max: false, open: true },
};

function Session({ vmId }: { vmId: string }) {
  const workspace = useRef<HTMLElement>(null);
  const terminalHost = useRef<HTMLDivElement>(null);
  const terminal = useRef<ReturnType<typeof openTerminalView> | undefined>(undefined);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [frames, setFrames] = useState(initialFrames);
  const [focus, setFocus] = useState<WinId>('terminal');
  const [vm, setVm] = useState<VmState>({ phase: 'idle' });
  const [message, setMessage] = useState('');
  const [painted, setPainted] = useState(false);
  const [sdk, setSdk] = useState<typeof import('unkernel/web')>();
  const [clock, setClock] = useState(() => new Date());
  const { catalog } = useVmCatalog();
  const name = catalog?.machines.find(({ id }) => id === vmId)?.name ?? 'BrowserLinux';
  const preferences = useGlobalPreferences();
  const scheme = useExtensionTheme(preferences.appearance.theme);
  const { theme, fontSize } = preferences.terminal;
  const appearance = theme === 'auto' ? scheme : theme;
  const getAppearance = useEffectEvent(() => ({ scheme: appearance, fontSize }));
  const { connection, error } = useVmView(vmId, (event) => {
    if (event.type === 'vm-state') setVm(event.state);
    else if (event.type === 'error') setMessage(event.message);
    else if (event.type === 'terminal-data') terminal.current?.write(event.data);
  });
  const running = vm.phase === 'running';
  const notice = error || vm.error || message;

  useEffect(() => { document.title = `${name} · BrowserLinux`; }, [name]);
  useEffect(() => {
    const timer = window.setInterval(() => setClock(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    let active = true;
    void loadUnkernel().then(
      (loaded) => { if (active) setSdk(loaded); },
      (failure: unknown) => { if (active) setMessage(errorMessage(failure)); },
    );
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!connection || vm.phase === 'idle' || location.hash !== startConsoleHash) return;
    history.replaceState(null, '', location.pathname + location.search);
    void connection.request({ type: 'vm-control', vmId, action: 'start' }).catch((failure: unknown) => setMessage(errorMessage(failure)));
  }, [connection, vm.phase, vmId]);
  useEffect(() => { terminal.current?.configure({ scheme: appearance, fontSize }); }, [appearance, fontSize]);
  useEffect(() => {
    if (!connection || !terminalHost.current || !running || !frames.terminal.open) return;
    const opened = openTerminalView(terminalHost.current, connection, getAppearance());
    terminal.current = opened;
    return () => {
      opened.close();
      terminal.current = undefined;
    };
  }, [connection, running, frames.terminal.open]);

  useEffect(() => {
    setPainted(false);
    const target = canvas.current;
    if (!running || !vm.hardware?.display || !connection || !target) return;
    const context = target.getContext('2d');
    if (!context) return;
    let active = true;
    let hasFrame = false;
    let frameRequest: number | undefined;
    let sequence: string | undefined;
    const draw = async () => {
      try {
        if (!document.hidden) {
          const result = await connection.request({ type: 'display-frame', since: sequence });
          if (!active) return;
          sequence = result.sequence;
          const frame = result.frame;
          if (frame) {
            if (target.width !== frame.width) target.width = frame.width;
            if (target.height !== frame.height) target.height = frame.height;
            const data = frame.data.buffer instanceof ArrayBuffer ? frame.data as Uint8ClampedArray<ArrayBuffer> : frame.data.slice();
            context.putImageData(new ImageData(data, frame.width, frame.height), 0, 0);
          }
          if (frame !== undefined && hasFrame !== !!frame) {
            hasFrame = !!frame;
            setPainted(hasFrame);
          }
        }
        if (active) frameRequest = requestAnimationFrame(() => void draw());
      } catch (failure) {
        if (active) setMessage(errorMessage(failure));
      }
    };
    void draw();
    return () => {
      active = false;
      if (frameRequest !== undefined) cancelAnimationFrame(frameRequest);
    };
  }, [connection, running, vm.hardware?.display, frames.display.open]);

  function raise(id: WinId) {
    setFocus(id);
    setFrames((current) => {
      const top = Math.max(current.terminal.z, current.display.z) + 1;
      return { ...current, [id]: { ...current[id], open: true, z: top } };
    });
  }

  function toggleDock(id: WinId) {
    if (!frames[id].open || focus !== id) raise(id);
    else setFrames((current) => ({ ...current, [id]: { ...current[id], open: false } }));
  }

  function drag(id: WinId, event: ReactPointerEvent<HTMLElement>) {
    if (event.button !== 0 || frames[id].max) return;
    event.preventDefault();
    const bar = event.currentTarget;
    const frame = frames[id];
    const origin = { x: event.clientX, y: event.clientY, left: frame.x, top: frame.y };
    const bounds = workspace.current?.getBoundingClientRect();
    bar.setPointerCapture(event.pointerId);
    const move = (next: PointerEvent) => {
      const x = Math.max(0, origin.left + next.clientX - origin.x);
      const y = Math.max(0, origin.top + next.clientY - origin.y);
      const maxX = Math.max(0, (bounds?.width ?? 0) - 120);
      const maxY = Math.max(0, (bounds?.height ?? 0) - 40);
      setFrames((current) => ({ ...current, [id]: { ...current[id], x: Math.min(x, maxX), y: Math.min(y, maxY) } }));
    };
    const stop = () => {
      bar.removeEventListener('pointermove', move);
      bar.removeEventListener('pointerup', stop);
    };
    bar.addEventListener('pointermove', move);
    bar.addEventListener('pointerup', stop);
    raise(id);
  }

  const send = (input: DisplayInput) => connection?.send({ type: 'display-input', input });
  const mouseButtons = sdk && [sdk.BTN_LEFT, sdk.BTN_MIDDLE, sdk.BTN_RIGHT];
  function key(event: KeyboardEvent<HTMLCanvasElement>) {
    const code = sdk?.domCodeToLinux(event.code);
    if (!code) return;
    event.preventDefault();
    send({ action: 'key', code, down: event.type === 'keydown' });
  }
  function button(event: MouseEvent<HTMLCanvasElement>) {
    if (event.type === 'mousedown') event.currentTarget.focus();
    const code = mouseButtons?.[event.button];
    if (code) send({ action: 'button', code, down: event.type === 'mousedown' });
  }

  const hardware = vm.hardware;
  const status = notice || (vm.phase === 'starting' ? 'Starting…' : vmPhaseLabels[vm.phase]);
  const displayNote = !vm.hardware?.display ? 'Enable the framebuffer under Display.' : 'Waiting for the guest to draw.';

  return (
    <main className="relative flex h-dvh flex-col overflow-hidden text-white" style={{ background: 'radial-gradient(130% 90% at 50% -10%, #171717 0%, #070707 55%, #000 100%)' }}>
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 opacity-[0.07]" style={{ background: 'url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 32 32\' fill=\'none\' stroke=\'%23fff\' stroke-linecap=\'round\'%3E%3Crect x=\'.5\' y=\'.5\' width=\'31\' height=\'31\' rx=\'7.5\' stroke-opacity=\'.7\'/%3E%3Cpath d=\'M9 11l5.5 5L9 21M16.5 21.5H23\' stroke-width=\'2.4\'/%3E%3C/svg%3E") center / 112px no-repeat' }} />
      <header className="relative z-30 flex h-[30px] shrink-0 items-center justify-between px-3 text-[13px]" style={{ textShadow: '0 1px 2px rgb(0 0 0 / 60%)' }}>
        <p className="min-w-0 truncate font-semibold">{name}</p>
        <p className="flex items-center gap-3 rounded-lg bg-black/25 px-2.5 py-0.5 text-white/80 backdrop-blur-md">
          <span>{status}</span>
          {hardware && running && <span className="font-mono text-[11px]">{hardware.cpus} vCPU · {formatRam(hardware.memoryMiB)}</span>}
          <time dateTime={clock.toISOString()}>{clock.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>
        </p>
      </header>
      <section ref={workspace} className="relative min-h-0 flex-1">
        {(['terminal', 'display'] as const).map((id) => {
          const frame = frames[id];
          if (!frame.open) return null;
          const title = id === 'terminal' ? 'Terminal' : 'Display';
          return (
            <article key={id} className="absolute flex flex-col overflow-hidden rounded-[9px] border border-white/10 bg-black shadow-2xl"
              style={frame.max ? { inset: 8, zIndex: frame.z } : { left: frame.x, top: frame.y, width: frame.w, height: frame.h, zIndex: frame.z }}
              onPointerDown={() => raise(id)}>
              <header className={`flex h-[34px] shrink-0 items-center gap-2 border-b border-white/10 px-2 text-[13px] ${focus === id ? 'bg-white/10 text-white' : 'bg-white/5 text-white/70'}`}
                onPointerDown={(event) => drag(id, event)} onDoubleClick={() => setFrames((current) => ({ ...current, [id]: { ...current[id], max: !current[id].max } }))}>
                <span className="size-3 rounded-full bg-white/30" aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{title}</span>
                <button type="button" className="px-1 text-white/70 hover:text-white" aria-label={`Minimize ${title}`} onClick={() => setFrames((current) => ({ ...current, [id]: { ...current[id], open: false } }))}>–</button>
                <button type="button" className="px-1 text-white/70 hover:text-white" aria-label={`Maximize ${title}`} onClick={() => setFrames((current) => ({ ...current, [id]: { ...current[id], max: !current[id].max } }))}>□</button>
              </header>
              <div className="min-h-0 flex-1 bg-black">
                {id === 'terminal' ? (
                  running ? <div ref={terminalHost} className="h-full p-2" aria-label="Guest kernel console" /> : <PageNotice message={notice || (vm.phase === 'starting' ? 'Starting…' : 'Start the VM to use its console.')} error={!!notice} />
                ) : (
                  <>
                    <canvas aria-label="Guest screen" ref={canvas} tabIndex={0} className={painted ? 'h-full w-full object-contain' : 'hidden'}
                      onBlur={() => send({ action: 'release' })} onKeyDown={key} onKeyUp={key}
                      onMouseMove={(event) => {
                        const bounds = event.currentTarget.getBoundingClientRect();
                        send({ action: 'move', x: (event.clientX - bounds.left) / bounds.width, y: (event.clientY - bounds.top) / bounds.height, dx: event.movementX, dy: event.movementY });
                      }}
                      onMouseDown={button} onMouseUp={button} onMouseLeave={() => send({ action: 'release' })}
                      onWheel={(event) => send({ action: 'wheel', clicks: -Math.sign(event.deltaY) })}
                      onContextMenu={(event) => event.preventDefault()} />
                    {!painted && <PageNotice message={notice || displayNote} error={!!notice} />}
                  </>
                )}
              </div>
            </article>
          );
        })}
      </section>
      <footer className="relative z-30 flex h-[60px] shrink-0 items-end justify-center pb-2">
        <div className="flex items-end gap-2 rounded-2xl border border-white/15 bg-black/40 px-2 py-1.5 shadow-lg backdrop-blur-xl">
          {([['terminal', 'Terminal', Terminal], ['display', 'Display', Monitor]] as const).map(([id, label, Icon]) => (
            <button key={id} type="button" aria-label={label} title={label} onClick={() => toggleDock(id)}
              className={`relative grid size-10 place-items-center rounded-xl ${frames[id].open && focus === id ? 'bg-white/15' : 'hover:bg-white/10'}`}>
              <Icon className="size-5" aria-hidden="true" />
              <span className={`absolute bottom-0.5 size-1 rounded-full ${frames[id].open ? 'bg-white' : 'bg-transparent'}`} />
            </button>
          ))}
        </div>
      </footer>
    </main>
  );
}

const vmId = vmPageId();
createRoot(document.getElementById('root')!).render(vmId
  ? <Session vmId={vmId} />
  : <PageNotice error message="Open a virtual machine from the VM manager." />);
