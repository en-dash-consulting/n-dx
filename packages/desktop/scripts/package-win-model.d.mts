export const APP_NAME: string;
export const WIN_ARCHES: string[];
export const WIN_EXECUTABLE: string;
export const COMPANY: string;
export const DESCRIPTION: string;
export const ICO_SIZES: number[];
export const ELECTRON_REMOVALS: string[];
export const FUSE_SENTINEL: string;
export const FUSES_OFF: Record<number, string>;
export function disableFuses(exe: Buffer): Buffer;
export function readFuses(exe: Buffer): string | null;
export const RCEDIT: { version: string; url: string; sha256: string };
export const DEFAULT_TIMESTAMP_URL: string;

export interface WinPackageArgs {
  arches: string[];
  out: string;
  dirOnly: boolean;
  reuseNdx: boolean;
}
export function parseWinArgs(argv: string[], env: { platform: string; defaultOut: string }): WinPackageArgs;
export function winTarget(arch: string): string;
export function winArtifactName(version: string, arch: string): string;
export function fileVersion(version: string): string;
export function rceditArgs(opts: { exe: string; ico: string; version: string; year: number }): string[];
export function signtoolArgs(opts: { thumbprint: string | undefined; timestampUrl?: string; file: string }): string[];
export function pickSigntool(paths: string[], hostArch?: string): string | null;
export function signableFiles(relPaths: string[]): string[];
export function encodeIco(images: { size: number; png: Buffer }[]): Buffer;
export function downscale(rgba: Uint8Array, from: number, to: number): Buffer;
export function packagedExecutable(appPath: string, macExecutable: string): string[];
