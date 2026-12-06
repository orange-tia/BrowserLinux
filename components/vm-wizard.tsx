import { useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, Check, Play, SlidersHorizontal, X } from 'lucide-react';
import { Dialog } from 'radix-ui';
import { useHostResources } from '@/lib/use-host-resources';
import { createVm, vmName, vmNameLength, type VmRecord } from '@/lib/vm-catalog';
import { startConsoleHash, vmPageUrl } from '@/lib/vm-route';
import { allowLoginServer, createVmSettings, formatCpu, formatDisk, formatRam, guestPackageLabel, loadBootFiles, networkModeLabels, prepareVmSettings, vmImageLabel, VmSettingsError, type VmSettings } from '@/lib/vm-settings';
import { BrandLogo } from './brand-logo';
import { Button } from './ui/button';
import { Card } from './ui/card';
import { FlickeringGrid } from './ui/flickering-grid';
import { Input } from './ui/input';
import { SettingRow, SettingsAlert, SettingsGroup, SettingsMenuButton } from './settings-controls';
import { VmSettingsFields, type SettingsSection } from './vm-settings-fields';

const steps = [
  { label: 'Compute', description: 'Choose the processors and memory the VM can use.', sections: ['compute'] },
  { label: 'Boot', description: 'Choose an unkernel version and a linux image to boot.', sections: ['boot'] },
  { label: 'Storage', description: 'Choose space for your files.', sections: ['storage'] },
  { label: 'Network', description: 'Connect the guest to your tailnet or a Wisp server, or keep it offline.', sections: ['network'] },
  { label: 'Software', description: 'Optionally install KDE Plasma or Kali tools after the first boot.', sections: ['packages'] },
  { label: 'Devices', description: 'Configure the hardware available to the guest.', sections: ['display', 'sound', 'serial', 'bluetooth', 'usb'] },
  { label: 'Review', description: 'Confirm the configuration for your first boot.', sections: [] },
] as const satisfies readonly { label: string; description: string; sections: readonly Exclude<SettingsSection, 'general'>[] }[];

function machineSpecs(settings: VmSettings) {
  return [
    ['Kernel', settings.boot.kernel || 'Choose a kernel'],
    ['Image', vmImageLabel(settings.boot) + (settings.boot.mode === 'safe' ? ' · Safe mode' : '')],
    ['Processor', Number.isFinite(settings.cpu.cores) ? formatCpu(settings.cpu.cores) : '—'],
    ['Memory', Number.isFinite(settings.memory.mib) ? formatRam(settings.memory.mib) : '—'],
    ['Data disk', settings.storage.enabled && Number.isFinite(settings.storage.gib) ? formatDisk(settings.storage.gib) : 'Off'],
    ['Network', networkModeLabels[settings.network.mode]],
    ['Software', guestPackageLabel(settings)],
  ] as const;
}

