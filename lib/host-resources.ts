import { browser } from 'wxt/browser';

export interface HostResources {
  cpus: number;
  memoryMiB: number;
}

export const minimumGuestMemoryMiB = 64;

// Supported unkernel SMP count. Guest RAM stays below 4 GiB in both the
// wasm64 reference kernel and the published 32-bit bundle. A larger combined
// budget can still cover several guests.
const maxGuestCpus = 16;
const maxGuestMemoryMiB = 16 * 1024;
export const kernelMemoryLimitMiB = 4 * 1024;

export async function loadHostResources(): Promise<HostResources> {
  const [cpu, memory] = await Promise.all([browser.system.cpu.getInfo(), browser.system.memory.getInfo()]);
  const cpus = cpu.numOfProcessors;
  const memoryMiB = Math.floor(memory.capacity / 1024 ** 2);
  if (!Number.isSafeInteger(cpus) || cpus < 1 || !Number.isSafeInteger(memoryMiB) || memoryMiB < minimumGuestMemoryMiB) {
    throw new Error('Chrome could not detect the host CPU count and RAM capacity.');
  }
  return { cpus, memoryMiB };
}

export function guestResourceLimits(host?: HostResources) {
  return {
    cpus: Math.min(host?.cpus ?? maxGuestCpus, maxGuestCpus),
    memoryMiB: Math.min(host?.memoryMiB ?? kernelMemoryLimitMiB, kernelMemoryLimitMiB),
  };
}

export const ramStepsMiB = [64, 128, 256, 384, 512, 768, 1024, 1536, 2048, 3072, 4096, 6144, 8192, 12288, maxGuestMemoryMiB] as const;
export const diskStepsGiB = [4, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512, 768, 1024] as const;

export function rangedValues(steps: readonly number[], min: number, max: number, current?: number) {
  const values = steps.filter((step) => step >= min && step <= max);
  if (Number.isFinite(max) && max >= min && !values.includes(max)) values.push(max);
  if (current != null && Number.isFinite(current) && !values.includes(current)) values.push(current);
  return [...new Set(values)].sort((a, b) => a - b);
}
