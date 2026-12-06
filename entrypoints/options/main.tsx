import { useEffect, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { Cpu, Disc3, Gauge, Info, Palette, Power } from 'lucide-react';
import { BrandLogo } from '@/components/brand-logo';
import { Button } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { OpenVmManagerButton } from '@/components/open-vm-manager-button';
import { CountSelect, QuantityField, SettingRow, SettingsAlert, SettingsGroup, SettingsMenuButton, Toggle } from '@/components/settings-controls';
import { defaultGlobalSettings, loadGlobalSettings, saveGlobalSettings, type GlobalSettings } from '@/lib/global-settings';
import { guestResourceLimits, ramStepsMiB, rangedValues } from '@/lib/host-resources';
import { isDesktop } from '@/lib/is-desktop';
import { useHostResources } from '@/lib/use-host-resources';
import { formatCpu, formatRam } from '@/lib/vm-settings';
import { useExtensionTheme } from '@/lib/use-settings';
import type { Feedback } from '@/lib/use-vm-action';
import { cn } from '@/lib/utils';
import { errorMessage } from '@/lib/vm-protocol';
import { AboutSettings } from './about';
import { ImageSettings } from './image-settings';
import { KernelSettings } from './kernel-settings';
import '@/styles/global.css';

const categories = [
  { id: 'appearance', label: 'Appearance', icon: Palette, description: 'Choose the extension theme and console appearance.' },
  { id: 'kernels', label: 'Kernels', icon: Cpu, description: 'Download kernel versions from unkernel releases.' },
  { id: 'images', label: 'Images', icon: Disc3, description: 'Download linux images from the matching unkernel release.' },
  { id: 'resources', label: 'Resources', icon: Gauge, description: 'Set the combined resource budget for active virtual machines.' },
  { id: 'startup', label: 'Startup', icon: Power, description: 'Choose what opens when a virtual machine starts.' },
  { id: 'about', label: 'About', icon: Info, description: 'Version, source code, and the software behind BrowserLinux.' },
] as const;

type Category = (typeof categories)[number]['id'];
const fontSizes = [11, 12, 13, 14, 15, 16, 18, 20, 22, 24];

export function Options({ embedded = false }: { embedded?: boolean }) {
  const [category, setCategory] = useState<Category>(() => categories.find(({ id }) => `#${id}` === location.hash)?.id ?? 'appearance');
  const [imageKernel, setImageKernel] = useState(() => new URLSearchParams(location.search).get('kernel') ?? '');
  const [settings, setSettings] = useState(defaultGlobalSettings);
  const [saved, setSaved] = useState<GlobalSettings>();
  const [feedback, setFeedback] = useState<Feedback>();
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const { host } = useHostResources();
  const desktop = isDesktop();
  const settingsTitle = desktop ? 'Settings' : 'Extension Settings';
  const selected = categories.find(({ id }) => id === category)!;
  const description = desktop && category === 'appearance'
    ? 'Choose the app theme and console appearance.'
    : selected.description;
  const libraryPage = category === 'kernels' || category === 'images';
  const dirty = !!saved && saved !== settings && JSON.stringify(saved) !== JSON.stringify(settings);
  const success = feedback?.error ? undefined : feedback?.text;
  const { appearance, terminal, startup, resources } = settings;
  useExtensionTheme(appearance.theme);

  useEffect(() => {
    void loadGlobalSettings().then((current) => { setSettings(current); setSaved(current); })
      .catch((error: unknown) => setLoadError(errorMessage(error)));
  }, []);

  function select(id: Category, kernel = imageKernel) {
    setCategory(id);
    setImageKernel(kernel);
    setFeedback(undefined);
    const url = new URL(location.href);
    url.hash = id;
    if (id === 'images' && kernel) url.searchParams.set('kernel', kernel);
    else url.searchParams.delete('kernel');
    history.replaceState(null, '', url);
  }

  function update<Key extends keyof GlobalSettings>(section: Key, changes: Partial<GlobalSettings[Key]>) {
    setSettings((current) => ({ ...current, [section]: { ...current[section], ...changes } }));
    setFeedback(undefined);
  }

  function reportError(message: string) {
    setFeedback(message ? { error: true, text: message } : undefined);
    if (message) window.scrollTo(0, 0);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dirty || saving) return;
    setSaving(true);
    try {
      if (Object.values(resources).some((limit) => !Number.isSafeInteger(limit) || limit < 0) || resources.maxRunning < 1) {
        select('resources');
        throw new Error('Enter whole numbers and allow at least one active VM.');
      }
      await saveGlobalSettings(settings);
      setSaved(settings);
      setFeedback({ error: false, text: 'Settings saved.' });
    } catch (error) {
      reportError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  const limits = guestResourceLimits(host);
  const cpuCeiling = host?.cpus ?? limits.cpus;
  const memoryCeiling = host?.memoryMiB ?? limits.memoryMiB;
  const runningChoices = rangedValues([1, 2, 3, 4, 5, 6, 8, 10, 12, 16], 1, 16, resources.maxRunning)
    .map((count) => [count, String(count)] as const);
  const cpuBudget = [[0, 'Host'] as const, ...rangedValues(Array.from({ length: cpuCeiling }, (_, index) => index + 1), 1, cpuCeiling, resources.maxCpus || undefined)
    .map((cores) => [cores, formatCpu(cores)] as const)];
  const memoryBudget = [[0, 'Host'] as const, ...rangedValues(ramStepsMiB, 64, memoryCeiling, resources.maxMemoryMiB || undefined)
    .map((mib) => [mib, formatRam(mib)] as const)];

  return (
    <div className={embedded ? 'settings-layout h-full min-h-0 overflow-hidden [&_.settings-rail]:md:h-full' : 'settings-layout min-h-dvh'}>
      <aside className="settings-rail">
        <div className="flex items-center gap-3 px-5 pt-6 pb-4 md:px-6 md:pt-8">
          <BrandLogo />
          <h1 className="text-xl font-semibold tracking-tight">{settingsTitle}</h1>
        </div>
        <nav aria-label={settingsTitle} className="grid grid-cols-2 gap-1 px-3 pb-4 md:block">
          {categories.map(({ id, label, icon: Icon }) => (
            <SettingsMenuButton key={id} current={id === category ? 'page' : undefined} onClick={() => select(id)}>
              <Icon aria-hidden="true" />{label}
            </SettingsMenuButton>
          ))}
        </nav>
      </aside>

      <main className="min-w-0">
        <div className="mx-auto flex min-h-full max-w-5xl flex-col px-5 pt-7 md:px-8 md:pt-11 lg:px-12">
          <div className="mb-6 border-b border-border pb-5">
            <h2 className="text-3xl font-semibold tracking-tight md:text-4xl">{selected.label}</h2>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{description}</p>
          </div>
          <SettingsAlert message={feedback?.error ? feedback.text : loadError} className="mb-4" />
          {category === 'about' && <AboutSettings />}
          {libraryPage && <>
            {category === 'kernels' ? <KernelSettings onImages={(tag) => select('images', tag)} reportError={reportError} />
              : <ImageSettings selectedKernel={imageKernel} onKernelChange={(tag) => select('images', tag)}
                onKernels={() => select('kernels')} reportError={reportError} />}
            <footer className="sticky bottom-0 mt-auto flex justify-end border-t border-border bg-background py-3">
              <OpenVmManagerButton reportError={reportError} />
            </footer>
          </>}
          {category !== 'about' && !libraryPage && <form onSubmit={save} className="flex flex-1 flex-col">
            <fieldset disabled={!saved || saving} className="grid min-w-0 gap-4 pb-6 disabled:opacity-70">
              {category === 'appearance' && <>
                <SettingsGroup title="Workspace">
                  <SettingRow label={desktop ? 'Theme' : 'Extension theme'}>
                    <NativeSelect value={appearance.theme} onChange={(event) => update('appearance', { theme: event.target.value as typeof appearance.theme })}>
                      <NativeSelectOption value="dark">Dark</NativeSelectOption><NativeSelectOption value="light">Light</NativeSelectOption><NativeSelectOption value="system">System</NativeSelectOption>
                    </NativeSelect>
                  </SettingRow>
                </SettingsGroup>
                <SettingsGroup title="Console">
                  <CountSelect label="Font size" value={terminal.fontSize} choices={[[0, 'Auto'], ...fontSizes.map((size) => [size, `${size} px`] as const)]} onChange={(fontSize) => update('terminal', { fontSize })} />
                  <SettingRow label="Terminal colors" hint="ANSI colors are available in each palette.">
                    <NativeSelect value={terminal.theme} onChange={(event) => update('terminal', { theme: event.target.value as typeof terminal.theme })}>
                      <NativeSelectOption value="auto">{desktop ? 'Follow app' : 'Follow extension'}</NativeSelectOption><NativeSelectOption value="dark">Dark</NativeSelectOption><NativeSelectOption value="light">Light</NativeSelectOption>
                    </NativeSelect>
                  </SettingRow>
                </SettingsGroup>
              </>}
              {category === 'resources' && <SettingsGroup title="Concurrent guests">
                <QuantityField label="Maximum active VMs" hint="A VM counts toward this limit while it starts, runs, or shuts down."
                  value={resources.maxRunning} choices={runningChoices} presets={[1, 2, 4, 8, 16]}
                  onChange={(maxRunning) => update('resources', { maxRunning })} />
                <QuantityField label="Total vCPU limit" hint="Host uses this computer’s logical processors. A lower value is shared by running VMs."
                  value={resources.maxCpus} choices={cpuBudget} presets={[0, 2, 4, 8, cpuCeiling]}
                  onChange={(maxCpus) => update('resources', { maxCpus })} />
                <QuantityField label="Total guest RAM limit" hint="Host uses this computer’s physical RAM. A lower value is shared by running VMs."
                  value={resources.maxMemoryMiB} choices={memoryBudget} presets={[0, 1024, 2048, 4096, 8192, memoryCeiling]}
                  onChange={(maxMemoryMiB) => update('resources', { maxMemoryMiB })} />
                <p className="px-4 py-3 text-xs text-muted-foreground sm:px-5">Each VM’s CPU and RAM allocation is set on that machine.</p>
              </SettingsGroup>}
              {category === 'startup' && <SettingsGroup title="VM boot">
                <Toggle label={desktop ? 'Open the desktop when a VM starts' : 'Open kernel console on boot'} checked={startup.openConsole} onChange={(openConsole) => update('startup', { openConsole })} />
              </SettingsGroup>}
            </fieldset>
            <div className="sticky bottom-0 mt-auto flex flex-wrap items-center gap-2 border-t border-border bg-background py-3">
              <p role="status" className={cn('min-w-36 basis-full text-xs text-muted-foreground md:flex-1 md:basis-auto', success && 'text-success')}>
                {success ?? (dirty ? 'Unsaved changes' : '')}
              </p>
              {dirty && saved && <Button type="button" variant="outline" disabled={saving} onClick={() => { setSettings(saved); setFeedback(undefined); }}>Discard changes</Button>}
              <OpenVmManagerButton reportError={reportError} />
              <Button type="submit" disabled={!dirty || saving}>{saving ? 'Saving…' : 'Save settings'}</Button>
            </div>
          </form>}
        </div>
      </main>
    </div>
  );
}

if (location.pathname === '/options.html' || location.pathname.endsWith('/options/index.html')) {
  createRoot(document.getElementById('root')!).render(<Options />);
}
