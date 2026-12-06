import { useEffect, useState } from 'react';
import { kernelMemory64Capability } from './boot-library';

const cache = new Map<string, boolean>();

/** Whether a machine's boot kernel is the wasm64 (memory64) build. */
export function useKernelMemory64(kernelTag: string): boolean | undefined {
  const [flag, setFlag] = useState<boolean | undefined>(() => cache.get(kernelTag));
  useEffect(() => {
    if (!kernelTag) { setFlag(undefined); return; }
    const known = cache.get(kernelTag);
    if (known !== undefined) { setFlag(known); return; }
    let active = true;
    void kernelMemory64Capability(kernelTag).then((supports: boolean) => {
      cache.set(kernelTag, supports);
      if (active) setFlag(supports);
    });
    return () => { active = false; };
  }, [kernelTag]);
  return flag;
}
