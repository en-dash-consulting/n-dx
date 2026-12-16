export const FIXTURE_KIND: string;
export const LIVE_HUB_PORT: number;
export const STALE_AFTER_MS: number;
export const HEARTBEAT_INTERVAL_MS: number;

export interface FixtureArgs {
  command: "up" | "down" | "tick";
  dir?: string;
  port?: number;
}
export function parseArgs(argv: string[]): FixtureArgs;

export interface RunRecordInput {
  id: string;
  taskId: string;
  taskTitle: string;
  status: "running" | "failed";
  startedAt: string;
  lastActivityAt?: string;
  finishedAt?: string;
  pid?: number;
  branch?: string;
  worktreeRoot?: string;
  host?: string;
}
export function buildRunRecord(input: RunRecordInput): Record<string, unknown> & { id: string; status: string };

export interface FixtureRun {
  project: string;
  root: string;
  label: string;
  record: Record<string, unknown> & { id: string; status: string };
}
export interface TaskRef {
  id: string;
  title: string;
}
export function buildFixtureRuns(input: {
  now: number;
  where: Record<"alpha" | "queue" | "beta", { root: string; branch: string }>;
  tasks: Record<"alpha" | "queue" | "beta" | "betaFailed", TaskRef>;
  pids: Record<"anchor" | "worktree" | "stale", number>;
}): FixtureRun[];
export function heartbeatRunIds(runs: FixtureRun[]): string[];

export interface FixtureState {
  dir: string;
  ndxHome: string;
  port: number;
  pids: { role: string; pid: number }[];
  [key: string]: unknown;
}
export function serializeState(state: FixtureState): string;
export function parseState(text: string): FixtureState;
export function isInside(parent: string, child: string): boolean;
export function ownerTag(dir: string): string;
export function killablePids(state: FixtureState, commandLineOf: (pid: number) => string | null): { role: string; pid: number }[];
export function launchCommand(state: FixtureState): string;
