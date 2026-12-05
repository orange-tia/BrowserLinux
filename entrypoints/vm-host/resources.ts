import { isDesktop } from '@/lib/is-desktop';
import type { VmAllocation } from '@/lib/vm-kernel';
import type { GlobalSettings } from '@/lib/global-settings';
import type { HostResources } from '@/lib/host-resources';

export class VmResources {
  #active = new Map<string, VmAllocation>();

  reserve(vmId: string, allocation: VmAllocation, limits: GlobalSettings['resources'], host: HostResources) {
    if (this.#active.size >= limits.maxRunning) {
      throw new Error(`The limit of ${limits.maxRunning} active VMs has been reached. Power off or suspend a VM, or raise the limit in Settings.`);
    }
    let cpus = allocation.cpus;
    let memoryMiB = allocation.memoryMiB;
    for (const other of this.#active.values()) {
      cpus += other.cpus;
      memoryMiB += other.memoryMiB;
    }
    const cpuLimit = limits.maxCpus || host.cpus;
    const memoryLimit = limits.maxMemoryMiB || host.memoryMiB;
    if (cpus > cpuLimit || memoryMiB > memoryLimit) {
      const wanted = cpus > cpuLimit ? `${cpus} of ${cpuLimit} allowed vCPUs` : `${Math.ceil(memoryMiB)} of ${memoryLimit} allowed MiB of guest RAM`;
      throw new Error(`Starting this VM needs ${wanted}. Adjust its allocation or change the resource budget in ${isDesktop() ? 'Settings' : 'Extension settings'}.`);
    }
    this.#active.set(vmId, allocation);
  }

  allocated(vmId: string, allocation: VmAllocation) {
    this.#active.set(vmId, allocation);
  }

  release(vmId: string) {
    this.#active.delete(vmId);
  }
}
