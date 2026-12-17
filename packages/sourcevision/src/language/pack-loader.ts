/**
 * Finds sourcevision's language packs at run time and loads their entries.
 *
 * sourcevision knows each pack by name ({@link KNOWN_PACKS}) and never imports
 * one statically. For a pack, it looks first in the per-user pack directory,
 * `<ndx home>/packs/<sourcevision version>/node_modules/<package>`, where
 * opt-in packs are installed with `npm install --prefix`, then through normal
 * module resolution (an optional dependency, or the n-dx workspace). The pack
 * must carry sourcevision's own version, since the two are released together.
 * `sv pack add` ({@link INSTALLABLE_PACKS}) installs packs there.
 *
 * A pack installed only for another sourcevision version (left behind by an
 * n-dx upgrade) is refused like a pack of another version, not called missing.
 *
 * A pack that is missing, of another version or not a pack entry is never
 * fatal: the result carries a notice, worded like the notices of a pack that
 * cannot run, naming the `ndx sv pack add` command that installs the right one.
 *
 * In n-dx Desktop's sealed Mac app (`NDX_SEALED_RUNTIME=1`, set by the
 * standalone launcher, whose module hook also refuses any file outside the
 * app's runtime) the pack directory is never imported: only packs the app
 * ships with load, and any other pack gets the `sealed` notice, whose remedy
 * is an ndx the user installed.
 *
 * @module sourcevision/language/pack-loader
 */

