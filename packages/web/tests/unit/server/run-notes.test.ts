/**
 * What the keeper tells the server, in a pipe others can print into.
 *
 * @see src/server/run-notes.ts
 */
import { describe, expect, it } from "vitest";
import { MAX_LINE, noteLine, noteReader, type KeeperNote } from "../../../src/server/run-notes.js";

function heard(...pieces: string[]): KeeperNote[] {
  const notes: KeeperNote[] = [], read = noteReader((note) => notes.push(note));
  for (const piece of pieces) read(piece);
  return notes;
}

describe("the notes of the keeper", () => {
  it("are read however the pipe cuts them", () => {
    const notes: KeeperNote[] = [{ pid: 7 }, { said: "one\ntwo" }, { said: "no", err: true }, { left: true }, { ended: null }];
    const text = notes.map(noteLine).join("");
    expect(heard(text)).toEqual(notes);
    expect(heard(...text)).toEqual(notes);
  });

  it("pass over every line that isn't one", () => {
    const others = ["Debugger attached.", "{ not json", "null", "7", '"said"', "[]", "{}", '{"pid":"7"}', '{"pid":-1}', '{"said":7}'];
    expect(heard(`${others.join("\n")}\n`, noteLine({ ended: 0 }))).toEqual([{ ended: 0 }]);
  });

  it("are heard right after something that didn't end its line", () => {
    expect(heard("loading…", noteLine({ pid: 7 }))).toEqual([{ pid: 7 }]);
  });

  it("let go of a line that grows without end, and hear the next one", () => {
    const long = JSON.stringify({ said: "x".repeat(MAX_LINE) }), half = long.length / 2;
    expect(heard(long.slice(0, half), long.slice(half), "\n", noteLine({ ended: 0 }))).toEqual([{ ended: 0 }]);
  });
});
