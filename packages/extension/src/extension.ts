import * as vscode from 'vscode';
import { BUILTIN_CATALOG, type CompanionInstance } from '@meme-companion/shared';
import { GALLERY_VIEW_ID, MemeGalleryProvider } from './galleryProvider';
import { OverlayClient } from './overlayClient';
import { StateStore } from './stateStore';

let activeOverlayClient: OverlayClient | null = null;

function getPoseCycleMs(): number {
  const raw = vscode.workspace
    .getConfiguration('memeCompanion')
    .get<number>('poseCycleMs', 2500);
  return Number.isFinite(raw) && raw >= 500 ? Math.min(30000, Math.round(raw)) : 2500;
}

function getAutoRestore(): boolean {
  return vscode.workspace
    .getConfiguration('memeCompanion')
    .get<boolean>('autoRestore', true);
}

function updateStatusBar(
  item: vscode.StatusBarItem,
  companions: CompanionInstance[],
  overlayClient: OverlayClient,
): void {
  const status = overlayClient.getStatus();
  const savedCount = overlayClient.getSavedCompanions().length;

  if (status.state !== 'connected') {
    if (status.state === 'missing-runtime') {
      item.text = '$(sparkle) Meme Companion';
      item.tooltip = 'Meme Companion (Overlay runtime missing — click to open Gallery)';
      return;
    }
    if (companions.length > 0) {
      item.text = `$(sparkle) Meme (${companions.length} standby)`;
      item.tooltip = `Meme Companion in Standby (${companions.length} saved) — click to restore floating companions`;
      return;
    }
    item.text = '$(sparkle) Meme Companion';
    item.tooltip =
      savedCount > 0
        ? `Open Meme Companion Character Gallery (${savedCount} saved in Standby)`
        : 'Open Meme Companion Character Gallery';
    return;
  }

  if (companions.length === 0) {
    item.text = '$(sparkle) Meme Companion';
    item.tooltip = 'Open Meme Companion Character Gallery';
    return;
  }

  const visibleCount = companions.filter((c) => c.visible).length;
  if (visibleCount === 0) {
    item.text = `$(eye-closed) Meme (${companions.length} hidden)`;
    item.tooltip = 'Click to show all floating Meme Companions';
  } else {
    item.text = `$(sparkle) Meme (${visibleCount})`;
    item.tooltip = 'Click to hide/show all floating Meme Companions';
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const stateStore = new StateStore(context.globalStorageUri.fsPath);
  const overlayClient = new OverlayClient({
    extensionPath: context.extensionPath,
    stateStore,
    getConfiguredOverlayPath: () =>
      vscode.workspace
        .getConfiguration('memeCompanion')
        .get<string>('overlayPath', ''),
    getPoseCycleMs,
    getAutoRestore,
  });
  activeOverlayClient = overlayClient;

  const galleryProvider = new MemeGalleryProvider(
    context.extensionUri,
    stateStore,
    overlayClient,
  );

  const statusBarItem = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Right,
    100,
  );
  statusBarItem.command = 'memeCompanion.statusBarAction';
  updateStatusBar(statusBarItem, overlayClient.getCompanions(), overlayClient);
  statusBarItem.show();

  const refreshUi = (): void => {
    const companions = overlayClient.getCompanions();
    updateStatusBar(statusBarItem, companions, overlayClient);
    galleryProvider.notifyStateChanged();
  };

  overlayClient.on('state-sync', () => {
    refreshUi();
  });

  overlayClient.on('status', (status) => {
    const companions = overlayClient.getCompanions();
    updateStatusBar(statusBarItem, companions, overlayClient);
    galleryProvider.notifyStatusChanged(status);
  });

  overlayClient.on('open-gallery', () => {
    void vscode.commands.executeCommand('memeCompanion.openGallery');
  });

  overlayClient.on('overlay-error', (message: string) => {
    void vscode.window.showWarningMessage(`Meme Companion: ${message}`);
  });

  context.subscriptions.push(
    statusBarItem,
    vscode.window.registerWebviewViewProvider(GALLERY_VIEW_ID, galleryProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      let changed = false;
      if (e.affectsConfiguration('memeCompanion.overlayPath')) {
        overlayClient.refreshRuntimeStatus();
        changed = true;
      }
      if (e.affectsConfiguration('memeCompanion.poseCycleMs')) {
        void overlayClient.setConfig({ poseCycleMs: getPoseCycleMs() });
        changed = true;
      }
      if (e.affectsConfiguration('memeCompanion.autoRestore')) {
        overlayClient.syncOfflineCompanions();
        changed = true;
      }
      if (changed) {
        refreshUi();
      }
    }),
    vscode.window.onDidChangeWindowState((e) => {
      if (e.focused && !overlayClient.isConnected()) {
        void overlayClient.tryConnectExisting().then((connected) => {
          if (connected) {
            refreshUi();
          }
        });
      }
    }),
    vscode.commands.registerCommand('memeCompanion.openGallery', async () => {
      await vscode.commands.executeCommand(`${GALLERY_VIEW_ID}.focus`);
    }),
    vscode.commands.registerCommand('memeCompanion.summonDefault', async () => {
      const defaultPack = BUILTIN_CATALOG[0];
      const res = await galleryProvider.summonCatalogItem(defaultPack);
      if (!res.ok) {
        const action = await vscode.window.showWarningMessage(
          `Meme Companion: ${res.reason || 'Could not summon Aemeath.'}`,
          'Open Gallery',
        );
        if (action === 'Open Gallery') {
          await vscode.commands.executeCommand('memeCompanion.openGallery');
        }
      }
    }),
    vscode.commands.registerCommand('memeCompanion.toggleAllVisibility', async () => {
      if (!overlayClient.isConnected()) {
        const saved = overlayClient.getSavedCompanions();
        if (saved.length === 0) {
          await vscode.commands.executeCommand('memeCompanion.openGallery');
          return;
        }
        await overlayClient.restoreOverlay(true);
        refreshUi();
        return;
      }
      const current = overlayClient.getCompanions();
      if (current.length === 0) {
        await vscode.commands.executeCommand('memeCompanion.openGallery');
        return;
      }
      const anyVisible = current.some((c) => c.visible);
      await overlayClient.setAllVisibility(!anyVisible);
      refreshUi();
    }),
    vscode.commands.registerCommand('memeCompanion.hideAll', async () => {
      await overlayClient.setAllVisibility(false);
      refreshUi();
    }),
    vscode.commands.registerCommand('memeCompanion.stopOverlay', async () => {
      await overlayClient.shutdownOverlay();
      refreshUi();
      void vscode.window.showInformationMessage('Meme Companion overlay stopped.');
    }),
    vscode.commands.registerCommand('memeCompanion.installOverlayRuntime', async () => {
      await galleryProvider.installOverlayRuntimeWithProgress();
      refreshUi();
    }),
    vscode.commands.registerCommand('memeCompanion.statusBarAction', async () => {
      const current = overlayClient.getCompanions();
      if (current.length === 0) {
        await vscode.commands.executeCommand('memeCompanion.openGallery');
        return;
      }
      await vscode.commands.executeCommand('memeCompanion.toggleAllVisibility');
    }),
  );

  const autoRestore = getAutoRestore();
  const savedCompanions = stateStore.loadState().companions;

  if (autoRestore && savedCompanions.length > 0) {
    void overlayClient.ensureConnected().then(() => {
      refreshUi();
    });
  } else {
    void overlayClient.tryConnectExisting().then((connected) => {
      if (connected) {
        refreshUi();
      }
    });
  }
}

export function deactivate(): void {
  if (activeOverlayClient) {
    activeOverlayClient.dispose();
    activeOverlayClient = null;
  }
}