import { existsSync, readdirSync, readFileSync, type Dirent } from "node:fs";
import { basename, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { goConfig, isLanguagePackEntry, javaConfig, phpConfig, pythonConfig, terraformConfig, type LanguageConfig, type LanguagePackEntry, type PackDegradation } from "@n-dx/lang-kit";
import { resolveNdxHome } from "@n-dx/llm-client";
import { sourcevisionVersion } from "./package-paths.js";

/** A language pack `sv pack` can install, list and remove. */
export interface InstallablePack {
  /** Language id; the pack's entry carries the same. `sv pack add <id>` names it. */
  readonly id: string;
  /** npm package name. */
  readonly packageName: string;
  /** The language's name in notices, for a pack with no lang-kit config; defaults to the id. */
  readonly displayName?: string;
  /**
   * Import the package by normal module resolution. Each is written with a
   * literal specifier so that bundler and test aliases apply.
   */
  readonly importByResolution: () => Promise<unknown>;
}

/** A language pack sourcevision analyzes with. */
export interface KnownPack extends InstallablePack {
  /**
   * The language's config, from lang-kit: which inventory files belong to the
   * pack is known before the pack is loaded.
   */
  readonly config: LanguageConfig;
  /**
   * Installed with sourcevision (an optional dependency, with a fallback
   * parser), so a missing one means the install went wrong and is warned
   * about. A missing opt-in pack the project does not list is only suggested
   * ({@link isSuggestedPack}).
   */
  readonly bundled?: boolean;
}

/**
 * True when a pack that did not load is only a suggestion, not a fault: an
 * opt-in pack that is missing and that the project does not list in
 * `sourcevision.packs`. A listed, bundled, refused or invalid pack is warned
 * about.
 */
export function isSuggestedPack(pack: KnownPack, load: PackLoad, listed: readonly string[]): boolean {
  return (load.status === "missing" || load.status === "sealed") && !pack.bundled && !listed.includes(pack.id);
}

/**
 * True in n-dx Desktop's sealed Mac app: its launcher sets
 * `NDX_SEALED_RUNTIME=1` for every n-dx process it runs, and loads no code
 * from outside the app's signed runtime.
 */
export function isSealedRuntime(env: NodeJS.ProcessEnv = process.env): boolean {
  return env["NDX_SEALED_RUNTIME"] === "1";
}

/** The error code the sealed launcher's module hook refuses an outside file with. */
export const SEALED_REFUSAL_CODE = "ERR_NDX_SEALED_OUTSIDE_RUNTIME";

const isSealedRefusal = (error: unknown): boolean =>
  typeof error === "object" && error !== null && (error as { code?: unknown }).code === SEALED_REFUSAL_CODE;

/** The language a pack analyses, as notices name it. */
export function packDisplayName(pack: InstallablePack): string {
  return (pack as Partial<KnownPack>).config?.displayName ?? pack.displayName ?? pack.id;
}

/** Why the sealed app loads no pack it does not ship with. */
export const SEALED_PACK_REASON = "n-dx Desktop runs only the code it ships with";

/** What the sealed app offers instead of installing a pack: an ndx the user installed. */
export function sealedPackRemedy(languages: string): string {
  return `Analyse ${languages} with an ndx you installed: start its hub from a terminal and the app joins it.`;
}

/** The notice of a pack the sealed app does not load. */
export function sealedPackNotice(pack: InstallablePack): PackDegradation {
  const name = packDisplayName(pack);
  return { reason: `${SEALED_PACK_REASON}, so the ${name} pack is not loaded here`, remedy: sealedPackRemedy(name) };
}

/** The packs sourcevision loads, in the order their languages are analyzed. */
export const KNOWN_PACKS: readonly KnownPack[] = [
  { id: javaConfig.id, packageName: "@n-dx/lang-java", config: javaConfig, importByResolution: () => import("@n-dx/lang-java") },
  { id: goConfig.id, packageName: "@n-dx/lang-go", config: goConfig, bundled: true, importByResolution: () => import("@n-dx/lang-go") },
  // Not an imports pack: its resources enrich infrastructure.json (`analyzers/terraform-infrastructure.ts`).
  { id: terraformConfig.id, packageName: "@n-dx/lang-terraform", config: terraformConfig, importByResolution: () => import("@n-dx/lang-terraform") },
  // No fallback parser: without it, Python files get inventory only.
  { id: pythonConfig.id, packageName: "@n-dx/lang-python", config: pythonConfig, importByResolution: () => import("@n-dx/lang-python") },
  // No fallback parser: without it, PHP files get inventory only.
  { id: phpConfig.id, packageName: "@n-dx/lang-php", config: phpConfig, importByResolution: () => import("@n-dx/lang-php") },
];

/**
 * Every pack `sv pack add` accepts: the analyzed {@link KNOWN_PACKS}, then
 * packs that are published but not analyzed with yet.
 */
export const INSTALLABLE_PACKS: readonly InstallablePack[] = [
  ...KNOWN_PACKS,
  { id: "sql", packageName: "@n-dx/lang-sql", displayName: "SQL", importByResolution: () => import("@n-dx/lang-sql") },
];

export interface PackLoaderOptions {
  /** The per-user pack directory; defaults to {@link defaultPackDir}. */
  readonly packDir?: string;
  /** sourcevision's version, which a pack must match; defaults to this package's. */
  readonly version?: string;
  /** Imports a module by file URL, for a pack found in `packDir`. Defaults to `import()`. */
  readonly importFile?: (url: string) => Promise<unknown>;
  /** Whether this is the sealed app ({@link isSealedRuntime}); defaults to the environment. */
  readonly sealed?: boolean;
}

/** Where a loaded pack was found. */
export type PackSource = "pack-dir" | "resolution";

export type PackLoad =
  | {
      readonly status: "loaded";
      readonly entry: LanguagePackEntry;
      readonly source: PackSource;
      /** Set when the sealed app left a pack directory copy unloaded and used its own pack. */
      readonly ignored?: PackDegradation;
    }
  | { readonly status: "missing" | "invalid" | "sealed"; readonly notice: PackDegradation }
  | { readonly status: "mismatch"; readonly notice: PackDegradation; /** The version found. */ readonly found: string };

/** `<ndx home>/packs`: one pack directory per sourcevision version below it. */
const packsRoot = (): string => join(resolveNdxHome(), "packs");

/** `<ndx home>/packs/<version>`: where opt-in packs for this sourcevision version are installed. */
export function defaultPackDir(version: string = sourcevisionVersion()): string {
  return join(packsRoot(), version);
}

/**
 * The version of `pack` installed in another version's directory beside
 * `packDir`, the newest when there are several. Undefined when there is none,
 * or when `packDir` is not under `<ndx home>/packs`. Dot directories (the
 * `.sv-pack-stage-*` that `sv pack add --from` extracts into) and copies at
 * `version` itself are not stale installs, so they are skipped; a staged
 * load is not scanned at all, since what it lacks is the bundle's fault.
 * A root that cannot be listed (unreadable, or a file) has no stale install
 * to name, so the pack is reported missing rather than `loadPack` throwing.
 */
function versionInSiblingPackDir(pack: InstallablePack, packDir: string, version: string): string | undefined {
  const root = dirname(packDir);
  if (root !== packsRoot() || basename(packDir).startsWith(".")) return undefined;
  let entries: Dirent[];
  try {
    entries = readdirSync(root, { withFileTypes: true });
  } catch {
    return undefined;
  }
  const found: string[] = [];
  for (const dir of entries) {
    if (!dir.isDirectory() || dir.name === basename(packDir) || dir.name.startsWith(".")) continue;
    const manifestFile = join(root, dir.name, "node_modules", ...pack.packageName.split("/"), "package.json");
    if (!existsSync(manifestFile)) continue;
    const stale = manifestVersion(manifestFile) ?? dir.name;
    if (stale !== version) found.push(stale);
  }
  return found.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))[0];
}

/** A package.json's version, or undefined when it does not parse or has none. */
function manifestVersion(file: string): string | undefined {
  let manifest: PackManifest;
  try {
    manifest = JSON.parse(readFileSync(file, "utf-8")) as PackManifest;
  } catch {
    return undefined;
  }
  return typeof manifest.version === "string" ? manifest.version : undefined;
}

