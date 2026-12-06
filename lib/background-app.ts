import type { TailscaleControlState } from 'unkernel/web';
import { browser } from 'wxt/browser';
import { extensionIcons, type ColorScheme } from '@/lib/extension-icons';
import { globalSettingsKey, loadGlobalSettings } from '@/lib/global-settings';
import { loadHostResources } from '@/lib/host-resources';
import {
  forgetVm, loadVm, loadVmCatalog, loadVmIdentity, markGuestPackagesInstalled, markVmForDeletion, saveVmIdentity, vmCatalogFromStorage, vmCatalogKey,
} from '@/lib/vm-catalog';
import { isVmId } from '@/lib/vm-id';
import { errorMessage } from '@/lib/vm-protocol';
import { sessionPageUrl } from '@/lib/vm-route';

const installedFlag = '__browserlinuxBackgroundInstalled';

async function bootSettings(vmId: string) {
  const vm = await loadVm(vmId);
  if (vm.deleting) throw new Error('This VM is waiting to be deleted.');
  const [identity, global, host] = await Promise.all([loadVmIdentity(vmId), loadGlobalSettings(), loadHostResources()]);
  return { settings: vm.settings, identity, global, host };
}

export function installBackground() {
  const scope = globalThis as typeof globalThis & { [installedFlag]?: true };
  if (scope[installedFlag]) return;
  scope[installedFlag] = true;

  const hostUrl = browser.runtime.getURL('/vm-host.html');
  let creatingHost: Promise<void> | undefined;
  let systemScheme: ColorScheme | undefined;
  let iconUpdate = Promise.resolve();

  function syncActionIcon() {
    iconUpdate = iconUpdate.then(async () => {
      const { appearance: { theme } } = await loadGlobalSettings();
      const scheme = theme === 'system' ? systemScheme : theme;
      if (scheme) await browser.action.setIcon({ path: extensionIcons(scheme) });
    }).catch(console.error);
    return iconUpdate;
  }

  function ensureHost() {
    creatingHost ??= (async () => {
      const contexts = await browser.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [hostUrl],
      });
      if (!contexts.length) {
        await browser.offscreen.createDocument({
          url: 'vm-host.html',
          reasons: ['WORKERS', 'BLOBS', 'USER_MEDIA', 'AUDIO_PLAYBACK'],
          justification: 'Host local Linux VM workers, virtual disks, guest sound, and user-approved camera and microphone devices.',
        });
      }
    })().finally(() => { creatingHost = undefined; });
    return creatingHost;
  }

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    let operation: Promise<unknown>;
    if (message?.type === 'ensure-vm-host') {
      operation = ensureHost();
    } else if (message?.type === 'system-theme' && sender.url?.startsWith(browser.runtime.getURL('/'))) {
      if (message.scheme !== 'dark' && message.scheme !== 'light') return;
      systemScheme = message.scheme;
      operation = syncActionIcon();
    } else if (sender.url === hostUrl && message?.type === 'vm-list-records') {
      operation = loadVmCatalog().then(({ machines }) => ({ records: machines.map(({ id, deleting }) => ({ id, deleting })) }));
    } else if (sender.url === hostUrl && isVmId(message?.vmId)) {
      const { vmId } = message;
      switch (message.type) {
        case 'vm-boot-settings': operation = bootSettings(vmId); break;
        case 'vm-save-identity': operation = saveVmIdentity(vmId, message.identity as TailscaleControlState, message.authKey); break;
        case 'vm-save-packages':
          operation = Promise.resolve().then(() => {
            const sets = message.sets;
            if (!Array.isArray(sets) || sets.some((set: unknown) => set !== 'plasma' && set !== 'kali-tools')) throw new Error('Unknown package set.');
            return markGuestPackagesInstalled(vmId, sets);
          });
          break;
        case 'vm-open-console': operation = loadVm(vmId).then((vm) => browser.tabs.create({ url: sessionPageUrl(vmId, vm) })); break;
        case 'vm-mark-deleting': operation = markVmForDeletion(vmId); break;
        case 'vm-forget': operation = forgetVm(vmId); break;
        default: return;
      }
    } else return;
    void operation.then(
      (result) => sendResponse(result ?? {}),
      (error: unknown) => sendResponse({ error: errorMessage(error) }),
    );
    return true;
  });

  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (globalSettingsKey in changes) void syncActionIcon();
    const change = changes[vmCatalogKey];
    if (!change?.newValue) return;
    const { machines: former } = vmCatalogFromStorage(change.oldValue);
    const { machines: current } = vmCatalogFromStorage(change.newValue);
    if (current.length !== former.length || current.some(({ id }, index) => id !== former[index]?.id)) {
      const records = current.map(({ id, deleting }) => ({ id, deleting }));
      void browser.runtime.sendMessage({ type: 'vm-catalog-changed', records }).catch(() => {});
    }
    const previousSettings = new Map(former.map(({ id, settings }) => [id, settings]));
    for (const { id, settings } of current) {
      const previous = previousSettings.get(id);
      if (!previous || JSON.stringify(previous) === JSON.stringify(settings)) continue;
      void browser.runtime.sendMessage({ type: 'vm-settings-changed', vmId: id, settings }).catch(() => {});
    }
  });

  browser.runtime.onInstalled.addListener(({ reason }) => {
    if (reason === 'install') {
      void browser.tabs.create({ url: browser.runtime.getURL('/setup.html') }).catch(console.error);
    }
  });

  void browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(console.error);
  void syncActionIcon();
}
