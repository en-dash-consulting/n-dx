/**
 * The desktop window: shell renderer in the window's own web contents, the
 * hub-served dashboard in a WebContentsView laid over the area right of the
 * sidebar and below the title strip. In the new look that view shows the
 * project's new pages instead, over the whole window.
 *
 * Main holds every credential. The token stays inside `HubClient`; a landing
 * nonce is minted per top-level dashboard load and handed straight to
 * `loadURL`. Neither, nor a URL carrying a nonce, is logged or sent to a
 * renderer — log lines name error codes, never URLs.
 *
 * The app owns no process of the hub's. Quitting closes the window and exits;
 * the hub, project servers, MCP sessions and runs carry on. The one exception
 * is the Mac's update at a quiet moment (updater.ts), which stops a hub
 * running from this app's bundle, held and quiet, and starts it again. In the
 * new look on a Mac, closing the window hides it and only Quit exits.
 */

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  app,
  BrowserWindow,
  Menu,
  autoUpdater,
  dialog,
  WebContentsView,
  ipcMain,
  nativeTheme,
  shell,
  type Event as ElectronEvent,
  type IpcMainEvent,
  type MenuItemConstructorOptions,
  type MessageBoxOptions,
  type MessageBoxReturnValue,
  type Session,
} from "electron";

import { dashboardUrl, isAppPage, LANDING_VIEW, runView, sameSelection, selectionFromUrl, showsAppPage, type RunTarget, type Selection } from "../shared/addresses.js";
import {
  IPC,
  parseShellCommand,
  parseTheme,
  type Connection,
  type ShellCommand,
  type ShellState,
  type Theme,
  type WorkspaceSection,
} from "../shared/ipc.js";
import { EMPTY_MONITOR } from "../shared/monitor-model.js";
import {
  appChangedNotice,
  appCheckFailedNotice,
  appLocationNotice,
  hubVersionWarning,
  setupNotice,
  startFailedNotice,
  unresponsiveNotice,
  type SetupNotice,
} from "../shared/setup-model.js";
import { dashboardBounds, wholeWindowBounds } from "../shared/layout.js";
import { titleBarOverlay, trafficLights, windowChrome, windowChromeOptions, type WindowChrome } from "../shared/window-chrome.js";
import { classifyNavigation, permissionGranted } from "../shared/nav-guard.js";
import {
  buildSidebar,
  parseProjectsAnswer,
  parseWorkspacesAnswer,
  projectForDirectory,
  reconcileSelection,
  type HubProject,
  type Workspace,
} from "../shared/sidebar-model.js";
import { updateSource } from "../shared/update-model.js";
import { mayRaise, type Notice } from "../shared/waiting.js";
import type { InstallMode } from "../shared/quiet-update.js";
import { locateHub } from "./connection.js";
import type { HubClient } from "./hub-client.js";
import { runHubCommand, startHubDetached, verifyCodeSignature, type SpawnEnv } from "./hub-launch.js";
import { DesktopUpdateHub, resumeStoppedHub } from "./update-hub.js";
import { anyLocationAllowed, appBundlePath, appLocationProblem, codesignVerifyArgs, isSealedMacApp, sealedNdxEnv } from "./sealed-app.js";
import type { LaunchOptions } from "./launch-options.js";
import { Monitor } from "./monitor.js";
import { closeHides, mayBeOlder, NewLook, OLDER_PROJECT } from "./new-look.js";
import { defaultLocateDeps, locateNdx, type LocatedNdx } from "./ndx-locate.js";
import { localDataDir, prepareBundledNdx } from "./bundled-ndx.js";
import { Notifier } from "./notifier.js";
import { loadPrefs, savePrefs } from "./prefs.js";
import { deriveProjectId, locateCheckout, projectName } from "./project-id.js";
import { QuitGate } from "./quit-gate.js";
import { Updater, fetchFeedText, type UpdatePrompts } from "./updater.js";
import { updateMenuItems } from "./update-menu.js";
import { viewMenuItems, type ViewMenuFacts } from "./view-menu.js";
import { WaitingWatch } from "./waiting-watch.js";

/** Repository list refresh while connected. */
const POLL_MS = 5_000;
/** Reconnect attempts back off to this while no hub answers. */
const MAX_BACKOFF_MS = 30_000;
/** How long a hub started by `ndx start` gets to answer (it may rebuild the web package first). */
const START_TIMEOUT_MS = 120_000;
const START_POLL_MS = 500;
/** The dashboard's own storage (theme, density) survives relaunches here; its sign-in does not. */
const DASHBOARD_PARTITION = "persist:ndx-dashboard";

export interface DesktopOptions {
  ndxHome: string;
  launch: LaunchOptions;
  /** The app's environment: `NDX_BIN` and `PATH` for finding `ndx`, passed on to what it spawns. */
  env: SpawnEnv;
  /** `<userData>/desktop-state.json`. */
  prefsFile: string;
  /** The package's `dist/`. */
  distDir: string;
  /** What the updater needs to know about this copy of the app. */
  build: {
    /** False when running from a source checkout, which never checks for updates. */
    isPackaged: boolean;
    version: string;
    /** Signed for release by `package:mac` (Developer ID) or `package:win` (Authenticode); such a build ignores a test feed. */
    releaseSigned: boolean;
    /** The Developer ID team a release-signed Mac build must still be signed by; null otherwise. */
    teamId: string | null;
    arch: string;
  };
}

function shellQuote(arg: string): string {
  return /^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;
}

function errorCode(err: unknown): string {
  const code = (err as { code?: unknown; errno?: unknown } | null)?.code ?? (err as { errno?: unknown } | null)?.errno;
  return typeof code === "string" || typeof code === "number" ? String(code) : "unknown error";
}

export class Desktop {
  readonly #opts: DesktopOptions;
  readonly #window: BrowserWindow;
  readonly #view: WebContentsView;