/** The command that installs the pack matching this sourcevision into the pack directory. */
export function packInstallCommand(pack: InstallablePack): string {
  return `ndx sv pack add ${pack.id}`;
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** True when `error` says the package itself is not installed, not one of its own imports. */
const isPackNotFound = (error: unknown, packageName: string): boolean =>
  error instanceof Error &&
  (error as { code?: unknown }).code === "ERR_MODULE_NOT_FOUND" &&
  error.message.includes(`'${packageName}'`);

interface PackManifest {
  readonly version?: unknown;
  readonly main?: unknown;
  readonly exports?: unknown;
}

/** The file a package's `.` export points to for `import`. */
function entryFile(manifest: PackManifest): string {
  const root = (manifest.exports as Record<string, unknown> | undefined)?.["."] ?? manifest.exports;
  if (typeof root === "string") return root;
  const conditional = root as Record<string, unknown> | undefined;
  for (const key of ["import", "default"]) {
    if (typeof conditional?.[key] === "string") return conditional[key] as string;
  }
  return typeof manifest.main === "string" ? manifest.main : "index.js";
}

/**
 * Find `pack` and load its entry: from the pack directory when it is
 * installed there, else by module resolution. Never throws.
 *
 * In the sealed app the pack directory is skipped without importing, and a
 * pack the app does not carry, or whose import the launcher's hook refuses,
 * is `sealed`. A pack directory copy the hook alone refuses (flag unset) is
 * treated the same way, so the result does not depend on which layer caught it.
 */
export async function loadPack(pack: InstallablePack, options: PackLoaderOptions = {}): Promise<PackLoad> {
  const version = options.version ?? sourcevisionVersion();
  const packDir = options.packDir ?? defaultPackDir(version);
  const install = packInstallCommand(pack);
  const sealed = options.sealed ?? isSealedRuntime();
  const notice = (status: "missing" | "invalid", reason: string, remedy: string): PackLoad => ({
    status,
    notice: { reason, remedy },
  });
  const mismatch = (found: string): PackLoad => ({
    status: "mismatch",
    found,
    notice: {
      reason: `pack ${pack.packageName}@${found} does not match @n-dx/sourcevision@${version} and was not used`,
      remedy: `Install the matching pack with \`${install}\`.`,
    },
  });
  const invalid = (detail: string): PackLoad =>
    notice("invalid", `pack ${pack.packageName} could not be loaded (${detail})`, `Reinstall it with \`${install}\`.`);

  const installed = join(packDir, "node_modules", ...pack.packageName.split("/"));
  let imported: unknown;
  let source: PackSource | undefined;
  /** A pack directory copy the sealed app did not load. */
  let ignoredCopy = false;
  if (sealed) {
    ignoredCopy = existsSync(join(installed, "package.json"));
  } else if (existsSync(join(installed, "package.json"))) {
    // Checked before importing, so code built against another contract never runs.
    let manifest: PackManifest;
    try {
      manifest = JSON.parse(readFileSync(join(installed, "package.json"), "utf-8")) as PackManifest;
    } catch (error) {
      return invalid(`${join(installed, "package.json")}: ${errorText(error)}`);
    }
    if (manifest.version !== version) return mismatch(String(manifest.version));
    const importFile = options.importFile ?? ((url: string) => import(url));
    try {
      imported = await importFile(pathToFileURL(join(installed, entryFile(manifest))).href);
      source = "pack-dir";
    } catch (error) {
      if (!isSealedRefusal(error)) return invalid(errorText(error));
      ignoredCopy = true;
    }
  }
  if (source === undefined) {
    try {
      imported = await pack.importByResolution();
    } catch (error) {
      if (isSealedRefusal(error) || ((sealed || ignoredCopy) && isPackNotFound(error, pack.packageName))) {
        return { status: "sealed", notice: sealedPackNotice(pack) };
      }
      if (isPackNotFound(error, pack.packageName)) {
        const stale = versionInSiblingPackDir(pack, packDir, version);
        if (stale !== undefined) return mismatch(stale);
        return notice("missing", `pack ${pack.packageName} is not installed`, `Install it with \`${install}\`.`);
      }
      return invalid(errorText(error));
    }
    source = "resolution";
  }

  const entry = (imported as { pack?: unknown } | undefined)?.pack;
  if (!isLanguagePackEntry(entry) || entry.id !== pack.id || entry.packageName !== pack.packageName) {
    return invalid(`it exports no ${pack.id} pack entry`);
  }
  if (entry.version !== version) return mismatch(entry.version);
  if (ignoredCopy) {
    const name = packDisplayName(pack);
    const ignored = { reason: `${SEALED_PACK_REASON}, so the ${name} pack in ${installed} was not loaded`, remedy: `Its own ${name} pack is used.` };
    return { status: "loaded", entry, source, ignored };
  }
  return { status: "loaded", entry, source };
}
