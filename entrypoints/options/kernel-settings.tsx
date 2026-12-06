import { useEffect, useState } from 'react';
import { SettingRow, SettingsAlert, SettingsGroup } from '@/components/settings-controls';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { bootAssetLock, downloadKernel, importKernelFile } from '@/lib/boot-library';
import { fetchKernelReleases, type KernelRelease } from '@/lib/unkernel-release';
import { useBootLibrary } from '@/lib/use-boot-library';
import { errorMessage } from '@/lib/vm-protocol';
import { DeleteDownload, DownloadAction } from './asset-actions';
import { browser } from 'wxt/browser';

export function KernelSettings({ onImages, reportError }: {
  onImages(tag: string): void;
  reportError(message: string): void;
}) {
  const { kernels, used, error } = useBootLibrary(true);
  const [releases, setReleases] = useState<KernelRelease[]>();
  const [releaseError, setReleaseError] = useState('');
  const [retry, setRetry] = useState(0);
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [importSource, setImportSource] = useState('');
  const [importError, setImportError] = useState('');
  const [importing, setImporting] = useState(false);
  const importInput = browser ? null : null;

  useEffect(() => {
    const controller = new AbortController();
    setReleaseError('');
    void fetchKernelReleases(controller.signal).then((results) => {
      if (!controller.signal.aborted) setReleases(results);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setReleaseError(errorMessage(failure));
    });
    return () => controller.abort();
  }, [retry]);

  const sourceTag = importSource || kernels?.[0]?.tag || '';
  async function import64(file: File) {
    if (!sourceTag) { setImportError('Download a kernel first; the import pairs with its images.'); return; }
    setImporting(true);
    setImportError('');
    try {
      await importKernelFile(file, sourceTag, new AbortController().signal, () => {});
    } catch (failure: unknown) {
      setImportError(errorMessage(failure));
    } finally {
      setImporting(false);
    }
  }
  const installed = new Set(kernels?.map(({ tag }) => tag));
  const available = releases?.filter(({ tag }) => !installed.has(tag));
  const release = available?.find(({ tag }) => tag === selected) ?? available?.[0];

  return <div className="grid gap-4 pb-8">
    <SettingsAlert message={error} />
    {releaseError && <Alert variant="destructive">
      <AlertDescription className="gap-2 wrap-anywhere">
        <p>{releaseError}</p>
        <Button type="button" size="sm" variant="outline" onClick={() => setRetry((attempt) => attempt + 1)}>Retry</Button>
      </AlertDescription>
    </Alert>}
    {(!releaseError || release) && <SettingsGroup title="Download kernel">
      {release ? <>
        <SettingRow label="Unkernel release" hint={`${(release.kernel.size / 1024 ** 2).toFixed(1)} MiB · Kernel and image index`}>
          <NativeSelect value={release.tag} disabled={busy} onChange={(event) => setSelected(event.target.value)}>
            {available?.map(({ tag }) => <NativeSelectOption key={tag} value={tag}>{tag}</NativeSelectOption>)}
          </NativeSelect>
        </SettingRow>
        <div className="px-4 py-3.5 sm:px-5">
          <DownloadAction key={release.tag} name={`Unkernel ${release.tag}`} reportError={reportError} onBusyChange={setBusy}
            transfer={(signal, progress) => downloadKernel(release, signal, progress)} />
        </div>
      </> : <p role="status" className="px-4 py-3.5 text-sm text-muted-foreground sm:px-5">
          {!releases ? 'Loading releases from GitHub…' : releases.length ? 'All available releases are downloaded.' : 'No downloadable releases found.'}
        </p>}
    </SettingsGroup>}
    <SettingsGroup title="Import 64-bit kernel">
      {kernels?.length ? <>
        <SettingRow
          label="Kernel file"
          hint={`A wasm64 (memory64) unkernel build with SMP. Pairs with the images of ${sourceTag}. Guest RAM stays at the kernel's 4 GiB limit in both builds — the wasm64 memory is the address space, not extra RAM.`}
        >
          <input
            type="file" accept=".wasm" disabled={busy || importing}
            className="w-full text-sm text-muted-foreground file:mr-3 file:rounded-md file:border file:border-input file:bg-background file:px-3 file:py-1.5 file:text-sm hover:file:border-primary/45"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (file) void import64(file);
            }}
          />
        </SettingRow>
        <SettingRow label="Pair images with">
          <NativeSelect value={sourceTag} disabled={busy || importing} onChange={(event) => setImportSource(event.target.value)}>
            {kernels.map(({ tag }) => <NativeSelectOption key={tag} value={tag}>{tag}</NativeSelectOption>)}
          </NativeSelect>
        </SettingRow>
        {importing && <p role="status" className="px-4 py-3 text-xs text-muted-foreground sm:px-5">Importing the kernel…</p>}
        {importError && <p role="alert" className="px-4 py-3 text-xs text-destructive wrap-anywhere sm:px-5">{importError}</p>}
      </> : <p className="px-4 py-3.5 text-sm text-muted-foreground sm:px-5">Download a kernel first; its images pair with the import.</p>}
    </SettingsGroup>
    <SettingsGroup title="Installed kernels">
      {kernels?.map(({ tag, size }) => {
        const asset = { kernel: tag };
        return <div key={tag} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-5">
          <div>
            <h4 className="text-sm font-medium wrap-anywhere">Unkernel {tag}</h4>
            <p className="mt-1 text-xs text-muted-foreground">{(size / 1024 ** 2).toFixed(1)} MiB · Downloaded</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => onImages(tag)}>View images</Button>
            <DeleteDownload asset={asset} name={`Unkernel ${tag}`} inUse={used?.has(bootAssetLock(asset))} reportError={reportError} />
          </div>
        </div>;
      })}
      {!kernels?.length && <p className="px-4 py-3.5 text-sm text-muted-foreground sm:px-5">{kernels ? 'Download a kernel to get started.' : 'Checking local downloads…'}</p>}
    </SettingsGroup>
  </div>;
}
