import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { ArrowUpRight, ChevronDown, CircleAlert, Plus, Search, Server, Settings } from 'lucide-react';
import { Collapsible } from 'radix-ui';
import { browser } from 'wxt/browser';
import { BrandLogo } from '@/components/brand-logo';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FlickeringGrid } from '@/components/ui/flickering-grid';
import { Input } from '@/components/ui/input';
import { VmStatus } from '@/components/vm-status';
import { browserLinuxRepository } from '@/lib/browserlinux';
import { desktopApp, isDesktop, type DesktopView } from '@/lib/is-desktop';
import { Options } from '@/entrypoints/options/main';
import { DistrosView } from './distros-view';
import { useExtensionTheme, useGlobalPreferences, useVmCatalog } from '@/lib/use-settings';
import { errorMessage, type VmState } from '@/lib/vm-protocol';
import { formatRam, vmImageLabel } from '@/lib/vm-settings';
import { useVmView } from '@/lib/use-vm-view';
import { VmControls } from './vm-controls';
import '@/styles/global.css';

const checking: VmState = { phase: 'idle' };
const version = `v${browser.runtime.getManifest().version}`;
const releaseUrl = `${browserLinuxRepository}/releases/tag/${version}`;

function SidePanel({ wide = false }: { wide?: boolean }) {
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<Record<string, VmState>>({});
  const [message, setMessage] = useState('');
  const resultsRef = useRef<HTMLDivElement>(null);
  const { catalog, error } = useVmCatalog();
  const preferences = useGlobalPreferences();
  const { connection, error: hostError } = useVmView('manager', (event) => {
    if (event.type === 'machine-state') setStatus((current) => ({ ...current, [event.vmId]: event.state }));
    if (event.type === 'error') setMessage(event.message);
  });
  const machines = catalog?.machines ?? [];
  const search = query.trim().toLocaleLowerCase();
  const visible = machines.filter(({ name }) => name.toLocaleLowerCase().includes(search));
  let running = 0;
  let suspended = 0;
  for (const { id, deleting } of machines) {
    if (deleting) continue;
    const phase = status[id]?.phase;
    if (phase === 'running') running++;
    if (phase === 'suspended') suspended++;
  }
  const notice = error || hostError || message;
  useExtensionTheme(preferences.appearance.theme);

  function report(failure: unknown) { setMessage(errorMessage(failure)); }
  const frame = wide ? undefined : 'mx-auto max-w-xl';

  return (
    <main className="flex h-dvh min-w-0 flex-col">
      {!wide && <header className="shrink-0 border-b bg-background px-4 py-2.5">
        <div className="mx-auto flex max-w-xl items-center justify-between gap-3">
          <BrandLogo label="BrowserLinux" className="size-10" />
          <Button type="button" variant="outline" size="icon" aria-label="Settings" title="Settings"
            onClick={() => void browser.runtime.openOptionsPage().catch(report)}>
            <Settings className="size-4.5" aria-hidden="true" />
          </Button>
        </div>
      </header>}

      <section className="flex min-h-0 flex-1 flex-col" aria-labelledby="machine-list-title">
        <div className="shrink-0 px-4 pt-4 pb-3">
          <div className={frame}>
            <Button type="button" className="group relative isolate grid h-auto min-h-21 w-full grid-cols-[auto_minmax(0,1fr)_auto] gap-3 overflow-hidden rounded-xl px-3.5 py-3.5 text-left"
              onClick={() => void browser.tabs.create({ url: browser.runtime.getURL('/machine.html') }).catch(report)}>
              <FlickeringGrid className="-z-10 text-primary-foreground" maxOpacity={0.24} />
              <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-primary-foreground/10">
                <Plus className="size-5" aria-hidden="true" />
              </span>
              <span className="min-w-0 whitespace-normal">
                <span className="block text-base leading-tight font-semibold">Create VM</span>
                <span className="mt-1 block text-xs leading-snug font-normal text-primary-foreground/90">Set up a new Linux machine</span>
              </span>
              <ArrowUpRight aria-hidden="true" className="self-start motion-safe:transition-transform motion-safe:group-hover:translate-x-0.5 motion-safe:group-hover:-translate-y-0.5" />
            </Button>

            <h1 id="machine-list-title" className="mt-6 mb-2.5 text-sm leading-none font-semibold">Virtual Machines</h1>
            <div className="group relative">
              <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground group-focus-within:text-primary" />
              <Input type="search" aria-label="Search virtual machines" placeholder="Search virtual machines" value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  resultsRef.current?.scrollTo(0, 0);
                }} className="bg-surface pl-9 text-sm" />
            </div>
          </div>
        </div>
        <div ref={resultsRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
          <div className={frame}>
            {notice && <Alert variant="destructive" className="mb-3">
              <CircleAlert aria-hidden="true" /><AlertDescription className="wrap-anywhere">{notice}</AlertDescription>
            </Alert>}
            {!catalog && !error && <p className="py-2 text-sm text-muted-foreground" role="status">Loading virtual machines…</p>}
            {catalog && !visible.length && (
              <Card className="items-center gap-2 border-dashed bg-surface px-4 py-7 text-center shadow-none">
                {search ? <Search className="size-5 text-muted-foreground" aria-hidden="true" /> : <Server className="size-5 text-primary" aria-hidden="true" />}
                <p className="text-sm font-medium">{search ? 'No matching virtual machines' : 'No virtual machines yet'}</p>
                <p className="text-xs text-muted-foreground">{search ? 'Try a different machine name.' : 'Choose a Linux image to create your first VM.'}</p>
              </Card>
            )}
            {visible.length > 0 && <ul aria-labelledby="machine-list-title" className="grid gap-3">
              {visible.map((machine) => {
                const state = status[machine.id] ?? checking;
                const allocation = state.phase === 'running' ? state.hardware : undefined;
                const cpus = allocation?.cpus ?? machine.settings.cpu.cores;
                const ram = allocation?.memoryMiB ?? machine.settings.memory.mib;
                const imageName = vmImageLabel(allocation?.boot ?? machine.settings.boot);
                const title = 'machine-' + machine.id;
                return (
                  <li key={machine.id} className="min-w-0">
                    <Collapsible.Root asChild>
                      <Card role="group" aria-labelledby={title} className="gap-0 bg-surface py-0 shadow-none">
                        <div className="relative flex items-center gap-2 px-3 py-3" title={machine.name}>
                          <div className="min-w-0 flex-1">
                            <h2 id={title} className="truncate text-sm leading-tight font-semibold">{machine.name}</h2>
                            <div className="mt-0.5 flex flex-wrap items-baseline gap-x-2 text-[11px] text-muted-foreground">
                              <p>{imageName}</p>
                              <p className="font-mono">{cpus} {cpus === 1 ? 'vCPU' : 'vCPUs'} · {formatRam(ram)}</p>
                            </div>
                          </div>
                          <VmStatus phase={state.phase} deleting={machine.deleting} />
                          <Collapsible.Trigger asChild>
                            <Button type="button" variant="ghost" size="icon-sm" aria-label={`${machine.name} controls`}
                              className="group -mr-1 text-muted-foreground after:absolute after:inset-0 hover:bg-muted">
                              <ChevronDown aria-hidden="true" className="motion-safe:transition-transform group-data-[state=open]:rotate-180" />
                            </Button>
                          </Collapsible.Trigger>
                        </div>
                        {/* Keep pending actions and their messages when the card is collapsed. */}
                        <Collapsible.Content forceMount className="data-[state=closed]:hidden">
                          <VmControls machine={machine} state={state} connection={connection} />
                        </Collapsible.Content>
                      </Card>
                    </Collapsible.Root>
                  </li>
                );
              })}
            </ul>}
          </div>
        </div>
      </section>

      <footer className="shrink-0 border-t bg-background px-4 py-2.5">
        <div className={wide ? 'flex items-center justify-between gap-3 text-xs text-muted-foreground' : 'mx-auto flex max-w-xl items-center justify-between gap-3 text-xs text-muted-foreground'}>
          <p role="status" className="tabular-nums">
            {machines.length} {machines.length === 1 ? 'VM' : 'VMs'} · {running} running · {suspended} suspended
          </p>
          <Button asChild size="xs" variant="link" className="h-auto p-0 font-mono text-muted-foreground underline underline-offset-4 hover:text-foreground">
            <a href={releaseUrl} target="_blank" rel="noreferrer" aria-label={`BrowserLinux ${version} release`}>{version}</a>
          </Button>
        </div>
      </footer>
    </main>
  );
}

