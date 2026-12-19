export interface ActivatableWindow {
  isDestroyed: () => boolean;
  isMinimized: () => boolean;
  restore: () => void;
  isVisible: () => boolean;
  show: () => void;
  focus: () => void;
}

interface TrayWindow extends ActivatableWindow {
  isFullScreen: () => boolean;
  setFullScreen: (value: boolean) => void;
  isMaximized: () => boolean;
  maximize: () => void;
  hide: () => void;
}

const trayPresentation = new WeakMap<ActivatableWindow, () => void>();

/** Leave full screen before hiding, retaining the presentation for the next restore. */
export function hideWindowToTray(window: TrayWindow): void {
  if (window.isFullScreen()) {
    trayPresentation.set(window, () => window.setFullScreen(true));
    window.setFullScreen(false);
  } else if (window.isMaximized()) {
    trayPresentation.set(window, () => {
      if (!window.isMaximized()) {
        window.maximize();
      }
    });
  } else {
    trayPresentation.delete(window);
  }
  window.hide();
}

/**
 * Restores and focuses an existing window if it is not destroyed.
 * Handles restoring from minimized state and showing from hidden state.
 *
 * @returns true if the window was restored and focused, false if the window was destroyed.
 */
export function restoreExistingWindow(window: ActivatableWindow): boolean {
  if (window.isDestroyed()) {
    return false;
  }

  if (window.isMinimized()) {
    window.restore();
  }

  if (!window.isVisible()) {
    window.show();
  }

  const restorePresentation = trayPresentation.get(window);
  trayPresentation.delete(window);
  restorePresentation?.();
  window.focus();
  return true;
}

/** A hidden launch needs a usable tray to remain reachable. */
export function restoreHiddenStartupWindow(window: ActivatableWindow, trayReady: boolean): void {
  if (!trayReady && !window.isDestroyed() && !window.isVisible()) {
    restoreExistingWindow(window);
  }
}
