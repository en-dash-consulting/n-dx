/**
 * Listens to one stream of a command's output for the address it says it
 * serves (`findLocalUrl`).
 *
 * Output arrives in pieces that end anywhere, so `http://localhost:47` can be
 * the start of `http://localhost:4755/app`. An address is taken from a line
 * that has ended, or from one that has not once it stayed the same for half a
 * second: some apps never end theirs. A `\r` ends a line too, as progress bars
 * use it.
 *
 * @module web/server/run-address
 */

import { findLocalUrl } from "./run-command-detect.js";

export const UNENDED_MS = 500;

/** More than an address and what stands before it. Of a longer line that hasn't ended, the end is kept. */
const MAX_LINE = 4_000;

export class AddressListener {
  private line = "";
  private inLine: string | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private done = false;

  /** `found` is called once, with the first address. */
  constructor(private readonly found: (url: string) => void) {}

  hear(piece: string): void {
    if (this.done) return;
    const lines = (this.line + piece).split(/[\r\n]/);
    const begun = lines.pop() ?? "";
    for (const line of lines) {
      const url = findLocalUrl(line);
      if (url) return this.take(url);
    }
    // Cut between words: the rest of a cut address could look like one of its own.
    this.line = begun.length > MAX_LINE ? begun.slice(-MAX_LINE).replace(/^\S+/, "") : begun;
    const url = findLocalUrl(this.line);
    if (url === this.inLine) return;
    clearTimeout(this.timer);
    this.inLine = url;
    if (url) this.timer = setTimeout(() => this.take(url), UNENDED_MS);
  }

  /** The output is over, and with it the last line. */
  end(): void {
    this.hear("\n");
    clearTimeout(this.timer);
    this.done = true;
  }

  private take(url: string): void {
    clearTimeout(this.timer);
    this.done = true;
    this.found(url);
  }
}
