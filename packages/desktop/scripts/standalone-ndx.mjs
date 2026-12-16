/**
 * The `ndx` both packaging scripts put inside the app: the standalone
 * executable from the repository's scripts/build-exe.mjs, with Node.js and
 * every n-dx package built in, so the app needs nothing else installed. The
 * app finds it at `Contents/MacOS/ndx` on macOS and `resources\ndx\ndx.exe`
 * on Windows; see src/main/bundled-ndx.ts.
 *
 * By default it is built fresh for each target (build-exe runs `pnpm build`
 * first), so an app never ships an older `ndx` than its checkout. `reuse` takes
 * an executable an earlier build left in `dist-exe/` instead, for iterating.
 * Built on the host's architecture, it is run once to check its version.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** build-exe's target name: `darwin-arm64`, `win-x64`, `linux-x64`. */
export function standaloneTarget(platform, arch) {
  if (!["x64", "arm64"].includes(arch)) throw new Error(`no standalone ndx for ${arch}`);
  if (platform === "win32") return `win-${arch}`;
  if (platform === "darwin" || platform === "linux") return `${platform}-${arch}`;
  throw new Error(`no standalone ndx for ${platform}`);
}

/** Where build-exe writes it. */
export function standaloneBinary(repo, platform, arch) {
  return join(repo, "dist-exe", standaloneTarget(platform, arch), platform === "win32" ? "ndx.exe" : "ndx");
}

/** The file name inside the app's `ndx/` resource folder. */
export function bundledName(platform) {
  return platform === "win32" ? "ndx.exe" : "ndx";
}

/**
 * Build (or, with `reuse`, find) the standalone `ndx` for each architecture.
 * @returns {Record<string, string>} arch → executable path
 */
export function ensureStandaloneNdx({ repo, platform, arches, reuse, log }) {
  const out = Object.fromEntries(arches.map((arch) => [arch, standaloneBinary(repo, platform, arch)]));
  const missing = arches.filter((arch) => !reuse || !existsSync(out[arch]));
  if (missing.length > 0) {
    const targets = missing.map((arch) => standaloneTarget(platform, arch)).join(",");
    log(`building the standalone ndx (${targets}): Node.js and n-dx inside, nothing for the user to install`);
    const res = spawnSync(process.execPath, [join(repo, "scripts", "build-exe.mjs"), `--target=${targets}`], { cwd: repo, stdio: "inherit", windowsHide: true });
    if (res.status !== 0) throw new Error(`scripts/build-exe.mjs --target=${targets} failed (exit ${res.status ?? res.signal})`);
  }
  const expected = JSON.parse(readFileSync(join(repo, "packages", "core", "package.json"), "utf-8")).version;
  for (const arch of arches) {
    if (!existsSync(out[arch])) throw new Error(`${out[arch]} is missing after the build`);
    if (arch !== process.arch || platform !== process.platform) continue;
    const res = spawnSync(out[arch], ["--version"], { encoding: "utf-8", windowsHide: true, timeout: 120_000 });
    const version = (res.stdout ?? "").trim();
    if (res.status !== 0 || version !== expected) {
      throw new Error(`${out[arch]} --version printed "${version}" (exit ${res.status}), expected ${expected}: rebuild it without --reuse-ndx`);
    }
    log(`standalone ndx ${version} for ${standaloneTarget(platform, arch)} runs`);
  }
  return out;
}
