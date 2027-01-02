import { redactSecrets } from "../prd/llm-gateway.js";

/**
 * Makes printed output safe to save: no terminal codes, secrets masked.
 *
 * Self-contained apart from the redactor, whose package it is meant to move to.
 */

/** One printed line without its terminal codes. */
export interface PrintedLine {
  text: string;
  /** Where in `text` the codes were, ascending. */
  positions: number[];
  /** What to show of the line, when that is not `text`. */
  shown?: string;
}

export interface PrintedText {
  text: string;
  /** Earlier text was left out. */
  cut: boolean;
}

/** Replaces a line that may hold a secret. */
const LINE_LEFT_OUT = "[line left out: it may hold a credential]";
const KEY_MASK = "[redacted:private-key]";

/**
 * Most characters redacted to check lines, for all outputs together. Bounds the
 * work, which otherwise grows by thousands of characters for each terminal code.
 */
const MAX_CHECKED_CHARS = 10_000_000;
/** What a repeated reading costs, as a share of redacting it: it is only looked up. */
const REPEAT_COST = 0.1;

/** How much of the line around a space the one-space and two-space readings take. */
const CHARS_AROUND = 400;
/** The same for one space on a line with at most {@link ALL_PAIRS_MAX} positions: a URL password can be long. */
const CHARS_AROUND_ONE = 2_000;
/** How many positions apart two spaces may be, on a line with more than {@link ALL_PAIRS_MAX}. */
const PAIR_REACH = 8;
const ALL_PAIRS_MAX = 40;
/** The all-spaces reading is checked in pieces that share text, so that none cuts every secret. */
const PIECE_CHARS = 2_400;
const PIECE_OVERLAP = 400;

/** The redactor looks for AWS secrets only in text that matches this. */
const NAMES_AWS = /(?:AKIA|ABIA|ACCA|ASIA)[0-9A-Z]{16}|[aA][wW][sS][_-]?[sS][eE][cC][rR][eE][tT]/;
/** Makes it look; the `;` keeps the words from being read as a value. */
const AWS_CONTEXT = "\n;aws-secret";

/** Between outputs that are redacted together. No rule looks across it, and no stripped line holds it. */
const NEXT_OUTPUT = "\0";

/** Device strings (DCS, SOS, PM, APC). Only for text in which every one is finished. */
const DEVICE_STRINGS = /(?:\x1b[PX^_]|[\x90\x98\x9e\x9f])[^]*?(?:\x1b\\|\x9c)/g;
/**
 * The other codes, as ECMA-48 defines them: hyperlinks and titles (OSC),
 * colours and cursor moves (CSI), other escapes, then any control character
 * left except tab. An unfinished code loses only its opening, never the text
 * after it, and no part can rescan what another start already read.
 */
