/**
 * What the analysis found, said for somebody who does not know its words. The
 * recorded sentence names files by path and groups as "zones", so each kind of
 * finding is said another way here, from the names and numbers in it. One that
 * is not known here is left out. Pure.
 *
 * @module web/server/app/code-findings
 */

import { posix } from "node:path";
import { counted, listed } from "./plain.js";

/** One entry of the analysis's `findings`, as far as it is read here. */
export interface FoundInCode {
  scope: string;
  text: string;
  related?: string[];
}

export interface SaidFinding {
  /** The same for as long as the finding is about the same thing, whatever its numbers are. */
  key: string;
  label: string;
  why: string;
  fix: string;
  /** Where it was found: files first, then groups by id. */
  files: string[];
  groups: string[];
}

/** Gives a group's name, or undefined for one that is not shown. */
export type NameOf = (group: string) => string | undefined;

/** `name` is the function it is about, when a file can have several such findings. */
type Say = (match: RegExpExecArray, finding: FoundInCode, nameOf: NameOf) => (Omit<SaidFinding, "key"> & { name?: string }) | null;

/** A file's name, with the folder that tells it from the others when many files are called that. */
function base(path: string): string {
  const name = posix.basename(path);
  if (!/^(?:index|main|mod|public|types|utils|__init__)\./.test(name)) return name;
  const folder = posix.dirname(path).split("/").filter((part) => part !== "src" && part !== ".").at(-1);
  return folder ? `${name} of ${folder}` : name;
}
const quoted = (name: string): string => `“${name}”`;

/** Said of two groups, when both are shown. `say` gives the label, the reason and the way to fix it. */
function between(
  from: string | undefined, to: string | undefined, nameOf: NameOf, say: (a: string, b: string) => [string, string, string],
): Omit<SaidFinding, "key"> | null {
  const [a, b] = [from && nameOf(from), to && nameOf(to)];
  if (!a || !b) return null;
  const [label, why, fix] = say(quoted(a), quoted(b));
  return { label, why, fix, files: [], groups: [from!, to!] };
}

const UNUSED_FIX = "Remove what nothing needs, or put it to use.";

