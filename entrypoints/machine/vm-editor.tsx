import { useEffect, useState, type FormEvent } from 'react';
import { Play, Power, RotateCw } from 'lucide-react';
import { browser } from 'wxt/browser';
import { BrandLogo } from '@/components/brand-logo';
import { OpenVmManagerButton } from '@/components/open-vm-manager-button';
import { SettingRow, SettingsAlert, SettingsGroup, SettingsMenuButton } from '@/components/settings-controls';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from '@/components/ui/native-select';
import { VmStatus } from '@/components/vm-status';
import { settingsMenu, VmSettingsFields, type SettingsSection } from '@/components/vm-settings-fields';
import { useHostResources } from '@/lib/use-host-resources';
import { saveVm, vmNameLength, type VmRecord } from '@/lib/vm-catalog';
import { useVmAction, type Feedback } from '@/lib/use-vm-action';
import { useVmView } from '@/lib/use-vm-view';
import { cn } from '@/lib/utils';
import { errorMessage, type VmControlAction, type VmState } from '@/lib/vm-protocol';
import { sessionPageUrl } from '@/lib/vm-route';
import { allowLoginServer, formatRam, prepareVmSettings, vmImageLabel, VmSettingsError } from '@/lib/vm-settings';
import { LiveControls } from './live-controls';
import { registerBluetoothBridge } from './bluetooth-picker';
import { VmRemoval } from './vm-removal';

const settingsSections = settingsMenu.flatMap(({ sections }) => sections);

type VmDraft = Pick<VmRecord, 'name' | 'settings'> & { original: VmRecord };