const TERMINAL_CODES = new RegExp(
  [
    /(?:\x1b\]|\x9d)[^\x07\x1b\x9c\x9d]*(?:\x07|\x1b\\|\x9c)/,
    /(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]/,
    /\x1b[ -/]*[0-~]/,
    /[^\P{Cc}\t]/u,
  ].map((part) => part.source).join("|"),
  "gu",
);
/** A CSI code spelled out, as snapshots and JSON print it: `\u001b[33m`, `\x1b[…`, `\033[…`, `\e[…`. */
const SPELLED_CODES = /(?<!\\)\\+(?:u001b|u\{1b\}|x1b|0?33|e)\[[0-?]*[ -/]*[@-~]/gi;

/** A private key's first or last line. Spaces are optional: a code may have stood for one. */
const KEY_EDGE = /-----(BEGIN|END)[A-Z ]*PRIVATE ?KEY ?(?:BLOCK)?-----/g;
const KEY_BODY = /^[A-Za-z0-9+/=]*$/;
const KEY_HEADER = /^[A-Za-z][A-Za-z0-9-]*: /;
/** A base64 word this long beside a key's first or last line is key text, whatever stands before it. */
const KEY_WORD_MIN = 40;
/** What may differ between the prefixes of two lines: digits, spaces, and diff and code frame marks. */
const PREFIX_CHANGES = /[\d\s>+-]/g;

/** `line` without what `pattern` matches, which must have no capturing group. */
function removeCodes(line: PrintedLine, pattern: RegExp): PrintedLine {
  const positions: number[] = [];
  const add = (at: number): void => {
    if (positions.at(-1) !== at) positions.push(at);
  };
  let removed = 0;
  let next = 0;
  const text = line.text.replace(pattern, (code: string, offset: number) => {
    for (; line.positions[next] < offset; next++) add(line.positions[next] - removed);
    add(offset - removed);
    while (line.positions[next] <= offset + code.length) next++;
    removed += code.length;
    return "";
  });
  for (; next < line.positions.length; next++) add(line.positions[next] - removed);
  return { text, positions };
}

function printedLine(raw: string): PrintedLine {
  // Past the last terminator a device string is unfinished, and looking for its
  // end from each opening would be quadratic.
  const finished = Math.max(raw.lastIndexOf("\x1b\\") + 2, raw.lastIndexOf("\x9c") + 1);
  const head = finished > 1 ? finished : 0;
  const { text, positions } = removeCodes({ text: raw.slice(0, head), positions: [] }, DEVICE_STRINGS);
  return removeCodes({ text: text + raw.slice(head), positions }, TERMINAL_CODES);
}

/** The positions that may hide a secret: those between two characters that are not whitespace. */
function joiningPositions({ text, positions }: PrintedLine): number[] {
  return positions.filter(
    (at) => at > 0 && at < text.length && !/\s/.test(text[at - 1]) && !/\s/.test(text[at]),
  );
}

/**
 * The likely ways to read a line. A code can split a secret, or be all that
 * parts it from the text beside it, and which one cannot be told.
 */
function* readings({ text }: PrintedLine, joins: number[]): Generator<string> {
  yield text;
  if (joins.length === 0) return;

  const spaced = [0, ...joins].map((from, i) => text.slice(from, joins[i])).join(" ");
  for (let from = 0; from === 0 || from + PIECE_OVERLAP < spaced.length; from += PIECE_CHARS - PIECE_OVERLAP) {
    yield spaced.slice(from, from + PIECE_CHARS);
  }

  const before = (at: number, chars = CHARS_AROUND): string => text.slice(Math.max(0, at - chars), at);
  const after = (at: number, chars = CHARS_AROUND): string => text.slice(at, at + chars);
  const fewJoins = joins.length <= ALL_PAIRS_MAX;
  const around = fewJoins ? CHARS_AROUND_ONE : CHARS_AROUND;
  for (const at of joins) yield `${before(at, around)} ${after(at, around)}`;

  const reach = fewJoins ? joins.length : PAIR_REACH;
  for (let i = 0; i < joins.length; i++) {
    for (let j = i + 1; j < joins.length && j <= i + reach; j++) {
      yield `${before(joins[i])} ${text.slice(joins[i], joins[j])} ${after(joins[j])}`;
    }
  }
}

/** Every reading of a line whose codes may hide a secret; none for any other line. */
function* hiddenReadings(line: PrintedLine): Generator<string> {
  const joins = joiningPositions(line);
  if (joins.length > 0) yield* readings(line, joins);
  const unspelled = removeCodes(line, SPELLED_CODES);
  if (unspelled.text !== line.text) yield* readings(unspelled, joiningPositions(unspelled));
}

interface CheckedLines {
  /** Lines before this one are not checked. */
  start: number;
  /** Lines that may hold a secret. */
  secret: Set<number>;
}

/**
 * Checks the lines of each output, from its end. The last output goes first,
 * and while it has lines left the others get an equal share at most; what they
 * do not use is then its own.
 */
function checkLines(outputs: PrintedLine[][], context: string): CheckedLines[] {
  const known = new Map<string, boolean>();
  let left = MAX_CHECKED_CHARS;
  /** Undefined when no more than `reserve` would be left. */
  const mayHoldSecret = (line: PrintedLine, reserve: number): boolean | undefined => {
    for (const reading of hiddenReadings(line)) {
      const input = reading + context;
      let secret = known.get(input);
      const cost = input.length * (secret === undefined ? 1 : REPEAT_COST);
      if (left - cost < reserve) return undefined;
      left -= cost;
      if (secret === undefined) {
        secret = redactSecrets(input) !== input;
        known.set(input, secret);
      }
      if (secret) return true;
    }
    return false;
  };

  const checked = outputs.map((lines): CheckedLines => ({ start: lines.length, secret: new Set() }));
  const check = (o: number, reserve: number): void => {
    for (; checked[o].start > 0; checked[o].start--) {
      const line = checked[o].start - 1;
      const secret = mayHoldSecret(outputs[o][line], reserve);
      if (secret === undefined) return;
      if (secret) checked[o].secret.add(line);
    }
  };
  const last = outputs.length - 1;
  for (let o = last; o >= 0; o--) check(o, (left * o) / (o + 1));
  check(last, 0);
  return checked;
}

/** `text` without the quotes, commas, spaces and printed line breaks around it. */
function unquoted(text: string): string {
  let end = text.length;
  // Not a pattern that ends in `$`: on a long run of quotes that is quadratic.
  for (;;) {
    if (/["'`,\s]/.test(text.charAt(end - 1))) end--;
    else if (/^\\[nr]$/.test(text.slice(Math.max(0, end - 2), end))) end -= 2;
    else break;
  }
  return text.slice(0, end).replace(/^["'`\s]+/, "");
}

/**
 * What a line may hold of a key: all of it, and what follows a prefix like the
 * one before the dashes of the key's first or last line.
 */
function keyTexts(line: string, prefix: string): string[] {
  const texts = [unquoted(line)];
  // Padded, as an empty line may have lost the space that ends its prefix.
  const own = line.padEnd(prefix.length).slice(0, prefix.length);
  if (own.replace(PREFIX_CHANGES, "") === prefix.replace(PREFIX_CHANGES, "")) {
    texts.push(unquoted(line.slice(prefix.length)));
  }
  // A line number can have more or fewer digits than the one beside it.
  const numbered = /^(\D*)\d+(\D*)$/.exec(prefix);
  const head = numbered?.[1].trimEnd() ?? "";
  if (numbered && line.startsWith(head)) {
    const rest = line.slice(head.length).replace(/^\s*\d+/, "");
    if (rest.startsWith(numbered[2])) texts.push(unquoted(rest.slice(numbered[2].length)));
  }
  return texts;
}

/** Whether the last word of a line is long enough to be key text by itself. */
function endsInKeyText(line: string): boolean {
  const word = unquoted(unquoted(line).split(/\s/).at(-1) ?? "");
  return word.length >= KEY_WORD_MIN && KEY_BODY.test(word);
}

/**
 * Lines with each private key replaced by one mask, whole lines at a time. A
 * key that lost its first or last line, because the command was killed or the
 * key runs into another output, is masked as far as lines look like key text.
 */
function maskKeys(lines: PrintedLine[]): PrintedLine[] {
  const edges = lines.flatMap(({ text }, line) =>
    [...text.matchAll(KEY_EDGE)].map((match) => ({
      line,
      begins: match[1] === "BEGIN",
      prefix: text.slice(0, match.index).replace(SPELLED_CODES, ""),
    })));
  if (edges.length === 0) return lines;

  const plain = (i: number): string => lines[i].text.replace(SPELLED_CODES, "");
  const isBlank = (i: number, prefix: string): boolean => keyTexts(plain(i), prefix).includes("");
  const isHeader = (i: number, prefix: string): boolean =>
    keyTexts(plain(i), prefix).some((text) => KEY_HEADER.test(text));
  const isBody = (i: number, prefix: string): boolean =>
    keyTexts(plain(i), prefix).some((text) => KEY_BODY.test(text)) || endsInKeyText(plain(i));

  const out: PrintedLine[] = [];
  /** The first line not yet written or masked. */
  let next = 0;
  const mask = (from: number, to: number): void => {
    if (to < next) return;
    // A key that starts on the line another ended on continues that mask.
    if (from >= next) {
      for (; next < from; next++) out.push(lines[next]);
      out.push({ text: KEY_MASK, positions: [] });
    }
    next = to + 1;
  };

  for (let e = 0; e < edges.length; e++) {
    const { line, begins, prefix } = edges[e];
    const following = edges[e + 1];
    if (begins && following && !following.begins) {
      mask(line, following.line);
      e++;
    } else if (begins) {
      const end = following?.line ?? lines.length;
      let to = line + 1;
      // A blank line ends the headers; without one they are other output.
      let blank = to;
      while (blank < end && isHeader(blank, prefix)) blank++;
      if (blank < end && isBlank(blank, prefix)) to = blank;
      while (to < end && isBody(to, prefix)) to++;
      mask(line, to - 1);
    } else {
      let from = line;
      while (from > next && isBody(from - 1, prefix)) from--;
      if (from < line && isBlank(from, prefix)) while (from > next && isHeader(from - 1, prefix)) from--;
      mask(from, line);
    }
  }
  return [...out, ...lines.slice(next)];
}

/**
 * Outputs of one command without terminal codes and with their secrets masked.
 *
 * A line whose codes may hide a secret is left out whole. When the work of
 * checking runs out, so are the line it ran out in and every line before it.
 *
 * @param shorten May change what is shown of a line, given the text before it.
 */
export function cleanOutputs(
  outputs: string[],
  shorten: (line: PrintedLine, previous: string) => PrintedLine = (line) => line,
): PrintedText[] {
  const printed = outputs.map((output) => output.replace(/\r\n?/g, "\n").split("\n").map(printedLine));
  const context = printed.some((lines) => lines.some(({ text }) => NAMES_AWS.test(text))) ? AWS_CONTEXT : "";
  const streams = printed.map((lines) =>
    maskKeys(lines).map((line, i, all) => shorten(line, all[i - 1]?.text ?? "")));
  const checked = checkLines(streams, context);

  // In one pass and with every line, those left out included: what makes a
  // secret recognisable can be on another line, or in another output.
  const all = streams.map((lines) => lines.map(({ text, shown }) => shown ?? text));
  const redacted = redactSecrets(all.map((lines) => lines.join("\n")).join(`\n${NEXT_OUTPUT}\n`) + context).split("\n");

  // No rule but the one for private keys, masked above, removes a line break.
  // If one ever does, the lines no longer match what was checked: show none.
  const expected = all.reduce((sum, lines) => sum + lines.length + 1, context ? 0 : -1);
  if (redacted.length !== expected) return outputs.map(() => ({ text: "", cut: true }));

  let first = 0;
  return checked.map(({ start, secret }, o) => {
    const lines = redacted
      .slice(first, first + all[o].length)
      .map((line, i) => (secret.has(i) ? LINE_LEFT_OUT : line))
      .slice(start);
    first += all[o].length + 1;
    return { text: lines.join("\n").trim(), cut: start > 0 };
  });
}
