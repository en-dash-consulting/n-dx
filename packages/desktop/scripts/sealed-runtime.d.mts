export interface RuntimeManifest {
  version: string;
  hash: string;
}
export interface RuntimeSource {
  manifest: RuntimeManifest;
  payload: Buffer;
}
export const COMPLETE_MARKER: string;
export function runtimeDirName(manifest: RuntimeManifest): string;
export function readRuntimeSource(dir: string): RuntimeSource;
export function sealedRuntimeDir(app: string, manifest: RuntimeManifest): string;
export function installSealedRuntime(app: string, source: RuntimeSource): string;
export function binaryProblem(binary: Buffer, manifest: RuntimeManifest): string | null;
export function treeDigest(dir: string): Map<string, string>;
export function diffTrees(expected: Map<string, string>, actual: Map<string, string>, limit?: number): string[];
export function runnerFor(arch: string, opts?: { hostArch?: string; rosetta?: () => boolean }): string[] | null;
export function sealedLoadChecks(
  app: string,
  manifest: RuntimeManifest,
  opts: {
    scratch: string;
    ndxHome: string;
    run: (args: string[]) => { status: number | null; stdout: string; stderr: string };
  },
): string[];
export function checkSealedRuntime(
  app: string,
  source: RuntimeSource,
  opts?: { run?: "auto" | "require" | "never"; log?: (message: string) => void },
): string[];