export function VmEditor({ machine }: { machine: VmRecord }) {
  const [category, setCategory] = useState<SettingsSection>(() => settingsSections.find(({ id }) => '#' + id === location.hash)?.id ?? 'general');
  const section = machine.deleting ? 'general' : category;
  const [draft, setDraft] = useState<VmDraft>();
  const { name, settings } = draft ?? machine;
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>();
  const [vm, setVm] = useState<VmState>({ phase: 'idle' });
  const { host, error: hostError } = useHostResources();
  const { connection, error } = useVmView(machine.id, (event) => {
    if (event.type === 'vm-state') setVm(event.state);
    if (event.type === 'error') setFeedback({ error: true, text: event.message });
  });
  const selected = settingsSections.find(({ id }) => id === section)!;
  const dirty = !!draft && !machine.deleting;
  const inactive = vm.phase === 'idle' || vm.phase === 'stopped' || vm.phase === 'failed' || vm.phase === 'suspended';
  const activeBoot = vm.phase === 'running' ? vm.hardware?.boot : undefined;
  const boot = activeBoot ?? machine.settings.boot;
  const settingsError = (feedback?.error ? feedback.text : undefined) || error || vm.error
    || (section === 'network' ? vm.tailscale?.error : undefined);
  const rebootWarning = vm.settingsChanged && vm.phase === 'running' && !machine.deleting
    ? 'Reboot this VM to apply saved boot, hardware, or network changes.' : undefined;
  const success = feedback?.error ? undefined : feedback?.text;
  const { busy, perform } = useVmAction(setFeedback);

  useEffect(() => { document.title = `${machine.name} · BrowserLinux`; }, [machine.name]);
  useEffect(() => {
    if (connection && vm.phase === 'running') void registerBluetoothBridge(connection).catch(() => { });
  }, [connection, vm.phase]);

  function select(id: SettingsSection) {
    setCategory(id);
    setFeedback(undefined);
    history.replaceState(null, '', '#' + id);
  }

  function updateDraft(changes: Partial<Pick<VmDraft, 'name' | 'settings'>>) {
    const original = draft?.original ?? machine;
    const next = { original, name, settings, ...changes };
    const unchanged = next.name === original.name && JSON.stringify(next.settings) === JSON.stringify(original.settings);
    setDraft(unchanged ? undefined : next);
    setFeedback(undefined);
  }

  function formError(error: unknown) {
    if (error instanceof VmSettingsError) select(error.section);
    setFeedback({ error: true, text: errorMessage(error) });
    window.scrollTo(0, 0);
  }

  function reportManagerError(message: string) {
    setFeedback(message ? { error: true, text: message } : undefined);
    if (message) window.scrollTo(0, 0);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || saving || machine.deleting) return;
    setSaving(true);
    setFeedback(undefined);
    try {
      const next = await prepareVmSettings(settings, host);
      await allowLoginServer(next.network);
      await saveVm(draft.original, name, next);
      setDraft(undefined);
      setFeedback({ error: false, text: 'Settings saved.' });
    } catch (failure) {
      formError(failure);
    } finally {
      setSaving(false);
    }
  }

  function control(action: VmControlAction) {
    if (connection) void perform(() => connection.request({ type: 'vm-control', vmId: machine.id, action }));
  }

  return (
    <div className="settings-layout min-h-dvh">
      <aside className="settings-rail">
        <div className="flex items-center gap-3 px-5 pt-6 pb-4 md:px-6 md:pt-8">
          <BrandLogo />
          <div className="min-w-0"><h1 className="truncate text-xl leading-tight font-semibold tracking-tight">{machine.name}</h1><p className="text-xs text-muted-foreground">{vmImageLabel(boot)}</p></div>
        </div>
        <div className="px-5 pb-4 md:hidden">
          <Label className="sr-only" htmlFor="setting-category">Settings category</Label>
          <NativeSelect id="setting-category" value={section} disabled={machine.deleting} onChange={(event) => select(event.target.value as SettingsSection)}>
            {settingsMenu.map((group) => (
              <NativeSelectOptGroup key={group.label} label={group.label}>
                {group.sections.map(({ id, label }) => <NativeSelectOption key={id} value={id}>{label}</NativeSelectOption>)}
              </NativeSelectOptGroup>
            ))}
          </NativeSelect>
        </div>
        <nav aria-label="VM settings" className="hidden min-h-0 flex-1 space-y-5 overflow-y-auto px-3 pb-4 md:block">
          {settingsMenu.map((group) => (
            <div key={group.label}>
              <p className="mb-1 px-3 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">{group.label}</p>
              {group.sections.map(({ id, label, icon: Icon }) => (
                <SettingsMenuButton key={id} current={section === id ? 'page' : undefined} disabled={machine.deleting && id !== 'general'} onClick={() => select(id)}>
                  <Icon aria-hidden="true" />{label}
                </SettingsMenuButton>
              ))}
            </div>
          ))}
        </nav>
        <div className="border-t border-border px-5 py-3 md:px-5 md:py-4">
          <p className="flex flex-wrap items-center gap-2 text-xs font-medium">
            <VmStatus phase={vm.phase} deleting={machine.deleting} />
            {vm.hardware && vm.phase === 'running' && <span className="ml-auto font-mono text-[10px] text-muted-foreground">{vm.hardware.cpus} vCPU · {formatRam(vm.hardware.memoryMiB)}</span>}
          </p>
          {!machine.deleting && <div className="mt-3 grid grid-cols-2 gap-2">
            {inactive && <Button type="button" size="sm" disabled={!connection || busy} onClick={() => void perform(async () => {
              await connection?.request({ type: 'vm-control', vmId: machine.id, action: 'start' });
              await browser.tabs.create({ url: sessionPageUrl(machine.id, machine) });
            })}>
              <Play aria-hidden="true" />{vm.phase === 'suspended' ? 'Resume' : 'Start'}
            </Button>}
            {vm.phase === 'running' && <>
              <Button type="button" variant="warning" size="sm" disabled={!connection || busy} onClick={() => control('reboot')}>
                <RotateCw aria-hidden="true" />Reboot
              </Button>
              <Button type="button" variant="destructive-outline" size="sm" disabled={!connection || busy} onClick={() => control('stop')}>
                <Power aria-hidden="true" />Poweroff
              </Button>
            </>}
          </div>}
        </div>
      </aside>
      <main className="min-w-0">
        <form onSubmit={save} className="mx-auto flex min-h-full max-w-5xl flex-col px-5 pt-7 md:px-8 md:pt-11 lg:px-12">
          <div className="mb-6 border-b border-border pb-5">
            <h2 id="selected-section" className="text-3xl font-semibold tracking-tight md:text-4xl">{selected.label}</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{selected.description}</p>
          </div>
          <SettingsAlert message={settingsError} className="mb-4" />
          {section === 'compute' && <SettingsAlert message={hostError} className="mb-4" />}
          <SettingsAlert message={vm.diskNotice || vm.identityNotice} variant="warning" className="mb-4" />
          <SettingsAlert message={rebootWarning} variant="warning" className="mb-4" />
          <fieldset disabled={saving} className="grid min-w-0 content-start gap-4 pb-6 disabled:opacity-70" aria-labelledby="selected-section">
            {section === 'general' ? <SettingsGroup title="Virtual machine">
              <SettingRow label="VM name">
                <Input required maxLength={vmNameLength} value={name} disabled={machine.deleting} onChange={(event) => updateDraft({ name: event.target.value })} />
              </SettingRow>
            </SettingsGroup> : <VmSettingsFields section={section} settings={settings} onChange={(next) => updateDraft({ settings: next })}
              host={host} exitNodes={vm.tailscale?.exitNodes} />}
            {!machine.deleting && <LiveControls section={section} settings={settings} vmId={machine.id} vmName={machine.name} boot={boot} connection={connection} vm={vm} report={setFeedback} />}
            {section === 'general' && <VmRemoval connection={connection} machine={machine} phase={vm.phase}
              disabled={busy || saving} feedback={feedback} report={setFeedback} />}
          </fieldset>
          <div className="sticky bottom-0 mt-auto flex flex-wrap items-center gap-2 border-t border-border bg-background py-3" aria-live="polite">
            <p role="status" className={cn('min-w-36 basis-full text-xs text-muted-foreground md:flex-1 md:basis-auto', success && 'text-success')}>
              {success ?? (machine.deleting ? '' : dirty ? 'Unsaved changes' : 'Boot, hardware, and network changes apply on reboot.')}
            </p>
            <div className="ml-auto flex flex-wrap justify-end gap-2">
              {dirty && <Button type="button" variant="outline" disabled={saving} onClick={() => { setDraft(undefined); setFeedback(undefined); }}>Discard changes</Button>}
              <OpenVmManagerButton reportError={reportManagerError} />
              {!machine.deleting && <Button type="submit" disabled={saving || !dirty}>{saving ? 'Saving…' : 'Save settings'}</Button>}
            </div>
          </div>
        </form>
      </main>
    </div>
  );
}
