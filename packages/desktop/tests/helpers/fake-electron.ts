/**
 * As much of Electron as the window needs to run in a test: what the app tells
 * it is kept to be read, and what Electron would tell the app is emitted by
 * hand. Used through `vi.mock("electron", …)`.
 */
import { EventEmitter } from "node:events";

import type { ViewMenuItem } from "../../src/main/view-menu.js";

let ids = 0;

class FakeContents extends EventEmitter {
  readonly id = ++ids;
  readonly session = { setPermissionRequestHandler() {}, setPermissionCheckHandler() {} };
  /** Every address the app asked for. */
  readonly asked: string[] = [];
  /** Every message the app sent it. */
  readonly sent: unknown[][] = [];
  url = "";
  readonly navigationHistory = {
    canGoBack: () => false,
    canGoForward: () => false,
    getActiveIndex: () => 0,
    clear: () => {},
  };

  setWindowOpenHandler(): void {}
  getURL(): string {
    return this.url;
  }
  async loadURL(url: string): Promise<void> {
    this.asked.push(url);
  }
  isDestroyed(): boolean {
    return false;
  }
  send(...message: unknown[]): void {
    this.sent.push(message);
  }
  focus(): void {}
  /** The page arrived: the last one asked for, or one the page itself went to. */
  arrive(status = 200, url = this.asked.at(-1) ?? ""): void {
    this.url = url;
    this.emit("did-navigate", {}, url, status);
  }
}

export class BrowserWindow extends EventEmitter {
  static last: BrowserWindow;
  readonly webContents = new FakeContents();
  readonly contentView = { addChildView() {} };
  visible = true;
  focused = false;
  fullScreen = false;

  constructor() {
    super();
    BrowserWindow.last = this;
  }
  show(): void {
    this.visible = true;
  }
  hide(): void {
    this.visible = false;
  }
  focus(): void {}
  isVisible(): boolean {
    return this.visible;
  }
  isFocused(): boolean {
    return this.focused;
  }
  isMinimized(): boolean {
    return false;
  }
  isDestroyed(): boolean {
    return false;
  }
  isFullScreen(): boolean {
    return this.fullScreen;
  }
  /** Leaving takes the system a moment: a test ends it with {@link leftFullScreen}. */
  setFullScreen(): void {}
  leftFullScreen(): void {
    this.fullScreen = false;
    this.emit("leave-full-screen");
  }
  getContentSize(): [number, number] {
    return [1200, 800];
  }
  async loadFile(): Promise<void> {}
  setWindowButtonPosition(): void {}
  setTitleBarOverlay(): void {}
}

export class WebContentsView {
  static last: WebContentsView;
  readonly webContents = new FakeContents();

  constructor() {
    WebContentsView.last = this;
  }
  setVisible(): void {}
  setBounds(): void {}
}

export class Notification extends EventEmitter {
  static shown: Notification[] = [];
  static isSupported(): boolean {
    return true;
  }
  show(): void {
    Notification.shown.push(this);
  }
  close(): void {}
}

export const app = Object.assign(new EventEmitter(), {
  /** The number on the Dock icon. */
  badge: 0,
  quit() {},
  setBadgeCount(count: number): void {
    app.badge = count;
  },
});
export const autoUpdater = new EventEmitter();
export const nativeTheme = Object.assign(new EventEmitter(), { shouldUseDarkColors: true });
export const ipcMain = Object.assign(new EventEmitter(), { handle() {} });
export const dialog = { showMessageBox: async () => ({ response: 0, checkboxChecked: false }) };
export const shell = { openExternal: async () => {} };
export const Menu = {
  template: [] as ViewMenuItem[],
  buildFromTemplate: (template: ViewMenuItem[]) => template,
  setApplicationMenu(template: ViewMenuItem[]): void {
    Menu.template = template;
  },
};

/** Between two windows: nothing of the last one hears what is emitted next. */
export function resetElectron(): void {
  for (const one of [app, autoUpdater, nativeTheme, ipcMain]) one.removeAllListeners();
  Notification.shown = [];
}
