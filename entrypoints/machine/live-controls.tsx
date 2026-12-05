import { useState } from 'react';
import { browser } from 'wxt/browser';
import { ConfirmAction } from '@/components/confirm-action';
import { SettingsGroup } from '@/components/settings-controls';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { SettingsSection } from '@/components/vm-settings-fields';
import type { BootSettings } from '@/lib/boot-library';
import { unkernelReleaseUrl } from '@/lib/unkernel-release';
import { isDesktop } from '@/lib/is-desktop';
import { useVmAction } from '@/lib/use-vm-action';
import { vmPageUrl } from '@/lib/vm-route';
import { tailnetLoginUrl, vmImageLabel, type VmSettings } from '@/lib/vm-settings';
import { Actions, type LiveControlProps } from './control-actions';
import { PeripheralControls } from './peripheral-controls';
import { StorageControls } from './storage-controls';

type VmControlProps = LiveControlProps & { vmId: string };

function GuestPackages({ connection, vm, report }: LiveControlProps) {
  const { busy, perform } = useVmAction(report);
  const debian = vm.hardware?.boot.image === 'debian';
  const online = !!vm.network?.mode && vm.network.mode !== 'offline';
  if (vm.phase !== 'running' || !debian || !online) return null;
  return (
    <SettingsGroup title="Debian packages">
      <div className="grid gap-2 px-4 py-3.5 sm:px-5">
        <p className="text-xs leading-relaxed text-muted-foreground">Install software inside this Debian machine. KDE Plasma is the desktop. Kali tools come from Debian packages, not a Kali image.</p>
        {vm.taskNotice && <p role="status" className="text-xs leading-relaxed wrap-anywhere text-muted-foreground">{vm.taskNotice}</p>}
      </div>
      <Actions>
        <Button type="button" size="sm" variant="outline" disabled={!connection || busy} onClick={() => void perform(async () => { await connection?.request({ type: 'guest-install', set: 'plasma' }); })}>Install KDE Plasma</Button>
        <Button type="button" size="sm" variant="outline" disabled={!connection || busy} onClick={() => void perform(async () => { await connection?.request({ type: 'guest-install', set: 'kali-tools' }); })}>Install Kali tools</Button>
      </Actions>
    </SettingsGroup>
  );
}

function NetworkControls({ connection, vm, vmId, report }: VmControlProps) {
  const [port, setPort] = useState(8000);
  const { busy, perform } = useVmAction(report);
  const url = tailnetLoginUrl(vm.tailscale?.authURL, vm.network?.controlUrl);
  return (
    <>
      {vm.tailscale && (
        <SettingsGroup title="Tailnet status">
          <Actions>
            <span className="mr-auto text-sm text-muted-foreground">{vm.tailscale.state.replaceAll('-', ' ')}</span>
            {url && <Button asChild variant="outline" size="sm"><a href={url} target="_blank" rel="noreferrer">Sign in to Tailscale</a></Button>}
            <ConfirmAction
              trigger={<Button type="button" size="sm" variant="outline" disabled={busy || vm.tailscale.state !== 'running'}>Sign out</Button>}
              title="Sign out of Tailscale?"
              description="The VM will disconnect from its tailnet and exit node."
              confirmLabel="Sign out"
              onConfirm={() => void perform(async () => { await connection?.request({ type: 'tailscale-logout' }); })}
            />
          </Actions>
        </SettingsGroup>
      )}
      <GuestPackages connection={connection} vm={vm} report={report} />
      <SettingsGroup title="Guest web server">
        <div className="grid gap-2 px-4 py-3.5 sm:px-5">
          <p className="text-xs leading-relaxed text-muted-foreground">Preview a web server running inside the VM.</p>
          <div className="flex items-center gap-2">
            <Input aria-label="Guest server port" type="number" min={1} max={65535} value={Number.isNaN(port) ? '' : port} className="max-w-27 font-mono" onChange={(event) => setPort(event.target.valueAsNumber)} />
            <Button type="button" variant="outline" disabled={!Number.isInteger(port) || port < 1 || port > 65535}
              onClick={() => void browser.tabs.create({ url: vmPageUrl('/preview.html', vmId, { port: String(port) }) })}>Open preview</Button>
          </div>
        </div>
      </SettingsGroup>
    </>
  );
}

function MediaControls({ connection, vm, report }: LiveControlProps) {
  const { busy, perform } = useVmAction(report);
  function request(kind: 'audio' | 'video') {
    void perform(async () => {
      const stream = await navigator.mediaDevices.getUserMedia({ [kind]: true });
      stream.getTracks().forEach((track) => track.stop());
      await connection?.request({ type: 'audio-resume' }).catch(() => {});
    }, kind === 'audio' ? 'Microphone authorization updated.' : 'Camera authorization updated.');
  }
  return (
    <SettingsGroup title={isDesktop() ? 'Device access' : 'Chrome device access'}>
      <Actions>
        <Button type="button" variant="outline" size="sm" disabled={busy || !navigator.mediaDevices} onClick={() => request('audio')}>Allow microphone</Button>
        <Button type="button" variant="outline" size="sm" disabled={busy || !navigator.mediaDevices} onClick={() => request('video')}>Allow camera</Button>
        <Button type="button" variant="outline" size="sm" disabled={busy || !connection || vm.phase !== 'running' || !vm.hardware?.audio} onClick={() => void perform(async () => { await connection?.request({ type: 'audio-resume' }); })}>Resume audio</Button>
      </Actions>
    </SettingsGroup>
  );
}

