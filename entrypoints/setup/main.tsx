import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import {
  Activity, ArrowDown, ArrowRight, ArrowUpRight, Cpu, HardDrive, Monitor, Network, PanelsTopLeft, Server, Usb, type LucideIcon,
} from 'lucide-react';
import { BrandLogo } from '@/components/brand-logo';
import { OpenVmManagerButton } from '@/components/open-vm-manager-button';
import { SettingsAlert } from '@/components/settings-controls';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { unkernelRepository } from '@/lib/unkernel-release';
import { isDesktop } from '@/lib/is-desktop';
import { useExtensionTheme, useGlobalPreferences } from '@/lib/use-settings';
import { kernelSettingsPath } from '@/lib/vm-route';
import '@/styles/global.css';

interface Feature {
  title: string;
  description: string;
  icon: LucideIcon;
}

const browserLinuxFeatures = [
  { icon: Server, title: 'Separate virtual machines', description: 'Give each Linux guest its own CPU allocation, RAM, settings, and data disk.' },
  { icon: Monitor, title: 'Console and display', description: isDesktop() ? 'Open a Linux shell or the guest screen in its own window.' : 'Open a Linux shell or the guest screen in its own Chrome tab.' },
  { icon: Activity, title: 'Background sessions', description: isDesktop() ? 'VMs can keep running after you close their windows while BrowserLinux stays open.' : 'VMs can keep running after you close their tabs while Chrome stays open.' },
  { icon: HardDrive, title: 'Disks and saved sessions', description: 'Export a disk backup or suspend a VM to save its memory and running processes.' },
] satisfies Feature[];

const runtimeFlow = [
  { icon: PanelsTopLeft, title: isDesktop() ? 'Desktop windows' : 'Chrome extension views', description: isDesktop() ? 'Manage VMs in the main window. Console and Display open beside it and connect to the same guest.' : 'Manage VMs in the side panel. Console and Display tabs connect to the same guest.' },
  { icon: Activity, title: 'Background VM host', description: isDesktop() ? 'A hidden window supervises the workers independently of the windows you can see.' : 'A hidden extension page supervises the workers independently of your visible tabs.' },
  { icon: Cpu, title: 'Linux in a Web Worker', description: isDesktop() ? 'Each VM boots its chosen kernel and image from the app’s data folder and has its own disk and saved session.' : 'Each VM boots its chosen kernel and image from your Chrome profile and has its own disk and saved session.' },
] satisfies Feature[];

const unkernelFeatures = [
  { icon: Cpu, title: 'Linux in WebAssembly', description: 'Run ARM64 Linux programs through an emulator and JIT compiler backed by a real Linux kernel.' },
  { icon: Monitor, title: 'Graphics and media', description: 'Use a virtual framebuffer and audio devices, with optional acceleration through browser APIs.' },
  { icon: HardDrive, title: 'Persistent disks', description: 'Store ext4 disks and save snapshots that restore suspended guests.' },
  { icon: Usb, title: isDesktop() ? 'Device access' : 'Browser device access', description: isDesktop() ? 'Attach supported USB, serial, and Bluetooth Low Energy devices after granting access.' : 'Attach supported USB, serial, and Bluetooth Low Energy devices after granting Chrome access.' },
] satisfies Feature[];

function FeatureDetails({ icon: Icon, title, description }: Feature) {
  return (
    <>
      <span className="grid size-9 shrink-0 place-items-center rounded-lg border bg-background">
        <Icon className="size-4.5" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <h3 className="text-sm font-semibold">{title}</h3>
        <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{description}</p>
      </div>
    </>
  );
}

function HowItWorks() {
  return (
    <section id="how-it-works" aria-labelledby="architecture-heading" tabIndex={-1} className="grid scroll-mt-6 gap-4">
      <h2 id="architecture-heading" className="text-2xl font-semibold tracking-tight">How it works</h2>
      <Card className="gap-0 overflow-hidden bg-surface py-0 shadow-none">
        <ol aria-label="VM architecture" className="grid divide-y md:grid-cols-3 md:divide-x md:divide-y-0">
          {runtimeFlow.map((stage, index) => (
            <li key={stage.title} className="relative flex min-w-0 flex-col gap-3 px-5 py-5 sm:px-6">
              <FeatureDetails {...stage} />
              {index < runtimeFlow.length - 1 && (
                <span aria-hidden="true" className="absolute top-6 -right-3.5 z-10 hidden size-7 place-items-center rounded-full border bg-background text-muted-foreground md:grid">
                  <ArrowRight className="size-3.5" />
                </span>
              )}
            </li>
          ))}
        </ol>
        <div className="flex flex-col gap-3 border-t px-5 py-5 sm:px-6 md:flex-row md:items-start md:gap-6">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <Network className="mt-0.5 size-4.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <div className="min-w-0">
              <h3 className="text-sm font-semibold">Optional network access</h3>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                New VMs start offline. To get online, open <strong className="font-medium text-foreground">Configure → Network</strong> and select
                FreeWisp, configure Tailscale with an approved exit node, or enter a custom Wisp server. Sign in to Tailscale from the manager after starting the VM.
              </p>
            </div>
          </div>
          <Button asChild variant="outline" size="sm" className="self-start">
            <a href="https://tailscale.com/docs/features/exit-nodes/configure" target="_blank" rel="noreferrer">
              Tailscale exit node guide<ArrowUpRight aria-hidden="true" />
            </a>
          </Button>
        </div>
      </Card>
    </section>
  );
}

