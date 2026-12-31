/**
 * What n-dx is running on this computer, and the copies of the project on its
 * disk by whether they can go: the `running` and `leftover` records. Pure.
 *
 * Only what n-dx recorded or knows itself is here. The computer's processes
 * are never listed, and only this server's own memory is known.
 *
 * @module web/server/app/computer
 */

import { posix } from "node:path";
import type { AppEdge, AppGap, AppNode } from "../../shared/index.js";
import type { GroupRecords } from "./group.js";
import { counted } from "./plain.js";
import { clip } from "./plan.js";
import type { Missing } from "./reading.js";

/** A program that keeps projects open. All of them were seen to be running. */
export interface ServerFacts {
  pid: number;
  port: number | null;
  /** The project or the copy it is for. */
  name: string;
  /** Another project's, or another copy of this one. */
  of: "project" | "copy";
  /** An older n-dx started it, and it is waiting to be replaced. */
  old?: boolean;
}

export interface BuildFacts {
  id: string;
  title: string | null;
  startedAt: string | null;
  /** It is still there but has not recorded anything for a while. */
  quiet: boolean;
  /** This server started it. */
  mine: boolean;
}

/** A copy of the project on disk besides the main one. */
export interface CopyFacts {
  name: string;
  /** Something runs in it, or it is the one shown now. */
  inUse: boolean;
  /** It has changes that are in no commit. Null when that could not be told. */
  unsaved: boolean | null;
}

export interface ComputerFacts {
  self: { name: string; port?: number; startedAt?: string; memory: number; registered: boolean };
  hub: { port: number; startedAt: string } | null;
  servers: ServerFacts[];
  builds: BuildFacts[];
  /** Builds that might be running: nothing recorded says. */
  unclear: number;
  copies: CopyFacts[];
  /** Why the programs, or the copies, are not all here. */
  missing: { programs: Missing; copies: Missing };
}

const HUB = "running:n-dx";
const SELF = "running:server";
const MOST_EXAMPLES = 5;

export function composeComputer(facts: ComputerFacts): GroupRecords {
  const edges: AppEdge[] = [];
  const nodes: AppNode[] = [];
  const add = (id: string, label: string, note: string, more: Record<string, unknown>, startedBy?: string): void => {
    nodes.push({ id, kind: "running", label: clip(label, 80), note, state: "fine", count: 1, ...more, order: nodes.length });
    if (startedBy) edges.push({ kind: "started-by", from: id, to: startedBy });
  };
  const { self, hub } = facts;
  if (hub) add(HUB, "n-dx", "Keeps your projects open", { ...portOf(hub.port), ...sinceOf(hub.startedAt) });
  add(SELF, self.name, "Keeps this project open", {
    memory: self.memory, ...portOf(self.port), ...sinceOf(self.startedAt),
  }, hub && self.registered ? HUB : undefined);
  for (const server of facts.servers) {
    const note = server.of === "project" ? "Keeps this project open" : "Keeps another copy of this project open";
    add(`running:server-${server.pid}`, server.name, server.old ? "An older n-dx started it, and it has not been replaced yet" : note, {
      ...portOf(server.port), ...(server.old ? { state: "worth a look" } : {}),
    }, hub && server.of === "project" ? HUB : undefined);
  }
  for (const build of facts.builds) {
    const what = build.title ? `Building “${clip(build.title, 80)}”` : "Building";
    add(`running:build-${build.id}`, "Build", build.quiet ? `${what}. It has not reported anything for a while.` : what, {
      ...(build.quiet ? { state: "worth a look" } : {}), ...sinceOf(build.startedAt),
    }, build.mine ? SELF : undefined);
  }
  return { nodes: [...nodes, ...leftovers(facts.copies)], edges, gaps: gapsOf(facts) };
}

const portOf = (port: number | null | undefined): Record<string, unknown> => (port ? { port: String(port), ports: 1 } : {});
/** The moment it started: how long ago that is would change with the clock. */
const sinceOf = (startedAt: string | null | undefined): Record<string, unknown> => (startedAt ? { since: startedAt } : {});

/**
 * One row for each reason a copy can or cannot go. Whether its work is
 * anywhere else is not known, so none is called safe.
 */
function leftovers(copies: readonly CopyFacts[]): AppNode[] {
  const rows: Array<[string, string, CopyFacts[], (n: number) => string, string]> = [
    ["saved", "your call", copies.filter((c) => !c.inUse && c.unsaved === false),
      (n) => `${counted(n, "copy", "copies")} of this project with every change saved`,
      "Nothing is running there. n-dx has not checked whether the work in there is anywhere else."],
    ["unsaved", "left alone", copies.filter((c) => !c.inUse && c.unsaved === true),
      (n) => `${counted(n, "copy", "copies")} of this project with changes that are not saved`,
      "This could be the only place that work is."],
    ["in-use", "left alone", copies.filter((c) => c.inUse),
      (n) => `${counted(n, "copy", "copies")} of this project in use`,
      "A build or a server was started there, or it is the one you are looking at."],
    ["unknown", "left alone", copies.filter((c) => !c.inUse && c.unsaved === null),
      (n) => `${counted(n, "copy", "copies")} of this project that could not be checked`,
      "n-dx could not tell whether there are changes in there that are not saved."],
  ];
  return rows.filter(([, , of]) => of.length > 0).map(([id, tier, of, label, why], order) => ({
    id: `leftover:${id}`, kind: "leftover", label: label(of.length), why, tier, state: "there",
    copies: of.length, examples: examplesOf(of), order,
  }));
}

function examplesOf(copies: readonly CopyFacts[]): string[] {
  const names = copies.map((c) => clip(c.name, 80)).sort();
  const rest = names.length - MOST_EXAMPLES;
  return rest > 0 ? [...names.slice(0, MOST_EXAMPLES), `and ${rest} more`] : names;
}

/** What a copy is called: its branch, or its folder's name. */
export function copyName(branch: string | null, path: string): string {
  return branch ?? posix.basename(path.replace(/\\/g, "/"));
}

function gapsOf({ missing, unclear }: ComputerFacts): AppGap[] {
  const said = [
    missing.programs === "not yet" ? "What n-dx is running on this computer has not all been read yet."
      : missing.programs === "failed" ? "What n-dx is running on this computer could not all be read." : null,
    missing.copies === "not yet" ? "The copies of this project on this computer have not been looked for yet."
      : missing.copies === "failed" ? "The copies of this project on this computer could not be looked for." : null,
    unclear > 0 ? `n-dx could not tell whether ${unclear === 1 ? "one build is" : `${unclear} builds are`} still running.` : null,
  ];
  return said.flatMap((s) => (s ? [{ about: "computer" as const, said: s }] : []));
}

/** Memory is sent in steps of this many bytes. */
const MEMORY_STEP = 10_000_000;
const MEMORY_EVERY_MS = 30_000;

/**
 * This server's memory in GB, looked at now and then. What is sent stays until
 * the memory is a whole step away from where it was then, so a reading that
 * wavers around the middle between two steps does not change the answer.
 */
export class MemoryInUse {
  private at = -Infinity;
  private bytes = -Infinity;

  constructor(private readonly look: () => number = () => process.memoryUsage.rss()) {}

  gigabytes(now: number): number {
    if (Math.abs(now - this.at) >= MEMORY_EVERY_MS) {
      this.at = now;
      const bytes = this.look();
      if (Math.abs(bytes - this.bytes) >= MEMORY_STEP) this.bytes = bytes;
    }
    return Math.round(this.bytes / MEMORY_STEP) / 100;
  }
}
