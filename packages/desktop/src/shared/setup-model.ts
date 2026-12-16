/**
 * First-run setup: what the connect screen says when no hub answers, and the
 * version floor the app holds the installed `ndx` and the running hub to.
 *
 * Pure: main probes the machine (src/main/ndx-locate.ts) and the hub, this
 * turns what it found into one notice with one next step. The app shows
 * install and update commands for the user to run; it never runs them.
 */

/** `@n-dx/core`'s `engines.node`. */
export const MIN_NODE_MAJOR = 22;

/**
 * The oldest n-dx this app supports, for the CLI and the hub alike (`@n-dx/core`
 * and `@n-dx/web` share one version). 1.0.0 froze the hub routes the app reads
 * (`/api/hub/health` with `build`, `/api/hub/queue`, `/p/<id>/api/workspaces`,
 * `/p/<id>/api/live`) and the `ndx start` that never replaces a newer hub.
 */
export const MIN_NDX_VERSION = "1.0.0";

export const NDX_INSTALL_COMMAND = "npm install -g @n-dx/core";
export const NDX_UPDATE_COMMAND = "npm install -g @n-dx/core@latest";
/** Not `node@<major>`: that formula is keg-only and never puts `node` on PATH. */
export const NODE_INSTALL_COMMAND = "brew install node";

/**
 * Where the `ndx` in use was found, in lookup order. `bundled` is the
 * standalone executable inside a packaged app, with Node.js built in.
 */
export type NdxSource = "NDX_BIN" | "saved" | "bundled" | "PATH" | "login-shell";

export const NDX_SOURCE_LABELS: Record<NdxSource, string> = {
  NDX_BIN: "NDX_BIN",
  saved: "your saved choice",
  bundled: "this app",
  PATH: "PATH",
  "login-shell": "your login shell's PATH",
};

/** What main found on this machine. */
export interface NdxProbe {
  ndx: { path: string; source: NdxSource } | null;
  /** Why an explicit choice (NDX_BIN, the saved path) could not be used. */
  problem: string | null;
  /** The `node` the `ndx` script would run under; version null when `node --version` failed. Null for the bundled `ndx`, which needs none. */
  node: { path: string; version: string | null } | null;
  /** `ndx --version`; null when it could not be run or answered nothing usable. */
  ndxVersion: string | null;
}

export type SetupKind = "node-missing" | "node-old" | "ndx-missing" | "ndx-old" | "hub-stopped" | "hub-unresponsive" | "start-failed";

/** The first action is the next step; the rest are alternatives. */
export type SetupAction = "start-hub" | "choose-ndx" | "retry";

export interface SetupNotice {
  kind: SetupKind;
  title: string;
  lines: string[];
  /** A command for the user to run in a terminal, or null. */
  command: string | null;
  actions: SetupAction[];
}

export interface Version {
  major: number;
  minor: number;
  patch: number;
  prerelease: string | null;
}

/** `1.2.3`, `v22.1.0`, `1.0.0-beta.2`; the first such token in `text`, or null. */
export function parseVersion(text: string): Version | null {
  const match = /\bv?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(text);
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), prerelease: match[4] ?? null };
}

/** Negative, zero or positive as `a` is older than, equal to or newer than `b`. A prerelease is older than its release. */
export function compareVersions(a: Version, b: Version): number {
  for (const key of ["major", "minor", "patch"] as const) {
    if (a[key] !== b[key]) return a[key] - b[key];
  }
  if (a.prerelease === b.prerelease) return 0;
  if (a.prerelease === null) return 1;
  if (b.prerelease === null) return -1;
  return a.prerelease < b.prerelease ? -1 : 1;
}

function formatVersion(v: Version): string {
  return `${v.major}.${v.minor}.${v.patch}${v.prerelease ? `-${v.prerelease}` : ""}`;
}

/** Whether `text` names an n-dx version at or above {@link MIN_NDX_VERSION}; null when it names none. */
export function isSupportedNdxVersion(text: string): boolean | null {
  const version = parseVersion(text);
  return version === null ? null : compareVersions(version, parseVersion(MIN_NDX_VERSION) as Version) >= 0;
}

/**
 * The connect screen when no hub is recorded. Node comes first: without it
 * neither `ndx` nor its installer runs.
 *
 * @param startCommand the terminal equivalent of "Start hub", shown as the alternative.
 */
