import { ArrowUpRight } from 'lucide-react';
import type { BootSettings } from '@/lib/boot-library';
import { formatDistroName } from '@/lib/unkernel-release';
import { useBootLibrary } from '@/lib/use-boot-library';
import { imageSettingsPath, kernelSettingsPath } from '@/lib/vm-route';
import { bootModeLabels } from '@/lib/vm-settings';
import { SettingRow, SettingsAlert, SettingsGroup } from './settings-controls';
import { Button } from './ui/button';
import { NativeSelect, NativeSelectOption } from './ui/native-select';

export function VmBootFields({ boot, onChange }: { boot: BootSettings; onChange(boot: BootSettings): void }) {
  const { kernels, error } = useBootLibrary();
  const kernel = kernels?.find(({ tag }) => tag === boot.kernel);
  const recovery = boot.mode === 'recovery';
  const imageReady = kernel?.images.some(({ id, downloaded }) => downloaded && (!boot.image || id === boot.image));

  return (
    <div className="grid gap-4">
      <SettingsAlert message={error} />
      <SettingsGroup title="Kernel">
        <SettingRow label="Kernel version">
          <NativeSelect value={boot.kernel} disabled={!kernels?.length}
            onChange={(event) => onChange({ ...boot, kernel: event.target.value, image: '' })}>
            <NativeSelectOption value="" disabled>{!kernels ? 'Checking installed kernels…' : kernels.length ? 'Select a kernel' : 'Download a kernel first'}</NativeSelectOption>
            {boot.kernel && !kernel && <NativeSelectOption value={boot.kernel} disabled>{boot.kernel} · Download required</NativeSelectOption>}
            {kernels?.map(({ tag }) => <NativeSelectOption key={tag} value={tag}>{tag}</NativeSelectOption>)}
          </NativeSelect>
        </SettingRow>
        <div className="flex flex-wrap items-center gap-3 px-4 py-3.5 sm:px-5">
          <p className="grow basis-48 text-xs leading-relaxed text-muted-foreground">Download kernel versions directly from unkernel releases.</p>
          <Button asChild size="sm" variant="outline" className="ml-auto">
            <a href={kernelSettingsPath} target="_blank" rel="noreferrer">{kernels?.length ? 'Manage kernels' : 'Download kernel'}<ArrowUpRight aria-hidden="true" /></a>
          </Button>
        </div>
      </SettingsGroup>
      <SettingsGroup title="Images">
        <SettingRow label="Linux image">
          <NativeSelect value={recovery ? '' : boot.image} disabled={recovery || !kernel}
            onChange={(event) => onChange({ ...boot, image: event.target.value })}>
            <NativeSelectOption value="" disabled>{recovery ? 'Unkernel recovery shell' : kernel ? 'Select an image' : 'Select a kernel first'}</NativeSelectOption>
            {kernel?.images.map(({ id, downloaded }) => (
              <NativeSelectOption key={id} value={id}>{formatDistroName(id)}{downloaded ? '' : ' · Download required'}</NativeSelectOption>
            ))}
          </NativeSelect>
        </SettingRow>
        {kernel && <div className="flex flex-wrap items-center gap-3 px-4 py-3.5 sm:px-5">
          <p className="grow basis-48 text-xs leading-relaxed text-muted-foreground">Download linux images from the selected unkernel release.</p>
          <Button asChild size="sm" variant="outline" className="ml-auto">
            <a href={imageSettingsPath(kernel.tag)} target="_blank" rel="noreferrer">{recovery || imageReady ? 'Manage images' : 'Download image'}<ArrowUpRight aria-hidden="true" /></a>
          </Button>
        </div>}
      </SettingsGroup>
      <SettingsGroup title="Startup mode">
        <SettingRow label="Mode" hint="Safe mode boots the original image with a temporary writable layer. Recovery opens the kernel’s shell.">
          <NativeSelect value={boot.mode} onChange={(event) => onChange({ ...boot, mode: event.target.value as BootSettings['mode'] })}>
            {Object.entries(bootModeLabels).map(([mode, label]) => <NativeSelectOption key={mode} value={mode}>{label}</NativeSelectOption>)}
          </NativeSelect>
        </SettingRow>
      </SettingsGroup>
      <SettingsGroup title="Where it runs">
        <SettingRow
          label="Runtime"
          hint="Desktop window runs the machine in that window, the unkernel demo way: fast Wayland apps. It pauses when the window closes. Background host keeps the machine running after every window closes."
        >
          <NativeSelect value={boot.runtime ?? 'host'} onChange={(event) => onChange({ ...boot, runtime: event.target.value as BootSettings['runtime'] })}>
            <NativeSelectOption value="host">Background host</NativeSelectOption>
            <NativeSelectOption value="desktop">Desktop window</NativeSelectOption>
          </NativeSelect>
        </SettingRow>
      </SettingsGroup>
    </div>
  );
}
