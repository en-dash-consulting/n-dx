/**
 * What `run-keeper.ts` tells `run-slot.ts` over its stdout: one JSON object on
 * a line.
 *
 * Other things can end up in that pipe: `NODE_OPTIONS=--require=…` loads code
 * into the keeper that may print. So a note begins on a line of its own, and
 * whatever isn't a note is passed over.
 *
 * @module web/server/run-notes
 */

export type KeeperNote =
  /** The command's process id, and on POSIX its group's. */
  | { pid: number }
  /** Something the command wrote, on its stderr when `err` is set. */
  | { said: string; err?: true }
  /** It is over: the command's exit code, null when a signal ended it. */
  | { ended: number | null }
  /** The command could not be started. */
  | { error: string }
  /** It was told to stop, and something is still running. */
  | { left: true };

/** Longer than any note: one holds a single read of the command's output, 64 KB before it is escaped. */
export const MAX_LINE = 1_000_000;

export function noteLine(note: KeeperNote): string {
  return `\n${JSON.stringify(note)}\n`;
}

/** Takes the pipe in pieces and passes on the notes in them. Holds no more than {@link MAX_LINE} of a line. */
export function noteReader(hear: (note: KeeperNote) => void): (piece: string) => void {
  let line = "", tooLong = false;
  return (piece) => {
    const parts = piece.split("\n");
    parts.forEach((part, i) => {
      if (i > 0) {
        const note = noteIn(line);
        line = "";
        tooLong = false;
        if (note) hear(note);
      }
      tooLong ||= line.length + part.length > MAX_LINE;
      line = tooLong ? "" : line + part;
    });
  };
}

function noteIn(line: string): KeeperNote | undefined {
  if (!line.startsWith("{")) return undefined;
  let read: Record<string, unknown>;
  try {
    read = JSON.parse(line) as Record<string, unknown>;
  } catch {
    // Something else that begins with a brace.
    return undefined;
  }
  const { pid, said, ended, error, left } = read;
  const isNote = (Number.isSafeInteger(pid) && Number(pid) > 0) || typeof said === "string"
    || ended === null || typeof ended === "number" || typeof error === "string" || left === true;
  return isNote ? read as KeeperNote : undefined;
}
