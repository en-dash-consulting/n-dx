export const APP_NAME: string;
export const BUNDLE_ID: string;
export const APP_CATEGORY: string;
export const ARCHES: string[];
export const APP_EXECUTABLE: string;
export const HELPER_SUFFIXES: string[];
export const BUNDLED_NDX: string;
export const SEALED_RUNTIME_ROOT: string;
export const ELECTRON_FRAMEWORK_BINARY: string;

export interface PackageArgs {
  arches: string[];
  out: string;
  dirOnly: boolean;
  archiveOnly: boolean;
  reuseNdx: boolean;
}
export function parseArgs(argv: string[], env: { platform: string; defaultOut: string }): PackageArgs;
export function artifactName(version: string, arch: string, ext: string): string;

export interface HelperApp {
  fromApp: string;
  toApp: string;
  fromExecutable: string;
  toExecutable: string;
  bundleId: string;
  name: string;
}
export function helperApps(): HelperApp[];
export function mainPlistEdits(opts: { version: string; year: number }): [string, string][];
export const PLIST_REMOVALS: string[];
export const MAIN_PLIST_JSON_EDITS: [string, Record<string, unknown>][];
export function helperPlistEdits(helper: HelperApp): [string, string][];
export function includeDistFile(relPath: string): boolean;
export function appPackageJson(
  pkg: { name: string; version: string; main: string; type: string },
  opts?: { releaseSigned?: boolean; teamId?: string | null },
): {
  name: string;
  version: string;
  main: string;
  type: string;
  ndxDesktop?: { releaseSigned: true; teamId?: string };
};
export function teamIdFromIdentity(identity: string): string;
export function forbiddenAppEntries(relPaths: string[]): string[];
export function signOrder(relPaths: string[]): string[];
export function takesEntitlements(relPath: string): boolean;
export function codesignArgs(opts: { identity?: string; entitlements?: string; ndxEntitlements?: string; relPath: string }): string[];
