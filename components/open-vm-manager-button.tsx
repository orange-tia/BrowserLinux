import { useEffect, useEffectEvent, useState } from 'react';
import { PanelsTopLeft } from 'lucide-react';
import { browser } from 'wxt/browser';
import { desktopApp, isDesktop } from '@/lib/is-desktop';
import { Button } from './ui/button';

const managerUnavailable = isDesktop() ? 'Open the VM manager from the BrowserLinux window.' : 'Open the VM manager from the BrowserLinux toolbar button.';

export function OpenVmManagerButton({ variant = 'outline', reportError }: {
  variant?: 'default' | 'outline';
  reportError(message: string): void;
}) {
  const [windowId, setWindowId] = useState<number>();
  const reportUnavailable = useEffectEvent(() => reportError(managerUnavailable));

  useEffect(() => {
    // Get the ID before the click so sidePanel.open runs within the user gesture.
    let active = true;
    void browser.windows.getCurrent().then((window) => {
      if (!active) return;
      setWindowId(window.id);
      if (window.id === undefined) reportUnavailable();
    }).catch(() => { if (active) reportUnavailable(); });
    return () => { active = false; };
  }, []);

  function open() {
    reportError('');
    if (isDesktop()) {
      void desktopApp()?.showView?.('machines').catch(() => reportError(managerUnavailable));
      return;
    }
    if (windowId === undefined) return;
    void browser.sidePanel.open({ windowId }).catch(() => reportError(managerUnavailable));
  }

  return (
    <Button type="button" variant={variant} onClick={open} disabled={!isDesktop() && windowId === undefined}>
      <PanelsTopLeft aria-hidden="true" />Open VM manager
    </Button>
  );
}