  #state: ShellState;
  #client: HubClient | null = null;
  #hubPid: number | null = null;
  #projects: HubProject[] = [];
  #workspaces = new Map<string, Workspace[] | null>();
  /** What the dashboard view shows or is loading; null before the first load. */
  #loaded: Selection | null = null;
  /** The explicit `--project` checkout's worktree root, selected once its workspaces are known. */
  #pendingWorktree: string | null = null;
  /** The checkout to register and select: `--project`, or the folder "Start hub" was given. */
  #projectDir: string | null;
  #registrationDone = false;
  /** Whether `--project` already had its one automatic `ndx start`. */
  #startAttempted = false;
  /** The last `ndx` lookup; repeated on Retry, Start hub and Choose ndx, not on every reconnect. */
  #located: LocatedNdx | null = null;
  /** The `ndx` picked with Choose ndx, remembered between launches. */
  #ndxChoice: string | null;
  #timer: NodeJS.Timeout | null = null;
  #backoff = POLL_MS;
  /** Bumped by each connect; a stale connect's result is dropped. */
  #generation = 0;
  #themeReported = false;
  readonly #monitor: Monitor;
  /**
   * What to open in a project instead of its landing page (a monitor row's run,
   * a notification's page), until it has come or the person chose something
   * else. It outlasts a hub or project that is away and a load that fails.
   */
  #pending: { projectId: string; view: string; asked: boolean } | null = null;
  /**
   * The monitor view a run was opened from. Back returns to it from the page
   * the run opened on (`entryIndex`, the history index it landed at, set on
   * its first navigation) — not from pages the operator went on to.
   */
  #returnTo: { section: WorkspaceSection; entryIndex: number | null } | null = null;
  /** Automatic update checks, remembered between launches. */
  #updateChecks: boolean;
  /** "Install updates", remembered between launches. */
  #installMode: InstallMode;
  /** The hub was stopped for an update: run `ndx hub start` on its port (null: the configured one) once no hub answers. */
  #resumeHub: { port: number | null } | null;
  readonly #updater: Updater;
  /** Quit work done (hold released, hub stopped for a downloaded update): the next quit goes through. */
  readonly #quitGate = new QuitGate((err) => console.warn(`n-dx desktop: the step before quitting failed (${err instanceof Error ? err.name : "error"})`));
  readonly #chrome: WindowChrome;
  #bundled: Promise<string | null> | null = null;
  /** The packaged Mac app, which runs only its own signed n-dx (sealed-app.ts). */
  readonly #sealed: boolean;
  /** The sealed app's check of its own signature, once per launch: null when it passed. A timeout is not kept, so Retry checks again. */
  #integrity: Promise<SetupNotice | null> | null = null;
  /** The theme Windows' caption buttons were last drawn in, and over which bar. */
  #overlayDrawn: string | null = null;
  /** "New look (preview)", remembered between launches. */
  #newLook: boolean;
  readonly #look: NewLook;
  /** The view's page is one of the new pages, and was answered: it brings its own top bar. */
  #appShown = false;
  /** That page says something in it lies over it, as the Guide or the sidebar does in a narrow window. */
  #covered = false;
  /** Bumped by each load; one that another replaced while it was asking is dropped. */
  #loads = 0;
  /** The look was switched: Back may not lead to a page of the other one. */
  #forgetHistory = false;
  /** "Notifications" in the new look, remembered between launches. */
  #notifications: boolean;
  /** When they were turned on while the app was open: what ended before that is not announced. */
  #notifyingSince = 0;
  readonly #notifier = new Notifier();
  readonly #waiting = new WaitingWatch({
    onNotice: (at, notice) => this.#raise(at, notice),
    onCount: (count) => this.#notifier.setCount(count),
  });
  /** The app is on its way out, so closing the window closes it. */
  #quitting = false;
  /** Closing the window hid it. */
  #hidden = false;
  /** The facts the View menu was last built from. */
  #menuBuiltFor = "";

  constructor(opts: DesktopOptions) {
    this.#opts = opts;
    this.#sealed = isSealedMacApp({ isPackaged: opts.build.isPackaged, platform: process.platform });
    const prefs = loadPrefs(opts.prefsFile);
    this.#projectDir = opts.launch.projectDir;
    this.#ndxChoice = prefs.ndxBin;
    this.#updateChecks = prefs.updateChecks;
    this.#installMode = prefs.installUpdates;
    this.#newLook = prefs.newLook;
    this.#notifications = prefs.notifications;
    this.#resumeHub = prefs.resumeHub ? { port: prefs.resumeHubPort } : null;
    this.#state = {
      connection: { kind: "connecting" },
      sidebarOpen: prefs.sidebarOpen,
      view: { kind: "dashboard" },
      repositories: [],
      selection: prefs.selection,
      dashboardVisible: false,
      pageFills: false,
      theme: nativeTheme.shouldUseDarkColors ? "dark" : "light",
      canGoBack: false,
      canGoForward: false,
      monitor: EMPTY_MONITOR,
      grouping: prefs.grouping,
      update: null,
    };
    this.#monitor = new Monitor({
      onUpdate: (model) => {
        this.#state.monitor = model;
        this.#publish();
      },
    });

    this.#chrome = windowChrome(process.platform, this.#state.theme);
    this.#look = new NewLook(this.#chrome.kind, () => {
      void this.#messageBox({ type: "info", ...OLDER_PROJECT, buttons: ["OK"] });
    });
    this.#window = new BrowserWindow({
      width: 1440,
      height: 920,
      minWidth: 900,
      minHeight: 560,
      show: false,
      title: "n-dx",
      ...windowChromeOptions(this.#chrome),
      webPreferences: {
        preload: join(opts.distDir, "preload", "shell.cjs"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        spellcheck: false,
      },
    });
    this.#view = new WebContentsView({
      webPreferences: {
        preload: join(opts.distDir, "preload", "dashboard.cjs"),
        partition: DASHBOARD_PARTITION,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
      },
    });
    this.#window.contentView.addChildView(this.#view);
    this.#view.setVisible(false);

    const { build } = opts;
    this.#updater = new Updater({
      source: updateSource({ isPackaged: build.isPackaged, releaseSigned: build.releaseSigned, arch: build.arch, platform: process.platform, env: opts.env }),
      currentVersion: build.version,
      releaseSigned: build.releaseSigned,
      fetchFeed: (url) => fetchFeedText(url),
      squirrel: autoUpdater,
      openDownload: (url) => shell.openExternal(url),
      prompts: this.#updatePrompts(),
      ...(this.#sealed && { hub: this.#updateHub() }),
      getAutoChecks: () => this.#updateChecks,
      setAutoChecks: (on) => this.#setUpdateChecks(on),
      getInstallMode: () => this.#installMode,
      onChange: () => {
        this.#state.update = this.#updater.status;
        this.#installMenu();
        this.#publish();
      },
      log: (line) => console.warn(line),
    });
    // Squirrel closes the windows first and says `before-quit` only after.
    autoUpdater.on("before-quit-for-update", () => {
      this.#quitting = true;
    });
    app.on("before-quit", (event) => {
      this.#quitting = true;
      // Release the hold, and stop the app's own hub before Squirrel installs a download at this quit.
      if (this.#quitGate.handle(this.#updater, () => app.quit())) event.preventDefault();
    });

    this.#guardShell();
    this.#guardDashboard();
    this.#wireIpc();
    this.#wireDashboardEvents();
    this.#installMenu();

    this.#window.on("resize", () => this.#layout());
    this.#window.on("focus", () => {
      this.#pollNow();
      this.#monitor.pollNow();
    });
    this.#window.on("close", (event) => {
      if (!closeHides({ platform: process.platform, newLook: this.#newLook, quitting: this.#quitting })) return;
      event.preventDefault();
      this.#hide();
    });
    // The Dock icon was pressed. It also comes at launch, before the window is ready to show.
    app.on("activate", () => {
      if (this.#hidden && !this.#window.isDestroyed()) this.focus();
    });
    this.#window.on("closed", () => {
      this.#monitor.stop();
      this.#waiting.stop();
      this.#updater.stop();
    });
    this.#window.once("ready-to-show", () => this.#window.show());
    nativeTheme.on("updated", () => {
      if (this.#themeReported) return;
      this.#state.theme = nativeTheme.shouldUseDarkColors ? "dark" : "light";
      this.#publish();
    });
    // The shell leaves room for the frame's own controls: traffic lights on the left, or Windows' buttons on the right.
    void this.#window.loadFile(join(opts.distDir, "renderer", "index.html"), { query: { chrome: this.#chrome.kind } });
    this.#layout();
  }

  start(): void {
    for (const problem of this.#opts.launch.problems) console.warn(`n-dx desktop: ${problem}`);
    void this.#connect();
    this.#updater.start();
  }

  focus(): void {
    // Not on the window's own "show": leaving full screen says that too, on the way to being hidden.
    this.#hidden = false;
    if (this.#window.isMinimized()) this.#window.restore();
    this.#window.show();
    this.#window.focus();
  }

  /** A full-screen window leaves its space first: hidden in it, it would leave a black screen behind. */
  #hide(): void {
    this.#hidden = true;
    if (!this.#window.isFullScreen()) {
      this.#window.hide();
      return;
    }
    this.#window.once("leave-full-screen", () => {
      // The person may have opened it again meanwhile.
      if (this.#hidden) this.#window.hide();
    });
    this.#window.setFullScreen(false);
  }

  /** A question or message: on the window, or by itself while that is hidden. */
  #messageBox(options: MessageBoxOptions): Promise<MessageBoxReturnValue> {
    return this.#window.isVisible() ? dialog.showMessageBox(this.#window, options) : dialog.showMessageBox(options);
  }

  // ── Security ──────────────────────────────────────────────────────────

  /** The shell renderer never navigates and never opens windows. */
  #guardShell(): void {
    const wc = this.#window.webContents;
    wc.on("will-navigate", (event) => event.preventDefault());
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
    denyAllPermissions(wc.session);
  }

  #origin(): string {
    return this.#client?.origin ?? "";
  }

  #guardDashboard(): void {
    const wc = this.#view.webContents;
    const guardTopLevel = (event: ElectronEvent, url: string) => {
      const verdict = classifyNavigation(url, this.#origin());
      if (verdict === "allow") return;
      event.preventDefault();
      if (verdict === "external") void shell.openExternal(url);
    };
    wc.on("will-navigate", guardTopLevel);
    wc.on("will-redirect", guardTopLevel);
    // Frames inside the dashboard (the Sidecar drawer's extension tabs) stay on
    // the hub too; a foreign frame is simply not loaded.
    wc.on("will-frame-navigate", (details) => {
      if (!details.isMainFrame && classifyNavigation(details.url, this.#origin()) !== "allow") details.preventDefault();
    });
    wc.setWindowOpenHandler(({ url }) => {
      const verdict = classifyNavigation(url, this.#origin());
      if (verdict === "allow") void wc.loadURL(url).catch((err: unknown) => console.warn(`n-dx desktop: dashboard load failed (${errorCode(err)})`));
      else if (verdict === "external") void shell.openExternal(url);
      return { action: "deny" };
    });

    const ses = wc.session;
    ses.setPermissionRequestHandler((_wc, permission, callback, details) => {
      callback(permissionGranted(permission, details.requestingUrl, this.#origin()));
    });
    ses.setPermissionCheckHandler((_wc, permission, requestingOrigin) => permissionGranted(permission, requestingOrigin, this.#origin()));
  }

  // ── IPC ───────────────────────────────────────────────────────────────

  #wireIpc(): void {
    const shellId = this.#window.webContents.id;
    ipcMain.handle(IPC.getState, (event) => (event.sender.id === shellId ? this.#state : null));
    ipcMain.on(IPC.command, (event: IpcMainEvent, raw: unknown) => {
      if (event.sender.id !== shellId) return;
      const command = parseShellCommand(raw);
      if (command) void this.#handle(command);
    });
    ipcMain.on(IPC.dashboardTheme, (event: IpcMainEvent, raw: unknown) => {
      if (event.sender.id !== this.#view.webContents.id) return;
      const theme = parseTheme(raw);
      if (!theme) return;
      this.#themeReported = true;
      if (theme !== this.#state.theme) {
        this.#state.theme = theme;
        this.#publish();
      }
    });
    ipcMain.on(IPC.pageCovered, (event: IpcMainEvent, raw: unknown) => {
      // The preload runs in the view's own page alone. A page that is gone by now has no frame.
      if (event.sender.id !== this.#view.webContents.id || event.senderFrame?.origin !== this.#origin()) return;
      if (typeof raw === "boolean") this.#covered = raw;
    });
  }

  async #handle(command: ShellCommand): Promise<void> {
    switch (command.type) {
      case "select-repo":
        return this.#select({ projectId: command.projectId, worktreeKey: null });
      case "select-worktree":
        return this.#select({ projectId: command.projectId, worktreeKey: command.worktreeKey });
      case "select-section":
        this.#openSection(command.section);
        return;
      case "open-run":
        this.#openRun(command);
        return;
      case "set-grouping":
        this.#state.grouping = command.grouping;
        this.#savePrefs();
        this.#publish();
        return;
      case "toggle-sidebar":
        this.#toggleSidebar();
        return;
      case "back":
        this.#goBack();
        return;
      case "forward":
        this.#goForward();
        return;
      case "retry":
        this.#backoff = POLL_MS;
        return this.#connect({ reprobe: true });
      case "start-hub":
        return this.#startHubFromPicker();
      case "choose-ndx":
        return this.#chooseNdx();
      case "update-now":
        this.#updater.updateNow();
        return;
      case "update-later":
        this.#updater.notNow();
        return;
    }
  }

  /** Ask for a repository folder, then `ndx start` it — only while no hub is connected or starting. */
  async #startHubFromPicker(): Promise<void> {
    if (this.#state.connection.kind !== "disconnected") return;
    const { canceled, filePaths } = await dialog.showOpenDialog(this.#window, {
      title: "Start the n-dx hub",
      message: "Choose a repository folder to start the n-dx hub on.",
      buttonLabel: "Start Hub",
      properties: ["openDirectory"],
    });
    const dir = filePaths[0];
    if (canceled || !dir || this.#state.connection.kind !== "disconnected") return;
    this.#projectDir = dir;
    this.#registrationDone = false;
    this.#backoff = POLL_MS;
    return this.#connect({ reprobe: true, startDir: dir });
  }

  /** Pick the `ndx` binary by hand; remembered, and used after `NDX_BIN`. */
  async #chooseNdx(): Promise<void> {
    // The sealed app runs only its own ndx; no notice there offers this.
    if (this.#sealed) return;
    const { canceled, filePaths } = await dialog.showOpenDialog(this.#window, {
      title: "Choose ndx",
      message: "Choose the ndx command (for example ~/.nvm/versions/node/<version>/bin/ndx).",
      buttonLabel: "Use This ndx",
      properties: ["openFile", "showHiddenFiles"],
    });
    const path = filePaths[0];
    if (canceled || !path) return;
    this.#ndxChoice = path;
    this.#savePrefs();
    this.#backoff = POLL_MS;
    return this.#connect({ reprobe: true });
  }

  // ── Connection ────────────────────────────────────────────────────────

  #connectCommand(): string {
    const port = this.#opts.launch.hubPort;
    const dir = this.#projectDir;
    return ["ndx", "start", ...(port === null ? [] : [`--port=${port}`]), dir ? shellQuote(dir) : "."].join(" ");
  }

  #setConnection(connection: Connection): void {
    this.#state.connection = connection;
    this.#update();
  }

  /**
   * Find the hub; with none recorded, find `ndx` and say what is missing, or
   * start the hub when asked to (`startDir`, or `--project` once).
   *
   * @param reprobe look for `ndx` again instead of reusing the last lookup.
   */
  async #connect({ reprobe = false, startDir = null }: { reprobe?: boolean; startDir?: string | null } = {}): Promise<void> {
    const generation = ++this.#generation;
    this.#clearTimer();
    if (this.#state.connection.kind !== "connected") this.#setConnection({ kind: "connecting" });

    const location = await locateHub(this.#opts.ndxHome, this.#opts.launch.hubPort);
    if (generation !== this.#generation) return;

    if (location.kind === "found") {
      await this.#onConnected(location.client, location.pid, location.buildVersion);
      return;
    }
    if (location.kind === "unresponsive") {
      this.#disconnected(unresponsiveNotice(location.reason));
      return;
    }

    if (this.#sealed) {
      // Nothing of n-dx runs from a bundle whose signature no longer holds, not even `--version`.
      const changed = await this.#checkIntegrity();
      if (generation !== this.#generation) return;
      if (changed) {
        this.#disconnected(changed);
        return;
      }
    }
    if (reprobe || !this.#located) {
      const env = this.#ndxEnv();
      this.#located = await locateNdx(defaultLocateDeps(env, this.#sealed ? null : this.#ndxChoice, await this.#bundledNdx(), this.#sealed));
    }
    if (generation !== this.#generation) return;
    const notice = setupNotice(this.#located.probe, this.#connectCommand(), { sealed: this.#sealed });

    // The hub this app stopped for its update: `ndx hub start` brings it back with its queue.
    // Its own port, where its hand-over waits, whatever this launch asked for.
    const resume = this.#resumeHub;
    if (notice.kind === "hub-stopped" && resume && this.#sealed && !startDir) {
      this.#startAttempted = true;
      const located = this.#located;
      const hubPort = resume.port ?? this.#opts.launch.hubPort;
      await resumeStoppedHub({
        allowed: async () => (await this.#locationAllowsHub()) && generation === this.#generation,
        start: () => this.#startHub(located, null, hubPort ?? location.port, generation, hubPort),
        forget: () => this.#setResumeHub(null),
      });
      return;
    }
    const autoStart = !this.#startAttempted ? this.#projectDir : null;
    const dir = startDir ?? autoStart;
    if (notice.kind === "hub-stopped" && dir) {
      this.#startAttempted = true;
      if (!(await this.#locationAllowsHub())) return;
      if (generation !== this.#generation) return;
      await this.#startHub(this.#located, dir, location.port, generation);
      return;
    }
    this.#disconnected(notice);
  }

  /** The environment `ndx` runs with: without what makes Node load other code, in the sealed app. */
  #ndxEnv(): SpawnEnv {
    return this.#sealed ? sealedNdxEnv(this.#opts.env) : this.#opts.env;
  }

  /** The sealed app's `codesign --verify` of itself; a notice when it failed. */
  #checkIntegrity(): Promise<SetupNotice | null> {
    this.#integrity ??= (async () => {
      const result = await verifyCodeSignature(codesignVerifyArgs(appBundlePath(process.resourcesPath), this.#opts.build.teamId));
      if (result.ok) return null;
      console.warn(`n-dx desktop: the app's signature check failed: ${result.reason}`);
      if (result.timedOut) {
        this.#integrity = null;
        return appCheckFailedNotice(result.reason);
      }
      return appChangedNotice(result.reason);
    })();
    return this.#integrity;
  }

  /**
   * Whether a hub may be started from where the sealed app is. On a disk
   * image, translocated or outside Applications it offers to move the app
   * (which relaunches it) and starts nothing. Always true elsewhere.
   */
  async #locationAllowsHub(): Promise<boolean> {
    if (!this.#sealed || anyLocationAllowed(this.#opts.env, this.#opts.build.releaseSigned)) return true;
    const problem = appLocationProblem(appBundlePath(process.resourcesPath), app.isInApplicationsFolder());
    if (!problem) return true;
    if (await this.#offerMove("The n-dx hub runs from inside the app, so the app starts it only from Applications. Moving it relaunches the app.")) return false;
    this.#disconnected(appLocationNotice(problem));
    return false;
  }

  /** Offer to move the app to Applications; true when it is moving (and relaunching). */
  async #offerMove(detail: string): Promise<boolean> {
    const { response } = await this.#messageBox({
      type: "question",
      buttons: ["Move to Applications", "Not Now"],
      defaultId: 0,
      cancelId: 1,
      message: "Move n-dx Desktop to the Applications folder?",
      detail,
    });
    if (response !== 0) return false;
    try {
      // Relaunches from Applications on success.
      return app.moveToApplicationsFolder();
    } catch (err) {
      console.warn(`n-dx desktop: could not move the app (${errorCode(err)})`);
      return false;
    }
  }

  /** The packaged app's own `ndx`, prepared once; null from a checkout or if it cannot be prepared. */
  #bundledNdx(): Promise<string | null> {
    this.#bundled ??= prepareBundledNdx({
      isPackaged: this.#opts.build.isPackaged,
      resourcesPath: process.resourcesPath,
      platform: process.platform,
      userData: localDataDir(process.platform, process.env, dirname(this.#opts.prefsFile)),
      appVersion: this.#opts.build.version,
    }).catch((err: unknown) => {
      console.warn(`n-dx desktop: could not prepare the built-in ndx (${err instanceof Error ? err.message : String(err)})`);
      this.#bundled = null;
      return null;
    });
    return this.#bundled;
  }

  #disconnected(notice: SetupNotice): void {
    this.#client = null;
    this.#hubPid = null;
    this.#loaded = null;
    this.#monitor.setSource(null);
    this.#state.monitor = EMPTY_MONITOR;
    this.#setConnection({ kind: "disconnected", notice });
    this.#schedule(this.#backoff);
    this.#backoff = Math.min(this.#backoff * 2, MAX_BACKOFF_MS);
  }

  /**
   * `ndx start <dir>` — or with no dir, `ndx hub start` after an update —
   * detached, then wait for the hub it brings up. Never asks it to replace a hub.
   */
  async #startHub(located: LocatedNdx, dir: string | null, port: number, generation: number, hubPort = this.#opts.launch.hubPort): Promise<boolean> {
    const ndx = located.probe.ndx;
    if (!ndx || located.spawnPath === null) return false;
    this.#setConnection({ kind: "starting", projectDir: dir });
    const command = dir === null ? `ndx hub start${hubPort === null ? "" : ` --port=${hubPort}`}` : this.#connectCommand();
    let exitCode: number | null | undefined;
    try {
      const started = await startHubDetached({ ndxBin: ndx.path, projectDir: dir, port: hubPort, env: { ...this.#ndxEnv(), PATH: located.spawnPath } });
      void started.exited.then((code) => {
        exitCode = code;
      });
    } catch (err) {
      this.#disconnected(startFailedNotice(`Could not run ${ndx.path} (${errorCode(err)}).`, command));
      return false;
    }
    console.log(`n-dx desktop: started ${dir === null ? '"ndx hub start"' : `"ndx start" for ${dir}`}; waiting for the hub on port ${port}`);
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, START_POLL_MS));
      if (generation !== this.#generation) return false;
      const location = await locateHub(this.#opts.ndxHome, hubPort);
      if (generation !== this.#generation) return false;
      if (location.kind === "found") {
        await this.#onConnected(location.client, location.pid, location.buildVersion);
        return true;
      }
      // `ndx start` exits 0 once the hub is up; failing first, it will not come.
      if (exitCode !== undefined && exitCode !== 0) {
        this.#disconnected(startFailedNotice(`"ndx start" stopped (${exitCode === null ? "by a signal" : `exit code ${exitCode}`}) before the hub answered.`, command));
        return false;
      }
    }
    this.#disconnected(startFailedNotice(`The hub did not answer within ${START_TIMEOUT_MS / 1000}s of "ndx start".`, command));
    return false;
  }

  async #onConnected(client: HubClient, pid: number, buildVersion: string | null): Promise<void> {
    // A different hub (replaced by a later `ndx start`) has its own sign-in
    // sessions: load the dashboard again with a nonce from it.
    if (this.#hubPid !== pid || this.#client?.port !== client.port) this.#loaded = null;
    this.#client = client;
    this.#hubPid = pid;
    this.#backoff = POLL_MS;
    const warning = hubVersionWarning(buildVersion);
    if (warning && this.#state.connection.kind !== "connected") console.warn(`n-dx desktop: ${warning}`);
    this.#state.connection = { kind: "connected", port: client.port, warning };
    if (!this.#registrationDone && this.#projectDir) await this.#ensureRegistered(client, this.#projectDir);
    await this.#refresh();
    // A hub left running from a runtime this app was updated away from restarts at the next quiet moment.
    if (this.#sealed) void this.#updater.checkRunningHub();
  }

  /**
   * Make sure the explicit `--project` checkout is registered, through
   * `POST /api/hub/projects` only: a live hub is never restarted or replaced.
   */
  async #ensureRegistered(client: HubClient, dir: string): Promise<void> {
    const projects = parseProjectsAnswer((await client.projects()).body);
    if (!projects) return;
    this.#registrationDone = true;
    const checkout = locateCheckout(dir);
    const byWorktree = projectForDirectory(projects, checkout.worktree);
    let projectId = byWorktree?.id ?? null;
    if (!projectId) {
      const byRepo = projectForDirectory(projects, checkout.repoRoot);
      const name = byRepo?.name ?? projectName(checkout.repoRoot);
      const id = byRepo?.id ?? deriveProjectId(name, { repoRoot: checkout.repoRoot, remoteUrl: checkout.remoteUrl, registered: projects });
      const { status, body } = await client.register({
        id,
        name,
        repoRoot: checkout.repoRoot,
        ...(checkout.worktree !== checkout.repoRoot && { worktree: checkout.worktree }),
      });
      if (status === 200 || status === 201) {
        console.log(`n-dx desktop: registered ${checkout.worktree} with the hub as "${id}"`);
        projectId = id;
      } else {
        const why = (body as { error?: unknown } | null)?.error;
        console.warn(`n-dx desktop: registering ${checkout.worktree} failed (HTTP ${status || "unreachable"})${typeof why === "string" ? `: ${why}` : ""}`);
      }
    }
    if (projectId) {
      this.#state.selection = { projectId, worktreeKey: null };
      this.#pendingWorktree = checkout.worktree === checkout.repoRoot ? null : checkout.worktree;
      this.#savePrefs();
    }
  }

  // ── Repository list ───────────────────────────────────────────────────

  async #refresh(): Promise<void> {
    const client = this.#client;
    if (!client) return;
    const answer = await client.projects();
    if (client !== this.#client) return;
    if (answer.status === 0) {
      // The hub went away, or was replaced: find it again.
      void this.#connect();
      return;
    }
    const projects = parseProjectsAnswer(answer.body);
    if (answer.status !== 200 || !projects) {
      console.warn(`n-dx desktop: the hub's project list answered HTTP ${answer.status}`);
      this.#schedule(POLL_MS);
      return;
    }

    const workspaces = new Map<string, Workspace[] | null>();
    await Promise.all(
      projects
        .filter((p) => p.state === "healthy")
        .map(async (p) => {
          const res = await client.workspaces(p.id);
          workspaces.set(p.id, res.status === 200 ? parseWorkspacesAnswer(res.body) : null);
        }),
    );
    if (client !== this.#client) return;
    this.#projects = projects;
    this.#workspaces = workspaces;
    this.#monitor.setInventory(projects, workspaces);
    // A new client is a (re)connected hub: the monitor reads it at once.
    this.#monitor.setSource(client);

    const pending = this.#pendingWorktree;
    const selection = this.#state.selection;
    if (pending && selection) {
      const known = workspaces.get(selection.projectId);
      if (known) {
        const match = known.find((w) => w.path === pending);
        if (match && !match.isAnchor) this.#state.selection = { projectId: selection.projectId, worktreeKey: match.key };
        this.#pendingWorktree = null;
      }
    }
    const reconciled = reconcileSelection(this.#state.selection, projects, workspaces);
    if (!sameSelection(reconciled, this.#state.selection)) {
      this.#state.selection = reconciled;
      this.#savePrefs();
    }
    this.#update();
    this.#schedule(POLL_MS);
  }

  #schedule(delay: number): void {
    this.#clearTimer();
    this.#timer = setTimeout(() => {
      this.#timer = null;
      if (this.#state.connection.kind === "connected") void this.#refresh();
      else if (this.#state.connection.kind === "disconnected") void this.#connect();
    }, delay);
  }

  #clearTimer(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = null;
  }

  #pollNow(): void {
    const kind = this.#state.connection.kind;
    if (kind === "connected") void this.#refresh();
    else if (kind === "disconnected") void this.#connect();
  }

  // ── Selection and the dashboard view ──────────────────────────────────

  #openSection(section: WorkspaceSection): void {
    this.#returnTo = null;
    this.#pending = null;
    this.#state.view = { kind: "section", section };
    this.#update();
  }

  async #select(selection: Selection): Promise<void> {
    this.#returnTo = null;
    // Pressing the very project whose page still waits for it is no other choice.
    if (this.#loaded !== null || !sameSelection(selection, this.#state.selection)) this.#pending = null;
    // In the new look, pressing a project in the sidebar leads from its dashboard back to its new pages.
    if (this.#newLook && !this.#appShown && !this.#look.isOlder(selection.projectId)) this.#loaded = null;
    const wasSection = this.#state.view.kind === "section";
    this.#state.view = { kind: "dashboard" };
    if (!sameSelection(selection, this.#state.selection)) {
      this.#state.selection = selection;
      this.#savePrefs();
    } else if (!wasSection && sameSelection(selection, this.#loaded)) {
      // Already showing it.
      return;
    }
    this.#update();
  }

  #selectedReachable(): boolean {
    return this.#state.repositories.some((r) => r.selected && r.status === "reachable");
  }

  /**
   * A monitor row: select its repository and worktree, and open the run's page
   * (`runView`) in the dashboard. Only a registered project id is followed.
   */
  #openRun(target: RunTarget): void {
    if (!this.#projects.some((p) => p.id === target.projectId)) return;
    const from = this.#state.view;
    this.#returnTo = from.kind === "section" ? { section: from.section, entryIndex: null } : null;
    const selection: Selection = { projectId: target.projectId, worktreeKey: target.worktreeKey };
    if (!sameSelection(selection, this.#state.selection)) {
      this.#state.selection = selection;
      this.#savePrefs();
    }
    this.#state.view = { kind: "dashboard" };
    // Load even when this worktree's dashboard is already showing: the page differs.
    this.#loaded = null;
    this.#pending = { projectId: target.projectId, view: runView(target), asked: false };
    this.#update();
  }

  /** Load the selected project again: on `view`, or with null where the look opens it. */
  #reopen(view: string | null): void {
    this.#returnTo = null;
    this.#state.view = { kind: "dashboard" };
    this.#loaded = null;
    const { selection } = this.#state;
    this.#pending = view !== null && selection ? { projectId: selection.projectId, view, asked: false } : null;
    this.#update();
  }

  #openNewPages(): void {
    const { selection } = this.#state;
    if (selection) this.#look.forget(selection.projectId);
    this.#reopen(null);
  }

  /** The other look for the same project; a monitor view stays until a project is opened. */
  #setNewLook(on: boolean): void {
    if (on === this.#newLook) return;
    this.#newLook = on;
    this.#savePrefs();
    this.#forgetHistory = this.#loaded !== null;
    this.#returnTo = null;
    this.#pending = null;
    this.#loaded = null;
    this.#update();
  }

  // ── What waits for the person ─────────────────────────────────────────

  /** Follow every project while the new look is on, and nothing while it is off. */
  #followWaiting(): void {
    if (!this.#newLook) {
      this.#waiting.stop();
      return;
    }
    this.#waiting.follow(this.#state.connection.kind === "connected" ? this.#client : null, this.#projects, this.#state.selection);
  }

  #setNotifications(on: boolean): void {
    if (on === this.#notifications) return;
    this.#notifications = on;
    if (on) this.#notifyingSince = Date.now();
    this.#savePrefs();
    this.#installMenu();
  }

  /** The address of the new page on show, or null while the window shows anything else. */
  #appUrl(): string | null {
    return this.#appShown && this.#state.dashboardVisible ? this.#view.webContents.getURL() : null;
  }

  #raise(at: Selection, notice: Notice): void {
    const inFront = {
      notifications: this.#notifications,
      since: this.#notifyingSince,
      focused: this.#window.isFocused(),
      url: this.#covered ? null : this.#appUrl(),
      origin: this.#origin(),
    };
    if (!mayRaise(at, notice, inFront)) return;
    this.#notifier.show(JSON.stringify([at.projectId, at.worktreeKey, notice.about]), notice, () => this.#openNotice(at, notice.page));
  }

  /** A notification was pressed, maybe long after it came: only a project that is still registered is opened. */
  #openNotice(at: Selection, page: string): void {
    if (this.#window.isDestroyed()) return;
    this.focus();
    if (!this.#newLook || !this.#projects.some((p) => p.id === at.projectId)) return;
    // A copy that is gone leads to the project's own folder.
    const selection = reconcileSelection(at, this.#projects, this.#workspaces) ?? at;
    const url = this.#appUrl();
    // Loading the page again would lose what is typed in it. One that is covered uncovers itself.
    if (url !== null && showsAppPage(url, this.#origin(), selection, page)) {
      if (this.#covered) this.#view.webContents.send(IPC.uncoverPage);
      return;
    }
    if (!sameSelection(selection, this.#state.selection)) {
      this.#state.selection = selection;
      this.#savePrefs();
    }
    this.#reopen(this.#look.pageView(page));
  }

  /** Rebuild the sidebar, load the dashboard when the selection moved, place the view, publish. */
  #update(): void {
    this.#state.repositories = buildSidebar(this.#projects, this.#workspaces, this.#state.selection);
    const { selection, connection, view } = this.#state;
    // Its project is gone, or another one was opened.
    if (this.#pending && this.#pending.projectId !== selection?.projectId) this.#pending = null;
    if (connection.kind === "connected" && view.kind === "dashboard" && selection && !sameSelection(selection, this.#loaded) && this.#selectedReachable()) {
      void this.#loadDashboard(selection, this.#pending?.view);
    }
    this.#state.dashboardVisible = connection.kind === "connected" && view.kind === "dashboard" && this.#loaded !== null;
    const history = this.#view.webContents.navigationHistory;
    this.#state.canGoBack = view.kind === "dashboard" && (this.#returnTo !== null || history.canGoBack());
    this.#state.canGoForward = view.kind === "dashboard" && history.canGoForward();
    this.#monitor.setVisible(view.kind === "section");
    this.#followWaiting();
    this.#fitFrame();
    this.#layout();
    this.#publish();
  }

  /**
   * @param refusedAt the history index of a new page that was just refused: only an older project
   *   moves on to its dashboard, since a worktree that is gone or a page that isn't signed in is refused too.
   */
  async #loadDashboard(selection: Selection, view?: string, refusedAt?: number): Promise<void> {
    const client = this.#client;
    if (!client) return;
    const load = ++this.#loads;
    this.#loaded = selection;
    if (this.#pending) this.#pending.asked = false;
    const replaced = () => client !== this.#client || load !== this.#loads || !sameSelection(selection, this.#loaded);
    if (this.#newLook && view === undefined) {
      view = await this.#look.viewFor(client, selection.projectId, replaced);
      if (replaced()) return;
      if (refusedAt !== undefined && view !== undefined) return;
    }
    const nonce = await client.mintNonce();
    if (replaced()) return;
    if (this.#pending) this.#pending.asked = true;
    try {
      await this.#view.webContents.loadURL(dashboardUrl(client.port, selection, nonce, view));
      const history = this.#view.webContents.navigationHistory;
      if (refusedAt !== undefined && history.getActiveIndex() > refusedAt) {
        // Back would land on the refused page and be sent here again.
        history.removeEntryAtIndex(refusedAt);
        this.#update();
      }
    } catch (err) {
      // The error text quotes the URL, nonce included: report the code only.
      console.warn(`n-dx desktop: dashboard load failed (${errorCode(err)})`);
    }
  }

  #wireDashboardEvents(): void {
    const wc = this.#view.webContents;
    const onNavigated = (url: string) => {
      if (this.#returnTo && this.#returnTo.entryIndex === null) this.#returnTo.entryIndex = wc.navigationHistory.getActiveIndex();
      // The dashboard's own workspace switcher, a deep link, back/forward:
      // follow whichever repository and worktree the page now shows.
      const shown = selectionFromUrl(url, this.#origin());
      if (shown && !sameSelection(shown, this.#state.selection)) {
        this.#state.selection = shown;
        this.#savePrefs();
      }
      if (shown) this.#loaded = shown;
      this.#update();
    };
    wc.on("did-navigate", (_event, url, status) => {
      // Another document: it says so itself once it is covered.
      this.#covered = false;
      if (this.#pending) {
        // The page that is being left went somewhere: the one that is waited for is still to come.
        if (this.#loaded === null || !this.#pending.asked) return;
        // The hub's answer for a project whose server is gone, before its list says so.
        if (status === 502 || status === 503) {
          this.#loadFailed();
          return;
        }
        this.#pending = null;
      }
      if (this.#forgetHistory) {
        this.#forgetHistory = false;
        wc.navigationHistory.clear();
      }
      // The hub's "starting" page and a refusal have no bar of their own, so they stay inside the shell.
      const appPage = isAppPage(url, this.#origin());
      this.#appShown = appPage && status < 400;
      onNavigated(url);
      const shown = appPage ? selectionFromUrl(url, this.#origin()) : null;
      if (!shown) return;
      if (this.#appShown) this.#look.forget(shown.projectId);
      // A link between the new pages, or a server that was starting, can end at an older project unasked.
      else if (mayBeOlder(status) && this.#newLook && this.#projects.some((p) => p.id === shown.projectId)) {
        void this.#loadDashboard(shown, undefined, wc.navigationHistory.getActiveIndex());
      }
    });
    wc.on("did-navigate-in-page", (_event, url, isMainFrame) => {
      if (isMainFrame && !this.#pending) onNavigated(url);
    });
    wc.on("did-fail-load", (_event, code, _description, _url, isMainFrame) => {
      // -3 is ERR_ABORTED: a navigation replaced by another, not a failure.
      if (!isMainFrame || code === -3) return;
      console.warn(`n-dx desktop: the dashboard failed to load (error ${code})`);
      this.#loadFailed();
    });
    wc.on("render-process-gone", (_event, details) => {
      console.warn(`n-dx desktop: the dashboard renderer exited (${details.reason})`);
      this.#loaded = null;
      this.#appShown = false;
      this.#update();
    });
  }

  /** The next look at the hub's list loads it again. */
  #loadFailed(): void {
    this.#loaded = null;
    this.#leaveApp();
    this.#schedule(POLL_MS);
  }

  /** The new pages are gone from the view: the shell's own strip and sidebar are needed again. */
  #leaveApp(): void {
    if (!this.#appShown) return;
    this.#appShown = false;
    this.#fitFrame();
    this.#layout();
    this.#publish();
  }

  #goBack(): void {
    if (this.#state.view.kind !== "dashboard") return;
    const history = this.#view.webContents.navigationHistory;
    const back = this.#returnTo;
    if (back && (back.entryIndex === null || history.getActiveIndex() <= back.entryIndex)) {
      // Back to the monitor view the run was opened from; the renderer keeps its grouping and scroll.
      this.#openSection(back.section);
      return;
    }
    if (!history.canGoBack()) return;
    this.#pending = null;
    history.goBack();
  }

  #goForward(): void {
    const history = this.#view.webContents.navigationHistory;
    if (this.#state.view.kind !== "dashboard" || !history.canGoForward()) return;
    this.#pending = null;
    history.goForward();
  }

  #toggleSidebar(): void {
    this.#state.sidebarOpen = !this.#state.sidebarOpen;
    this.#savePrefs();
    this.#layout();
    this.#publish();
  }

  /** Whether the view takes the whole window: only for the new pages, and only in the new look. */
  #wholeWindow(): boolean {
    return this.#newLook && this.#appShown;
  }

  /** Fit what surrounds the view, the frame's buttons and the menu, to the page that shows. */
  #fitFrame(): void {
    const fills = this.#state.dashboardVisible && this.#wholeWindow();
    if (fills !== this.#state.pageFills) {
      this.#state.pageFills = fills;
      if (this.#chrome.kind === "mac") this.#window.setWindowButtonPosition(trafficLights(fills));
      // The shell is out of reach under the page, so it may not keep the keyboard.
      if (fills && this.#window.isFocused()) this.#view.webContents.focus();
    }
    if (this.#menuBuiltFor !== JSON.stringify(this.#menuFacts())) this.#installMenu();
  }

  #layout(): void {
    const [width, height] = this.#window.getContentSize();
    const { dashboardVisible, sidebarOpen } = this.#state;
    this.#view.setBounds(this.#wholeWindow() ? wholeWindowBounds(width, height, dashboardVisible) : dashboardBounds(width, height, sidebarOpen));
    this.#view.setVisible(this.#state.dashboardVisible);
  }

  #publish(): void {
    // Windows draws its caption buttons itself; keep them in the colours of the bar they are on.
    const { theme, pageFills } = this.#state;
    const overlay = `${theme} ${pageFills}`;
    if (this.#chrome.kind === "windows" && this.#overlayDrawn !== overlay && !this.#window.isDestroyed()) {
      this.#overlayDrawn = overlay;
      this.#window.setTitleBarOverlay(titleBarOverlay(theme, pageFills));
    }
    const wc = this.#window.webContents;
    if (!wc.isDestroyed()) wc.send(IPC.state, this.#state);
  }

  #savePrefs(): void {
    try {
      savePrefs(this.#opts.prefsFile, {
        sidebarOpen: this.#state.sidebarOpen,
        selection: this.#state.selection,
        grouping: this.#state.grouping,
        ndxBin: this.#ndxChoice,
        updateChecks: this.#updateChecks,
        installUpdates: this.#installMode,
        resumeHub: this.#resumeHub !== null,
        resumeHubPort: this.#resumeHub?.port ?? null,
        newLook: this.#newLook,
        notifications: this.#notifications,
      });
    } catch (err) {
      console.warn(`n-dx desktop: could not save ${this.#opts.prefsFile} (${errorCode(err)})`);
    }
  }

  // ── Updates ───────────────────────────────────────────────────────────

  #setUpdateChecks(on: boolean): void {
    if (on === this.#updateChecks) return;
    this.#updateChecks = on;
    this.#savePrefs();
    this.#installMenu();
  }

  #setInstallMode(mode: InstallMode): void {
    if (mode === this.#installMode) return;
    this.#installMode = mode;
    this.#savePrefs();
    this.#state.update = this.#updater.status;
    this.#installMenu();
    this.#publish();
  }

  #setResumeHub(resume: { port: number | null } | null): void {
    if (resume?.port === this.#resumeHub?.port && (resume === null) === (this.#resumeHub === null)) return;
    this.#resumeHub = resume;
    this.#savePrefs();
  }

  /** The running hub for the Mac's quiet-moment update; the sealed app only. */
  #updateHub(): DesktopUpdateHub {
    return new DesktopUpdateHub({
      blocked: () => this.#updateBlocked(),
      locate: () => locateHub(this.#opts.ndxHome, this.#opts.launch.hubPort),
      appBundle: appBundlePath(process.resourcesPath),
      exists: existsSync,
      ndx: async () => {
        this.#located ??= await locateNdx(defaultLocateDeps(this.#ndxEnv(), null, await this.#bundledNdx(), true));
        const ndx = this.#located.probe.ndx;
        return ndx && this.#located.spawnPath !== null ? { bin: ndx.path, env: { ...this.#ndxEnv(), PATH: this.#located.spawnPath } } : null;
      },
      hubPort: this.#opts.launch.hubPort,
      run: (bin, args, env) => runHubCommand(bin, args, env),
      setResumeAfterUpdate: (resume) => this.#setResumeHub(resume),
      onStarted: () => {
        this.#setResumeHub(null);
        void this.#connect();
      },
      log: (line) => console.warn(line),
    });
  }

  /**
   * Whether this copy must not update in place: nothing runs while its own
   * signature check fails, and an app on a disk image, translocated or
   * outside Applications cannot be replaced, so it offers the move instead.
   */
  async #updateBlocked(): Promise<boolean> {
    if (await this.#checkIntegrity()) return true;
    if (anyLocationAllowed(this.#opts.env, this.#opts.build.releaseSigned)) return false;
    if (!appLocationProblem(appBundlePath(process.resourcesPath), app.isInApplicationsFolder())) return false;
    await this.#offerMove("An update can only be installed over the app in Applications. Moving it relaunches the app; the hub and agent runs keep going.");
    return true;
  }

  /** Native message boxes: their text is never markup, so the feed's name and notes show as plain text. */
  #updatePrompts(): UpdatePrompts {
    const show = (options: MessageBoxOptions) => this.#messageBox(options);
    return {
      ask: async (version, reason, signal) => {
        const options: MessageBoxOptions =
          reason === "busy"
            ? {
                type: "question",
                message: `Version ${version} is waiting for a quiet moment`,
                detail:
                  "Agents have kept running through three tries of an hour each. Pause new tasks until the running ones finish, then update? Running tasks are never stopped. If you choose Later, you are asked again tomorrow.",
                buttons: ["Pause and Update", "Later"],
              }
            : {
                type: "question",
                message: `Install version ${version} now?`,
                detail:
                  "No agent run is in progress and new tasks are paused. n-dx Desktop and the n-dx hub restart on the new version, and the queue and loops carry on where they stopped. If you choose Later, work resumes now and you are asked again tomorrow.",
                buttons: ["Update Now", "Later"],
              };
        const { response } = await show({ ...options, defaultId: 0, cancelId: 1, signal });
        return signal.aborted ? null : response === 0;
      },
      offer: async (offer, current, autoChecks) => {
        const { response, checkboxChecked } = await show({
          type: "info",
          message: `Version ${offer.version} is available`,
          detail: [`You have version ${current}. Nothing is downloaded until you choose Update.`, offer.notes].filter(Boolean).join("\n\n"),
          buttons: ["Update", "Not Now"],
          defaultId: 0,
          cancelId: 1,
          checkboxLabel: "Check for updates automatically",
          checkboxChecked: autoChecks,
        });
        return { update: response === 0, autoChecks: checkboxChecked };
      },
      inform: async (message, detail) => {
        await show({ type: "info", message, ...(detail && { detail }), buttons: ["OK"] });
      },
    };
  }

  // ── Menu ──────────────────────────────────────────────────────────────

  #updateMenuItems(): MenuItemConstructorOptions[] {
    const updater = this.#updater;
    return updateMenuItems({
      status: updater.status,
      checking: updater.checking,
      available: updater.available,
      installsWithSquirrel: updater.installsWithSquirrel,
      autoChecks: this.#updateChecks,
      installMode: this.#installMode,
      updateNow: () => updater.updateNow(),
      check: () => void updater.check({ manual: true }),
      notNow: () => updater.notNow(),
      setAutoChecks: (on) => this.#setUpdateChecks(on),
      setInstallMode: (mode) => this.#setInstallMode(mode),
    });
  }

  #menuFacts(): ViewMenuFacts {
    const { pageFills, connection, selection } = this.#state;
    const hasProject = connection.kind === "connected" && selection !== null;
    return { newLook: this.#newLook, pageFills, hasProject, notifications: this.#notifications };
  }

  #installMenu(): void {
    const facts = this.#menuFacts();
    this.#menuBuiltFor = JSON.stringify(facts);
    const template: MenuItemConstructorOptions[] = [
      {
        role: "appMenu",
        submenu: [
          { role: "about" },
          { type: "separator" },
          ...this.#updateMenuItems(),
          { type: "separator" },
          { role: "services" },
          { type: "separator" },
          { role: "hide" },
          { role: "hideOthers" },
          { role: "unhide" },
          { type: "separator" },
          { role: "quit" },
        ],
      },
      { role: "editMenu" },
      {
        label: "View",
        submenu: viewMenuItems(facts, {
          toggleSidebar: () => this.#toggleSidebar(),
          back: () => this.#goBack(),
          forward: () => this.#goForward(),
          reload: () => this.#view.webContents.reload(),
          developerTools: () => this.#view.webContents.toggleDevTools(),
          setNewLook: (on) => this.#setNewLook(on),
          openDashboard: () => this.#reopen(LANDING_VIEW),
          openNewPages: () => this.#openNewPages(),
          openSection: (section) => this.#openSection(section),
          setNotifications: (on) => this.#setNotifications(on),
        }),
      },
      { role: "windowMenu" },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  }
}

function denyAllPermissions(ses: Session): void {
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  ses.setPermissionCheckHandler(() => false);
}