function SessionControls({ connection, vm, vmId, report }: VmControlProps) {
  const { busy, perform } = useVmAction(report);
  return (
    <SettingsGroup title="Saved session">
      <Actions>
        <Button type="button" variant="warning" size="sm" disabled={!connection || busy || vm.phase !== 'running'} onClick={() => void perform(async () => {
          await connection?.request({ type: 'vm-control', vmId, action: 'suspend' });
        }, 'Session saved.')}>Suspend now</Button>
        <Button type="button" size="sm" disabled={!connection || busy || vm.phase !== 'suspended'}
          onClick={() => void perform(async () => { await connection?.request({ type: 'vm-control', vmId, action: 'start' }); })}>Resume session</Button>
        <ConfirmAction
          trigger={<Button type="button" size="sm" variant="outline" disabled={!connection || busy || vm.phase !== 'suspended'}>Discard session</Button>}
          title="Discard the saved session?"
          description="Saved memory and running processes will be lost. Disk files will be kept."
          confirmLabel="Discard session"
          onConfirm={() => void perform(async () => { await connection?.request({ type: 'vm-discard-session' }); }, 'Saved session discarded.')}
        />
      </Actions>
      <p className="px-4 py-3 text-xs leading-relaxed text-muted-foreground sm:px-5">Resume restores guest memory and running processes. The VM reconnects to the network after resuming.</p>
    </SettingsGroup>
  );
}

function Diagnostics({ connection, vm, vmId, boot, report }: VmControlProps & { boot: BootSettings }) {
  const [data, setData] = useState<{ log: string; cmdline?: string }>();
  const { busy, perform } = useVmAction(report);
  const transport = vm.phase === 'running' ? vm.hardware?.transport : undefined;
  return (
    <>
      <SettingsGroup title="Guest system">
        <dl className="grid gap-3 px-4 py-4 text-sm sm:px-5">
          <div className="flex justify-between gap-4"><dt>Image</dt><dd className="text-muted-foreground">{vmImageLabel(boot)} · ARM64</dd></div>
          <div className="flex flex-wrap justify-between gap-4"><dt>Kernel</dt><dd><Button asChild variant="link" size="sm" className="h-auto p-0"><a href={unkernelReleaseUrl(boot.kernel)} target="_blank" rel="noreferrer">Unkernel {boot.kernel}</a></Button></dd></div>
          <div className="flex justify-between gap-4"><dt>Transport</dt><dd className="text-muted-foreground">{transport ?? 'VM stopped'}</dd></div>
        </dl>
      </SettingsGroup>
      <SettingsGroup title="Kernel diagnostics">
        <Actions>
          <Button type="button" variant="outline" size="sm" disabled={!connection || busy} onClick={() => void perform(async () => {
            if (connection) setData(await connection.request({ type: 'diagnostics' }));
          })}>Read log</Button>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void perform(() => browser.tabs.create({ url: vmPageUrl('/console.html', vmId) }))}>Open console</Button>
          {data?.log && <Button type="button" variant="outline" size="sm" onClick={() => void perform(() => navigator.clipboard.writeText(data.log), 'Copied the kernel log.')}>Copy log</Button>}
        </Actions>
        {data && <pre className="max-h-96 overflow-auto p-4 font-mono text-xs wrap-anywhere whitespace-pre-wrap text-muted-foreground sm:px-5">{data.cmdline && data.cmdline + '\n\n'}{data.log.trim() || 'The VM has no log yet.'}</pre>}
      </SettingsGroup>
    </>
  );
}

export function LiveControls({ section, settings, vmName, boot, vm, ...props }: VmControlProps & {
  section: SettingsSection;
  settings: VmSettings;
  vmName: string;
  boot: BootSettings;
}) {
  switch (section) {
    case 'general': return <Diagnostics boot={boot} vm={vm} {...props} />;
    case 'storage': return <StorageControls vmName={vmName} vm={vm} {...props} />;
    case 'serial': case 'usb': case 'bluetooth': return <PeripheralControls key={section} kind={section} settings={settings} vm={vm} {...props} />;
    case 'network': return <NetworkControls vm={vm} {...props} />;
    case 'packages': return vm.taskNotice ? (
      <SettingsGroup title="Install status">
        <p role="status" className="px-4 py-3.5 text-xs leading-relaxed wrap-anywhere text-muted-foreground sm:px-5">{vm.taskNotice}</p>
      </SettingsGroup>
    ) : null;
    case 'sound': return <MediaControls vm={vm} {...props} />;
    case 'session': return <SessionControls vm={vm} {...props} />;
    case 'display': return (
      <SettingsGroup title="Guest screen">
        <Actions><Button type="button" variant="outline" size="sm" onClick={() => void browser.tabs.create({ url: vmPageUrl('/display.html', props.vmId) })}>Open display</Button></Actions>
      </SettingsGroup>
    );
    default: return null;
  }
}