type ShellView = DesktopView | 'distros';

function PanelButton({ pressed, children, className, ...props }: ComponentProps<'button'> & { pressed?: boolean }) {
  return (
    <button type="button" aria-pressed={pressed} className={`inline-flex h-9 items-center gap-2 rounded-md px-3 text-sm text-white/90 hover:bg-white/10 ${pressed ? 'bg-[#3daee9]/30 text-white ring-1 ring-[#3daee9]/70' : ''} ${className ?? ''}`} {...props}>
      {children}
    </button>
  );
}

function DesktopShell() {
  const [view, setView] = useState<ShellView>(() => location.hash === '#settings' ? 'settings' : location.hash === '#distros' ? 'distros' : 'machines');
  const [launcher, setLauncher] = useState(false);
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => desktopApp()?.onNavigate?.((next) => setView(next)), []);
  useEffect(() => {
    const timer = setInterval(() => setClock(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  function show(next: ShellView) {
    setView(next);
    setLauncher(false);
    const url = new URL(location.href);
    url.hash = next === 'machines' ? '' : next;
    history.replaceState(null, '', url);
  }
  const time = clock.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const date = clock.toLocaleDateString([], { month: 'numeric', day: 'numeric', year: 'numeric' });
  return (
    <div className="relative flex h-dvh flex-col bg-[radial-gradient(circle_at_top,#1e4d6b,#0b1c2c_55%,#071018)] text-white">
      <div className="min-h-0 flex-1 p-3 pb-2">
        <section className="flex h-full flex-col overflow-hidden rounded-lg border border-white/15 bg-background text-foreground shadow-2xl">
          <header className="flex h-9 shrink-0 items-center gap-2 border-b bg-zinc-900 px-2 text-xs text-zinc-100">
            <span className="size-2.5 rounded-full bg-[#3daee9]" aria-hidden="true" />
            <span className="font-medium">{view === 'distros' ? 'Distros' : view === 'settings' ? 'Settings' : 'Machines'}</span>
            <span className="text-zinc-400">Plasma desktop</span>
          </header>
          <div className="min-h-0 flex-1">
            {view === 'settings' ? <Options embedded /> : view === 'distros' ? <DistrosView onCreated={() => show('machines')} /> : <SidePanel wide />}
          </div>
        </section>
      </div>
      {launcher && <div className="absolute bottom-16 left-2 z-20 w-72 rounded-lg border border-white/10 bg-zinc-950/95 p-2 text-zinc-100 shadow-2xl backdrop-blur">
        <p className="px-2 py-1.5 text-xs font-semibold text-zinc-400">Applications</p>
        <div className="grid gap-0.5">
          <PanelButton className="w-full justify-start" onClick={() => show('machines')}><Server aria-hidden="true" />Machines</PanelButton>
          <PanelButton className="w-full justify-start" onClick={() => show('distros')}><Search aria-hidden="true" />Distros</PanelButton>
          <PanelButton className="w-full justify-start" onClick={() => show('settings')}><Settings aria-hidden="true" />Settings</PanelButton>
        </div>
        <p className="px-2 pt-2 text-xs text-zinc-500">Kali and the other unpublished distros stay listed until unkernel ships images.</p>
      </div>}
      <footer className="flex h-12 shrink-0 items-center gap-1 border-t border-white/10 bg-[#1b1e20]/90 px-1.5 backdrop-blur" aria-label="Panel">
        <PanelButton pressed={launcher} className="px-2" aria-expanded={launcher} aria-label="Application Launcher" onClick={() => setLauncher((open) => !open)}>
          <BrandLogo className="size-6 bg-transparent" />
        </PanelButton>
        <span className="mx-1 h-6 w-px bg-white/15" aria-hidden="true" />
        <PanelButton pressed={view === 'machines'} onClick={() => show('machines')}><Server aria-hidden="true" />Machines</PanelButton>
        <PanelButton pressed={view === 'distros'} onClick={() => show('distros')}><Search aria-hidden="true" />Distros</PanelButton>
        <PanelButton pressed={view === 'settings'} onClick={() => show('settings')}><Settings aria-hidden="true" />Settings</PanelButton>
        <div className="ml-auto flex items-center gap-2 pr-2 text-xs text-white/85">
          <span className="rounded-full bg-[#3daee9]/25 px-2 py-1 text-[#9bd6f5] ring-1 ring-[#3daee9]/40">Running</span>
          <span className="text-right leading-tight">
            <span className="block">{time}</span>
            <span className="block text-white/60">{date}</span>
          </span>
        </div>
      </footer>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(isDesktop() ? <DesktopShell /> : <SidePanel />);
