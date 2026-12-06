import { useState } from 'react';
import { Monitor, Pause, Play, Power, RotateCw, SlidersHorizontal, Terminal } from 'lucide-react';
import { browser } from 'wxt/browser';
import { Button } from '@/components/ui/button';
import { useVmAction } from '@/lib/use-vm-action';
import type { VmRecord } from '@/lib/vm-catalog';
import type { VmConnection } from '@/lib/vm-client';
import { errorMessage, type VmControlAction, type VmState } from '@/lib/vm-protocol';
import { sessionPageUrl, vmPageUrl, type VmPage } from '@/lib/vm-route';
import { networkModeLabels, tailnetEnabled, tailnetLoginUrl } from '@/lib/vm-settings';

function networkStatus({ network, tailscale }: VmState) {
  if (!network || !tailnetEnabled(network)) return network?.mode === 'wisp' ? 'Wisp' : networkModeLabels[network?.mode ?? 'offline'];
  if (tailscale?.state === 'needs-login') return 'Sign-in required';
  if (tailscale?.state === 'needs-machine-auth') return `Approve ${network.hostname} in Tailscale Machines.`;
  if (tailscale?.exitNode?.usable) return `Exit node · ${tailscale.exitNode.peer?.name ?? network.exitNode}`;
  if (tailscale?.state === 'running') return network.exitNode ? 'Exit node unavailable' : 'Tailnet connected';
  return 'Connecting to Tailscale…';
}

export function VmControls({ machine, state, connection }: {
  machine: VmRecord;
  state: VmState;
  connection?: VmConnection;
}) {
  const [message, setMessage] = useState('');
  const { busy, perform } = useVmAction(({ text }) => setMessage(text));
  const { phase } = state;
  const running = phase === 'running';
  const canStart = phase === 'stopped' || phase === 'failed' || phase === 'suspended';
  const blocked = !connection || busy;
  const loginUrl = tailnetLoginUrl(state.tailscale?.authURL, state.network?.controlUrl);
  const showRunning = running && !machine.deleting;
  const showNetwork = !machine.deleting && state.network && (running || phase === 'starting');
  const error = message || state.error || (showNetwork ? state.tailscale?.error : undefined);
  const notice = error || state.diskNotice || state.identityNotice;

  function open(page: VmPage) {
    void browser.tabs.create({ url: vmPageUrl(page, machine.id) }).catch((failure: unknown) => setMessage(errorMessage(failure)));
  }

  function control(action: VmControlAction) {
    if (!connection) return;
    void perform(async () => {
      setMessage('');
      await connection.request({ type: 'vm-control', vmId: machine.id, action });
    });
  }

  return (
    <div className="grid gap-2 border-t px-3 py-2.5">
      {notice && <p role="alert" className={`text-xs leading-relaxed wrap-anywhere ${error ? 'text-destructive' : 'text-warning'}`}>{notice}</p>}
      {showRunning && state.settingsChanged && <p role="status" className="text-xs text-warning">Reboot to apply saved settings.</p>}
      <div className="grid grid-cols-3 gap-1.5 [&>button]:h-8">
        {!machine.deleting && canStart && <Button type="button" size="xs" disabled={blocked} onClick={() => void perform(async () => {
          if (!connection) return;
          await connection.request({ type: 'vm-control', vmId: machine.id, action: 'start' });
          await browser.tabs.create({ url: sessionPageUrl(machine.id, machine, true) });
        })}>
          <Play aria-hidden="true" />{phase === 'suspended' ? 'Resume' : 'Start'}
        </Button>}
        {showRunning && <>
          <Button type="button" size="xs" variant="outline" onClick={() => void browser.tabs.create({ url: sessionPageUrl(machine.id, machine) }).catch((failure: unknown) => setMessage(errorMessage(failure)))}><Monitor aria-hidden="true" />Desktop</Button>
          <Button type="button" size="xs" variant="outline" onClick={() => open('/console.html')}><Terminal aria-hidden="true" />Console</Button>
          <Button type="button" size="xs" variant="outline" disabled={!state.hardware?.display} title={state.hardware?.display ? undefined : 'Enable the virtual screen under Display'} onClick={() => open('/display.html')}>
            <Monitor aria-hidden="true" />Display
          </Button>
        </>}
        <Button type="button" size="xs" variant="outline" onClick={() => open('/machine.html')}>
          <SlidersHorizontal aria-hidden="true" />Configure
        </Button>
        {showRunning && <>
          <Button type="button" size="xs" disabled={blocked} onClick={() => control('reboot')}><RotateCw aria-hidden="true" />Reboot</Button>
          <Button type="button" size="xs" variant="warning" disabled={blocked} onClick={() => control('suspend')}><Pause aria-hidden="true" />Suspend</Button>
          <Button type="button" size="xs" variant="destructive-outline" disabled={blocked} onClick={() => control('stop')}><Power aria-hidden="true" />Poweroff</Button>
        </>}
      </div>
      {machine.deleting && <p role="status" className="text-xs text-muted-foreground">Open Configure to finish removing this VM.</p>}
      {showNetwork && (
        <div className="flex flex-wrap items-baseline justify-between gap-1 border-t pt-2 text-xs text-muted-foreground">
          <span>Network</span><span className="min-w-0 wrap-anywhere">{networkStatus(state)}</span>
          {loginUrl && <Button asChild variant="link" size="sm" className="h-auto basis-full justify-start px-0">
            <a href={loginUrl} target="_blank" rel="noreferrer">Sign in to Tailscale</a>
          </Button>}
        </div>
      )}
    </div>
  );
}