function UnkernelFeatures() {
  return (
    <section aria-labelledby="unkernel-heading" className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="unkernel-heading" className="text-2xl font-semibold tracking-tight">Powered by Unkernel</h2>
        <Button asChild variant="outline" size="sm">
          <a href={unkernelRepository} target="_blank" rel="noreferrer">Unkernel on GitHub<ArrowUpRight aria-hidden="true" /></a>
        </Button>
      </div>
      <Card className="gap-0 bg-surface p-5 shadow-none sm:p-6">
        <ul className="grid gap-x-8 gap-y-6 sm:grid-cols-2">
          {unkernelFeatures.map((feature) => (
            <li key={feature.title} className="flex items-start gap-3">
              <FeatureDetails {...feature} />
            </li>
          ))}
        </ul>
      </Card>
    </section>
  );
}

function Welcome() {
  const [error, setError] = useState('');
  const preferences = useGlobalPreferences();
  useExtensionTheme(preferences.appearance.theme);

  return (
    <main className="mx-auto w-full max-w-6xl px-5 pb-12 sm:px-8 sm:pb-16 lg:px-12">
      <section aria-labelledby="welcome-heading"
        className="grid items-center gap-7 border-b py-8 sm:py-12 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:gap-12 lg:py-16">
        <div>
          <div className="mb-4 flex items-center gap-2.5">
            <BrandLogo className="size-10 border" />
            <span className="text-sm font-semibold">BrowserLinux</span>
          </div>
          <h1 id="welcome-heading" className="max-w-[15ch] text-4xl font-semibold tracking-tight sm:text-5xl lg:text-6xl">
            {isDesktop() ? 'Run Linux on your desktop' : 'Run Linux in Chrome'}
          </h1>
          <p className="mt-4 max-w-lg text-base leading-relaxed text-muted-foreground">
            Create and manage ARM64 Linux virtual machines on your device with unkernel.
          </p>
          <SettingsAlert message={error} className="mt-4" />
          <div className="mt-6 flex flex-wrap items-center gap-2.5">
            <OpenVmManagerButton variant="default" reportError={setError} />
            <Button asChild variant="outline">
              <a href="#how-it-works">How it works<ArrowDown aria-hidden="true" /></a>
            </Button>
          </div>
        </div>
        <Card className="gap-4 bg-surface p-5 shadow-none sm:p-6">
          <h2 className="text-base font-semibold">Start your first VM</h2>
          <ol className="ml-5 list-decimal space-y-3 text-sm leading-relaxed text-muted-foreground marker:font-mono">
            <li className="pl-1">
              Download an unkernel version in <a href={kernelSettingsPath} target="_blank" rel="noreferrer" className="font-medium text-foreground underline underline-offset-4">{isDesktop() ? 'Settings' : 'Extension Settings'}</a>, then download a linux image for it under <strong className="font-medium text-foreground">Images</strong>.
            </li>
            <li className="pl-1">
              Choose <strong className="font-medium text-foreground">Create VM</strong> {isDesktop() ? 'in the manager' : 'in the side panel'} and select the downloaded kernel and image under <strong className="font-medium text-foreground">Boot</strong>.
            </li>
            <li className="pl-1">
              Click <strong className="font-medium text-foreground">Start</strong> to boot the VM, then open <strong className="font-medium text-foreground">Console</strong> for a
              shell or <strong className="font-medium text-foreground">Display</strong> for the guest screen.
            </li>
          </ol>
        </Card>
      </section>

      <div className="grid gap-9 pt-8 sm:gap-11 sm:pt-10">
        <section aria-labelledby="features-heading" className="grid gap-4">
          <h2 id="features-heading" className="text-2xl font-semibold tracking-tight">BrowserLinux features</h2>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {browserLinuxFeatures.map((feature) => (
              <li key={feature.title}>
                <Card className="h-full gap-3 bg-surface p-4 shadow-none sm:p-5">
                  <FeatureDetails {...feature} />
                </Card>
              </li>
            ))}
          </ul>
        </section>
        <HowItWorks />
        <UnkernelFeatures />
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(<Welcome />);
