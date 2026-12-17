export function standaloneTarget(platform: string, arch: string): string;
export function standaloneBinary(repo: string, platform: string, arch: string): string;
export function appBinary(repo: string, platform: string, arch: string): string;
export function runtimeSource(repo: string): string;
export function bundledName(platform: string): string;
export function ensureStandaloneNdx(opts: {
  repo: string;
  platform: string;
  arches: string[];
  reuse: boolean;
  log(message: string): void;
}): Record<string, string>;
