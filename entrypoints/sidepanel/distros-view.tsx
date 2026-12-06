import { useEffect, useState } from 'react';
import { Download, Monitor } from 'lucide-react';
import { SettingsAlert, SettingsGroup } from '@/components/settings-controls';
import { Button } from '@/components/ui/button';
import { downloadBootImage, downloadKernel } from '@/lib/boot-library';
import { createVm } from '@/lib/vm-catalog';
import { fetchKernelReleases, formatDistroName, type KernelRelease } from '@/lib/unkernel-release';
import { useBootLibrary } from '@/lib/use-boot-library';
import { errorMessage } from '@/lib/vm-protocol';
import { createVmSettings, prepareVmSettings } from '@/lib/vm-settings';

const upcoming = [
  { id: 'kali', name: 'Kali Linux', note: 'Security tools and a Plasma desktop. Not published by unkernel yet.' },
  { id: 'ubuntu', name: 'Ubuntu', note: 'Not published by unkernel yet.' },
  { id: 'fedora', name: 'Fedora', note: 'Not published by unkernel yet.' },
  { id: 'arch', name: 'Arch Linux', note: 'Not published by unkernel yet.' },
];

function formatMiB(size: number) {
  return `${(size / 1024 ** 2).toFixed(size >= 10 * 1024 ** 2 ? 0 : 1)} MiB`;
}

export function DistrosView({ onCreated }: { onCreated(): void }) {
  const { kernels, error } = useBootLibrary();
  const [releases, setReleases] = useState<KernelRelease[]>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState('');
  const kernel = kernels?.[0];
  const release = releases?.[0];

  useEffect(() => {
    const controller = new AbortController();
    void fetchKernelReleases(controller.signal).then((results) => {
      if (!controller.signal.aborted) setReleases(results);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setMessage(errorMessage(failure));
    });
    return () => controller.abort();
  }, []);

  async function ensureKernel() {
    if (kernel) return kernel.tag;
    if (!release) throw new Error('No unkernel release is available to download.');
    setBusy(`Downloading ${release.tag}…`);
    await downloadKernel(release, new AbortController().signal, () => {});
    return release.tag;
  }

  async function bootDistro(image: string, mode: 'normal' | 'recovery' = 'normal') {
    setMessage('');
    try {
      const tag = await ensureKernel();
      if (mode !== 'recovery') {
        setBusy(`Downloading ${formatDistroName(image)}…`);
        await downloadBootImage(tag, image, new AbortController().signal, () => {});
      }
      setBusy('Creating machine…');
      const settings = await prepareVmSettings({
        ...createVmSettings(),
        boot: { kernel: tag, image: mode === 'recovery' ? '' : image, mode },
      });
      await createVm(mode === 'recovery' ? 'Base shell' : formatDistroName(image), settings);
      onCreated();
    } catch (failure) {
      setMessage(errorMessage(failure));
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-3xl flex-col gap-4 overflow-y-auto p-6">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">Distro</h1>
        <p className="mt-2 text-sm text-muted-foreground">The root file system the guest boots. Applied when you reboot. Same choices as unkernel.dev, plus distros that are not published yet.</p>
      </div>
      <SettingsAlert message={error || message} />
      {busy && <p role="status" className="text-sm text-muted-foreground">{busy}</p>}
      <SettingsGroup title={kernel ? `unkernel ${kernel.tag}` : 'unkernel releases'}>
        {kernel?.images.map((image) => (
          <div key={image.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
            <div>
              <h2 className="text-sm font-medium">{formatDistroName(image.id)}</h2>
              <p className="mt-1 text-xs text-muted-foreground">ARM64 · {formatMiB(image.size)}{image.downloaded ? ' · Downloaded' : ' · Available'}</p>
            </div>
            <Button type="button" size="sm" disabled={!!busy} onClick={() => void bootDistro(image.id)}>
              {image.downloaded ? 'Create machine' : <><Download aria-hidden="true" />Download and create</>}
            </Button>
          </div>
        ))}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
          <div>
            <h2 className="text-sm font-medium">None (base shell)</h2>
            <p className="mt-1 text-xs text-muted-foreground">The base initramfs busybox shell. No distro image.</p>
          </div>
          <Button type="button" size="sm" variant="outline" disabled={!!busy || !kernel && !release} onClick={() => void bootDistro('', 'recovery')}>Create machine</Button>
        </div>
        {!kernel && <p className="px-4 py-3 text-sm text-muted-foreground sm:px-5">{releases ? 'Downloading a release adds Debian and Alpine.' : 'Checking unkernel releases…'}</p>}
      </SettingsGroup>
      <SettingsGroup title="Not published yet">
        {upcoming.map((distro) => (
          <div key={distro.id} className="flex items-start gap-3 px-4 py-3.5 sm:px-5">
            <Monitor className="mt-0.5 size-4 text-muted-foreground" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-medium">{distro.name}</h2>
              <p className="mt-1 text-xs text-muted-foreground">{distro.note}</p>
            </div>
          </div>
        ))}
      </SettingsGroup>
    </div>
  );
}