export function setupNotice(probe: NdxProbe, startCommand: string): SetupNotice {
  const { ndx, node } = probe;
  const selfContained = ndx?.source === "bundled";
  const nodeVersion = node?.version ? parseVersion(node.version) : null;
  if (selfContained) {
    // Node.js is inside the bundled executable: nothing to install.
  } else if (!node || !nodeVersion) {
    return {
      kind: "node-missing",
      title: "Node.js is not installed",
      lines: [
        node ? `${node.path} did not report its version.` : "n-dx needs Node.js, and none was found on PATH or in your login shell.",
        `Install Node.js ${MIN_NODE_MAJOR} or later (nodejs.org, or your version manager such as nvm), then retry:`,
      ],
      command: NODE_INSTALL_COMMAND,
      actions: ["retry"],
    };
  } else if (nodeVersion.major < MIN_NODE_MAJOR) {
    return {
      kind: "node-old",
      title: "Node.js is too old",
      lines: [`n-dx needs Node.js ${MIN_NODE_MAJOR} or later; ${node.path} is ${formatVersion(nodeVersion)}.`, `Install Node.js ${MIN_NODE_MAJOR} or later, then retry:`],
      command: NODE_INSTALL_COMMAND,
      actions: ["retry"],
    };
  }
  if (!ndx) {
    return {
      kind: "ndx-missing",
      title: "n-dx is not installed",
      lines: [
        ...(probe.problem ? [probe.problem] : []),
        "ndx was not found on PATH or in your login shell. Install it in a terminal, then retry:",
      ],
      command: NDX_INSTALL_COMMAND,
      actions: ["retry", "choose-ndx"],
    };
  }
  const ndxVersion = probe.ndxVersion ? parseVersion(probe.ndxVersion) : null;
  if (!ndxVersion && selfContained) {
    return {
      kind: "ndx-missing",
      title: "The n-dx built into this app did not run",
      lines: [`${ndx.path} did not report its version. Download n-dx Desktop again from https://docs.n-dx.dev, or choose an installed ndx.`],
      command: null,
      actions: ["retry", "choose-ndx"],
    };
  }
  if (!ndxVersion) {
    return {
      kind: "ndx-missing",
      title: "n-dx did not run",
      lines: [`${ndx.path} (from ${NDX_SOURCE_LABELS[ndx.source]}) did not report its version. Reinstall it, then retry:`],
      command: NDX_INSTALL_COMMAND,
      actions: ["retry", "choose-ndx"],
    };
  }
  if (!isSupportedNdxVersion(probe.ndxVersion as string)) {
    return {
      kind: "ndx-old",
      title: "n-dx is too old",
      lines: [`This app needs n-dx ${MIN_NDX_VERSION} or later; ${ndx.path} is ${formatVersion(ndxVersion)}. Update it, then retry:`],
      command: NDX_UPDATE_COMMAND,
      actions: ["retry", "choose-ndx"],
    };
  }
  return {
    kind: "hub-stopped",
    title: "The n-dx hub is not running",
    lines: [
      `Found n-dx ${formatVersion(ndxVersion)} at ${ndx.path}.`,
      "Start the hub on a repository folder. It keeps running when you quit this app. Or, in a terminal:",
    ],
    command: startCommand,
    actions: ["start-hub", "retry"],
  };
}

/** A live hub that did not answer as itself: never start another, wait and retry. */
export function unresponsiveNotice(reason: string): SetupNotice {
  return {
    kind: "hub-unresponsive",
    title: "The n-dx hub is not answering",
    lines: [reason, "It may still be starting. Check it in a terminal:"],
    command: "ndx hub status",
    actions: ["retry"],
  };
}

/** `ndx start` could not be run, exited early, or its hub never answered. */
export function startFailedNotice(reason: string, startCommand: string): SetupNotice {
  return {
    kind: "start-failed",
    title: "The hub did not start",
    lines: [reason, "Run it in a terminal to see why:"],
    command: startCommand,
    actions: ["start-hub", "retry"],
  };
}

/**
 * A warning for a running hub older than {@link MIN_NDX_VERSION}, from
 * `GET /api/hub/health`'s `build.version`; null when it is supported. Pages
 * that work stay usable — this only says how to update.
 */
export function hubVersionWarning(buildVersion: string | null): string | null {
  const supported = buildVersion === null ? null : isSupportedNdxVersion(buildVersion);
  if (supported) return null;
  const which = supported === null ? "This hub does not report its version" : `This hub runs n-dx ${buildVersion}`;
  return `${which}; n-dx Desktop supports ${MIN_NDX_VERSION} or later, and some views may not work. Update with "${NDX_UPDATE_COMMAND}", then run "ndx start" in a repository to replace the hub.`;
}