const SAID: ReadonlyArray<[string, RegExp, Say]> = [
  ["does-too-much", /^God function: (\S+) in (\S+) calls (\d+) unique functions/, ([, name, file, calls]) => ({
    label: `One function in ${base(file!)} does too much`,
    why: `${quoted(name!)} uses ${calls} other functions, so it is hard to change it without breaking something.`,
    fix: "Split it into smaller functions that each do one thing.",
    files: [file!], groups: [], name: name!,
  })],
  ["loop", /^(\d+) files import each other in a cycle: (.+)$/, ([, , chain]) => {
    const files = [...new Set(chain!.split(" → "))];
    return {
      label: `${listed(files.map(base))} rely on each other in a loop`,
      why: "Each one needs the next, so none of them can be changed or tested on its own.",
      fix: "Take out one of the links, so that they rely on each other in one direction only.",
      files, groups: [],
    };
  }],
  ["both-ways", /^Bidirectional coupling: "([^"]+)" ↔ "([^"]+)" \((\d+)\+(\d+) crossings\)/, ([, from, to, there, back], _, nameOf) =>
    between(from, to, nameOf, (a, b) => [
      `${a} and ${b} rely on each other`,
      `Files of the one use files of the other ${counted(Number(there) + Number(back), "time")}, in both directions, `
        + "so a change in either can break both.",
      "Move what they share into one place that both can rely on.",
    ])],
  ["own-rule", /^"[^"]+" imports "[^"]+" on \d+ edge\(s\), against the project's own rule/, (_, { scope, related }, nameOf) =>
    between(scope, related?.[0], nameOf, (a, b) => [
      `${a} relies on ${b}, against this project's own rules`,
      "This project has a written rule that says it should not.",
      "Do it without that link, or change the rule if it no longer holds.",
    ])],
  ["wrong-way", /^"[^"]+" imports "[^"]+" on (\d+) edge\(s\) while the (\d+) edge\(s\)/, ([, few, many], { scope, related }, nameOf) =>
    between(scope, related?.[0], nameOf, (a, b) => [
      `${a} relies on ${b} the wrong way around`,
      `${counted(Number(many), "link goes", "links go")} from ${b} to ${a}, and only ${few} the other way. Those look like mistakes.`,
      "Move what is needed, so that the links go in one direction only.",
    ])],
  ["past-the-door", /^"[^"]+" imports (\d+) interior file\(s\) of "[^"]+"/, ([, files], { scope, related }, nameOf) =>
    between(scope, related?.[0], nameOf, (a, b) => [
      `${a} reaches into the inside of ${b}`,
      `It uses ${counted(Number(files), "file")} there that nothing marks as meant for others, so a small change inside can break it.`,
      "Give others one place to use it from, and use only that.",
    ])],
  ["used-everywhere", /^"([^"]+)" is imported from \d+ zones/, ([, file], { related }, nameOf) => {
    const users = (related ?? []).filter((group) => nameOf(group));
    if (users.length < 3) return null;
    return {
      label: `Much of the code relies on ${base(file!)}`,
      why: `${counted(users.length, "group")} of files use it, so a mistake in it reaches all of them.`,
      fix: "Keep it small, or split it so that each group uses only the piece it needs.",
      files: [file!], groups: [],
    };
  }],
  ["only-tests", /^"([^"]+)" is production code imported only by tests/, ([, file]) => ({
    label: `Only tests use ${base(file!)}`,
    why: "Nothing else in the project was seen using it. Either it is not needed anymore, or the code that should use it is missing.",
    fix: "Remove it with its tests, or use it where it was meant to be used.",
    files: [file!], groups: [],
  })],
  ["unused", /^"([^"]+)" exports (\d+) declaration\(s\)/, ([, file, count]) => ({
    label: `Nothing uses ${base(file!)}`,
    why: `It offers ${counted(Number(count), "thing")} to the rest of the project, `
      + `and nothing was seen using ${count === "1" ? "it" : "them"}.`,
    fix: UNUSED_FIX, files: [file!], groups: [],
  })],
  ["partly-unused", /^(\d+) potentially unused exports in (\S+) have no incoming calls/, ([, count, file]) => ({
    label: `Part of ${base(file!)} looks unused`,
    why: `Nothing was seen using ${count} of the functions it offers.`,
    fix: UNUSED_FIX, files: [file!], groups: [],
  })],
  ["busy-function", /^Hub function: (\S+) in (\S+) is called from (\d+) files/, ([, name, file, callers]) => ({
    label: `${callers} files rely on one function in ${base(file!)}`,
    why: `A change to ${quoted(name!)} reaches all of them.`,
    fix: "Make sure tests cover it, and split it if it does more than one thing.",
    files: [file!], groups: [], name: name!,
  })],
  ["busy-file", /^Fan-in hotspot: (\S+) receives calls from (\d+) files/, ([, file, callers]) => ({
    label: `${callers} files rely on ${base(file!)}`,
    why: "A mistake in it reaches all of them.",
    fix: "Make sure tests cover it, and split it if it does more than one thing.",
    files: [file!], groups: [],
  })],
  ["tied-together", /^Tightly coupled modules: (\S+) and (\S+) — (\d+) cross-file calls/, ([, a, b, calls]) => ({
    label: `${base(a!)} and ${base(b!)} are tied together`,
    why: `They use each other ${calls} times, so neither can be changed alone.`,
    fix: "Join them, or move what they share into a file of its own.",
    files: [a!, b!], groups: [],
  })],
  ["loose-group", /^Zone "[^"]+" is (?:severely )?fragile and needs/, (_, { scope }, nameOf) => {
    const name = nameOf(scope);
    return name ? {
      label: `${quoted(name)} is easy to break`,
      why: "Its files have little to do with each other and lean on many other parts of the code.",
      fix: "Move each file to the part of the code it works with most.",
      files: [], groups: [scope],
    } : null;
  }],
];

/** Null for a finding that has no plain words here, or is about something that is not shown. */
export function sayFinding(finding: FoundInCode, nameOf: NameOf): SaidFinding | null {
  for (const [kind, pattern, say] of SAID) {
    const match = pattern.exec(finding.text);
    if (!match) continue;
    const found = say(match, finding, nameOf);
    if (!found) return null;
    const { name, ...said } = found;
    return { key: JSON.stringify([kind, said.files.length > 0 ? said.files : said.groups, ...(name ? [name] : [])]), ...said };
  }
  return null;
}
