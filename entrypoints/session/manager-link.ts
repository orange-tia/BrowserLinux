import { vmPageId } from '@/lib/vm-route';
import type { VmState } from '@/lib/vm-protocol';

// Desktop-runtime machines own their kernel here, the upstream way. This link
// mirrors the machine's state to the manager and runs the power actions the
// manager's buttons send. Bridged machines never load this module. The state
// is read off window.KW (set by the vendored page) without importing the
// vendored tree, which the app's TypeScript program excludes.

const vmId = vmPageId();
if (vmId && new URLSearchParams(location.search).get('runtime') === 'desktop') {
  const channel = new BroadcastChannel('browserlinux-desktop');
  const KW = () => (window as unknown as { KW?: { ui?: { state(): string; suspend(): void; reboot(): void; toast(m: string): void }; vm?: { stop?(): Promise<unknown> } } }).KW;
  let last: VmState['phase'] | undefined;

  const phase = (): VmState['phase'] => {
    const state = KW()?.ui?.state();
    if (state === 'running') return 'running';
    if (state === 'error') return 'failed';
    if (state === 'halted') return 'stopped';
    return 'starting';
  };

  const report = () => {
    const next = phase();
    if (next !== last) {
      last = next;
      const errors = (KW() as unknown as { errors?: { message: string }[] })?.errors;
      const error = KW()?.ui?.state() === 'error' ? errors?.at(-1)?.message : undefined;
      channel.postMessage({ vmId, phase: next, ...(error ? { error } : {}) });
    }
  };

  const timer = window.setInterval(report, 1000);
  report();

  channel.onmessage = (event: MessageEvent) => {
    const message = event.data as { vmId?: string; action?: string };
    if (message?.vmId !== vmId) return;
    const ui = KW()?.ui;
    if (message.action === 'suspend') ui?.suspend();
    else if (message.action === 'reboot') ui?.reboot();
    else if (message.action === 'poweroff') void KW()?.vm?.stop?.().catch(() => ui?.toast('The machine did not stop; power it off from its console'));
  };

  window.addEventListener('beforeunload', () => window.clearInterval(timer));
}
