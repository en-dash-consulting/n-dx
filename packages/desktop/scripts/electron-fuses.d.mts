export const FUSE_SENTINEL: string;
export const FUSES_OFF: Record<number, string>;
export function disableFuses(exe: Buffer): Buffer;
export function readFuses(exe: Buffer): string | null;
export function fusesStillOn(exe: Buffer): string[] | null;
