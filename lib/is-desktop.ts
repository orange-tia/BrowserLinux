export type DesktopView = 'machines' | 'settings';

export interface DesktopApp {
  onNavigate?(listener: (view: DesktopView) => void): () => void;
  showView?(view: DesktopView): Promise<void>;
}

export function desktopApp() {
  return (globalThis as { desktop?: DesktopApp }).desktop;
}

export function isDesktop() {
  return !!desktopApp();
}