function VmCreatedDialog({ machine }: { machine: VmRecord }) {
  return (
    <Dialog.Root defaultOpen>
      <Dialog.Trigger asChild>
        <Button type="button" className="ml-auto">Next steps</Button>
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/50" />
        <Dialog.Content className="fixed top-1/2 left-1/2 z-50 grid max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-5 overflow-y-auto rounded-xl border bg-background p-5 shadow-lg sm:max-w-md sm:p-6">
          <div className="pr-8">
            <Dialog.Title className="text-xl font-semibold tracking-tight">Virtual Machine Created</Dialog.Title>
            <Dialog.Description className="mt-1 text-sm wrap-anywhere text-muted-foreground">Congratulations! {machine.name} is ready to use.</Dialog.Description>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
            <Button asChild variant="outline">
              <a href={vmPageUrl('/machine.html', machine.id)}><SlidersHorizontal aria-hidden="true" />Configure VM</a>
            </Button>
            <Button asChild>
              <a href={vmPageUrl('/session.html', machine.id) + startConsoleHash}><Play aria-hidden="true" />Start Now</a>
            </Button>
          </div>
          <Dialog.Close asChild>
            <Button type="button" variant="ghost" size="icon-sm" aria-label="Close" className="absolute top-3 right-3 text-muted-foreground">
              <X aria-hidden="true" />
            </Button>
          </Dialog.Close>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function VmWizard({ initialName }: { initialName: string }) {
  const [name, setName] = useState(initialName);
  const [settings, setSettings] = useState(createVmSettings);
  const [step, setStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const [created, setCreated] = useState<VmRecord>();
  const [error, setError] = useState('');
  const { host, error: hostError } = useHostResources();
  const selected = steps[step]!;
  const last = step === steps.length - 1;

  function navigate(index: number) {
    setStep(index);
    setError('');
    window.scrollTo(0, 0);
  }

  async function next(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || created || !host) return;
    setSaving(true);
    setError('');
    try {
      if (step === 0) vmName(name);
      const prepared = prepareVmSettings(settings, host);
      if (last) await allowLoginServer(prepared.network);
      if (selected.sections.some((section) => section === 'boot')) await loadBootFiles(prepared.boot);
      if (!last) {
        setSettings(prepared);
        navigate(step + 1);
        return;
      }
      setCreated(await createVm(name, prepared));
    } catch (failure) {
      if (failure instanceof VmSettingsError) {
        const index = steps.findIndex(({ sections }) => (sections as readonly string[]).includes(failure.section));
        if (index >= 0) setStep(index);
      }
      setError(failure instanceof Error ? failure.message : 'Could not finish setup.');
      window.scrollTo(0, 0);
    } finally {
      setSaving(false);
    }
  }

  return (
    <main className="setup-layout min-h-dvh">
      <aside className="setup-aside">
        <div className="mx-auto max-w-96">
          <Card className="mt-5 gap-0 overflow-hidden bg-surface py-0 shadow-none">
            <div className="relative isolate flex min-h-31 items-center justify-center overflow-hidden border-b border-border">
              <FlickeringGrid className="-z-10 text-foreground" />
              <BrandLogo className="size-18 rounded-2xl border border-primary/35" />
            </div>
            <dl className="grid gap-2 px-4 py-4">
              {machineSpecs(settings).map(([label, value]) => (
                <div key={label} className="flex justify-between gap-3 text-xs"><dt className="text-muted-foreground">{label}</dt><dd className="text-right font-mono">{value}</dd></div>
              ))}
            </dl>
          </Card>
          <ol aria-label="Setup progress" className="setup-steps mt-5">
            {steps.map(({ label }, index) => (
              <li key={label}>
                <SettingsMenuButton disabled={index > step || saving || !!created} current={index === step ? 'step' : undefined}
                  onClick={() => navigate(index)}>
                  <span aria-hidden="true" className="grid size-6 place-items-center rounded-md border bg-background font-mono text-xs">
                    {index < step ? <Check className="size-3.5" /> : index + 1}
                  </span>
                  {label}
                </SettingsMenuButton>
              </li>
            ))}
          </ol>
        </div>
      </aside>
      <form onSubmit={next} className="contents md:flex md:min-w-0 md:flex-col">
        <div className="min-w-0 flex-1 px-5 pt-7 pb-6 md:px-9 md:pt-10 lg:px-14">
          <div className="mx-auto max-w-3xl">
            <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">{selected.label}</h2>
            <p className="mt-2 mb-6 text-sm text-muted-foreground">{selected.description}</p>
            <SettingsAlert message={error || hostError} className="mb-4" />
            <fieldset disabled={saving} className="grid min-w-0 gap-4">
              {step === 0 && <SettingsGroup title="Virtual machine">
                <SettingRow label="VM name">
                  <Input value={name} required maxLength={vmNameLength} onChange={(event) => { setName(event.target.value); setError(''); }} />
                </SettingRow>
              </SettingsGroup>}
              {last ? (
                <Card className="bg-surface px-5 py-4 shadow-none">
                  <dl className="grid gap-3 text-sm">
                    <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Name</dt><dd className="wrap-anywhere">{name}</dd></div>
                    {machineSpecs(settings).map(([label, value]) => <div className="flex justify-between gap-4" key={label}><dt className="text-muted-foreground">{label}</dt><dd className="font-mono">{value}</dd></div>)}
                    <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Sound playback</dt><dd className="font-mono">{settings.sound.playback ? 'On' : 'Off'}</dd></div>
                    <div className="flex justify-between gap-4"><dt className="text-muted-foreground">Microphone / Camera</dt><dd className="font-mono">{settings.sound.microphone ? 'On' : 'Off'} / {settings.sound.camera ? 'On' : 'Off'}</dd></div>
                  </dl>
                </Card>
              ) : selected.sections.map((section) => <VmSettingsFields key={section} section={section} settings={settings} host={host}
                onChange={(value) => { setSettings(value); setError(''); }} />)}
            </fieldset>
          </div>
        </div>
        <footer className="sticky bottom-0 z-10 bg-background px-5 md:px-9 lg:px-14">
          <div className="mx-auto flex max-w-3xl justify-between gap-3 border-t border-border py-3">
            {created ? <VmCreatedDialog machine={created} /> : (
              <>
                <Button type="button" variant="outline" disabled={step === 0 || saving} onClick={() => navigate(step - 1)}><ArrowLeft aria-hidden="true" />Back</Button>
                <Button type="submit" disabled={saving || !host}>
                  {last ? (saving ? 'Saving…' : 'Create VM') : 'Continue'}
                  {!last && <ArrowRight aria-hidden="true" />}
                </Button>
              </>
            )}
          </div>
        </footer>
      </form>
    </main>
  );
}
