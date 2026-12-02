/**
 * What an `.htaccess` file says about which URLs a PHP site serves, read as
 * text (no web server is run, LS16): access denials and front-controller
 * rewrites. Used by the docroot routes (`php-docroot.ts`).
 *
 * - **Directory access**, outside a `<Files>` block, read as two models and
 *   joined as Apache's default `Satisfy All` does (the stricter wins: denied,
 *   then restricted, then granted; a tie goes to the earlier line):
 *   - 2.4's mod_authz_core: sibling `Require` lines are `<RequireAny>`, so
 *     `Require all granted` grants, else `Require ip|host|local`
 *     (mod_authz_host) restricts, else `Require all denied` denies.
 *   - 2.2's mod_access_compat: under `Order deny,allow` (the default) an
 *     `Allow` overrides a `Deny`, so `Allow from all` grants, `Deny from all`
 *     with `Allow from <clients>` restricts, and `Deny from all` alone
 *     denies; under `Order allow,deny` (or `mutual-failure`) `Deny from all`
 *     denies, else `Allow from all` grants, else `Allow from <clients>`
 *     restricts. `Deny from <clients>` is not read: the rest are served.
 *   A denial covers the directory and everything below it; a grant opens it
 *   again below a denied parent. A restricted directory's files are still
 *   served, to the clients named, so they stay routes. A rule inside
 *   `<Limit>`/`<LimitExcept>` counts only when the block covers GET or POST
 *   (`<LimitExcept GET POST>` covers neither); other containers
 *   (`<IfModule>`) are read through, so both halves of the dual-version
 *   idiom are read and joined.
 * - **File access**: the same denials inside `<Files name>`,
 *   `<Files ~ "regex">` or `<FilesMatch "regex">` deny the files whose name
 *   matches, in the directory and below. A restriction inside them is not read.
 * - **`RedirectMatch 403 regex`**: denies every URL path the regex matches.
 * - A `RedirectMatch 403` or `<Files>` regex that could backtrack
 *   exponentially or to a high polynomial degree ({@link mayBacktrack}:
 *   `(a+)+`, `.*.*.*.*x`, `.{0,99}` four times in a row) is not compiled: its rule is not applied, noticed
 *   with its line, so a crafted pattern cannot stall the analysis on a long
 *   page name.
 * - **Front controllers**: `RewriteRule pattern target [flags]` whose target,
 *   less its query string and any path info after `.php`, is a literal `.php`
 *   path (`index.php?q=$1`, `index.php/$1`), not a redirect, proxy, forbidden
 *   or gone rule; `FallbackResource /index.php`. A `.php` file chosen by a
 *   back-reference or variable (`$1.php`) is a notice.
 *   A relative target is under `RewriteBase`, else the directory.
 *
 * A line ending in `\` continues on the next; a line starting with `#` is a
 * comment. Directive and container names are case-insensitive. A logical
 * line longer than 64 KiB is skipped and counted in a notice.
 *
 * @module lang-php/php-htaccess
 */

import { isOverlongLine, overlongLinesNotice } from "./php-line-cap.js";

/** A directory's access in one `.htaccess` file. */
export interface HtaccessAccess {
  readonly denied: boolean;
  readonly line: number;
  readonly restriction?: string;
}

/** A `<Files>`/`<FilesMatch>` block's denial. */
export interface HtaccessFileDenial {
  /** Whether the block names `name` (a file name, no directory). */
  readonly matches: (name: string) => boolean;
  readonly line: number;
}

/** A `RedirectMatch 403` rule. */
export interface HtaccessUrlDenial {
  readonly pattern: RegExp;
  readonly line: number;
}

/** A rewrite to a PHP file. */
export interface HtaccessFrontController {
  readonly directive: "RewriteRule" | "FallbackResource";
  /** The rule's pattern as written; absent for `FallbackResource`. */
  readonly pattern?: string;
  /** The target's file as written: query string, fragment and path info after `.php` removed. */
  readonly target: string;
  readonly line: number;
}

export interface Htaccess {
  /** Project-relative path of the file. */
  readonly file: string;
  /**
   * Directory-wide access, absent when the file sets none (rules in the
   * module comment). `restriction` is the restricting directive as written
   * (`Require ip 10.0.0.0/8`, `Allow from 10.0.0.0/8`), set when the
   * directory is served only to the clients it names.
   */
  readonly access?: HtaccessAccess;
  readonly fileDenials: readonly HtaccessFileDenial[];
  readonly urlDenials: readonly HtaccessUrlDenial[];
  /** `RewriteBase` as written. */
  readonly rewriteBase?: string;
  readonly frontControllers: readonly HtaccessFrontController[];
  /** What was skipped, one sentence each. */
  readonly notices: readonly string[];
}

const isSpace = (c: string): boolean => /\s/.test(c);
const isLineTerminator = (c: string): boolean => c === "\n" || c === "\r" || c === "\u2028" || c === "\u2029";

/**
 * Where the quoted word opening before `from` closes: `closed` with the
 * closing quote's index, or not, with the index its scan stopped at (the end,
 * or a `\` before a line terminator). A `\` escapes the next character.
 */
function closingQuote(text: string, from: number): { readonly closed: boolean; readonly at: number } {
  let i = from;
  while (i < text.length) {
    const c = text[i]!;
    if (c === '"') return { closed: true, at: i };
    if (c === "\\") {
      if (i + 1 >= text.length || isLineTerminator(text[i + 1]!)) return { closed: false, at: i };
      i += 2;
    } else i += 1;
  }
  return { closed: false, at: i };
}

/**
 * One directive line's words; a double-quoted word keeps its spaces, quotes
 * removed and only `\"` unescaped (regex backslashes stay). A `"` with no
 * closing quote starts a plain word, a run of non-space as any other.
 *
 * A hand-written scan: the regex it replaces, `/"((?:[^"\\]|\\.)*)"|(\S+)/g`,
 * rescans to the end from every unclosed quote, quadratic on repository input.
 * Here no stretch is scanned for a closing quote twice: a quote that starts a
 * word inside a stretch an earlier unclosed quote scanned would have closed it.
 */
export function htaccessWords(text: string): string[] {
  const out: string[] = [];
  let unclosedUntil = 0;
  let i = 0;
  while (i < text.length) {
    if (isSpace(text[i]!)) {
      i += 1;
      continue;
    }
    if (text[i] === '"' && i >= unclosedUntil) {
      const close = closingQuote(text, i + 1);
      if (close.closed) {
        out.push(text.slice(i + 1, close.at).replace(/\\"/g, '"'));
        i = close.at + 1;
        continue;
      }
      unclosedUntil = close.at;
    }
    const start = i;
    while (i < text.length && !isSpace(text[i]!)) i += 1;
    out.push(text.slice(start, i));
  }
  return out;
}

/** Logical lines with their first physical line number. */
function logicalLines(text: string): Array<{ text: string; line: number }> {
  const out: Array<{ text: string; line: number }> = [];
  let pending: { text: string; line: number } | undefined;
  text.split(/\r?\n/).forEach((raw, i) => {
    const continued = raw.endsWith("\\");
    const part = continued ? raw.slice(0, -1) : raw;
    pending = pending ? { text: `${pending.text} ${part.trim()}`, line: pending.line } : { text: part, line: i + 1 };
    if (continued) return;
    out.push(pending);
    pending = undefined;
  });
  if (pending) out.push(pending);
  return out;
}

const isDenial = (w: readonly string[]): boolean =>
  (w[0] === "deny" && w[1] === "from" && w[2] === "all") || (w[0] === "require" && w[1] === "all" && w[2] === "denied");

const isGrant = (w: readonly string[]): boolean =>
  (w[0] === "allow" && w[1] === "from" && w[2] === "all") || (w[0] === "require" && w[1] === "all" && w[2] === "granted");

/**
 * `Require ip|host|local` (mod_authz_host) or `Allow from <clients>`
 * (mod_access_compat): only the clients it names are served.
 */
const isRestriction = (w: readonly string[]): boolean =>
  (w[0] === "require" && (((w[1] === "ip" || w[1] === "host") && w[2] !== undefined) || w[1] === "local")) ||
  (w[0] === "allow" && w[1] === "from" && w[2] !== undefined && w[2] !== "all");

/** A directive that bears on who is served the pages, `Order` included. */
const isAccessRule = (w: readonly string[]): boolean => isDenial(w) || isGrant(w) || isRestriction(w) || w[0] === "order";

/** One access model's directives in a file, the first line of each kind. */
interface AccessLines {
  denied?: number;
  granted?: number;
  restricted?: { readonly line: number; readonly directive: string };
}

const denial = (line: number): HtaccessAccess => ({ denied: true, line });
const grant = (line: number): HtaccessAccess => ({ denied: false, line });
const restriction = (r: { readonly line: number; readonly directive: string }): HtaccessAccess => ({
  denied: false,
  line: r.line,
  restriction: r.directive,
});

/** mod_authz_core: sibling `Require` lines are `<RequireAny>`, so any one that succeeds serves. */
function requireAccess(r: AccessLines): HtaccessAccess | undefined {
  if (r.granted !== undefined) return grant(r.granted);
  if (r.restricted !== undefined) return restriction(r.restricted);
  return r.denied === undefined ? undefined : denial(r.denied);
}

/**
 * mod_access_compat: `Order deny,allow` (the default) serves by default and
 * lets an `Allow` override a `Deny`; `Order allow,deny` and `mutual-failure`
 * deny by default and let a `Deny` override an `Allow`. An `Order` with no
 * `Allow`/`Deny` beside it is not read.
 */
function compatAccess(c: AccessLines, allowFirst: boolean): HtaccessAccess | undefined {
  if (allowFirst) {
    if (c.denied !== undefined) return denial(c.denied);
    if (c.granted !== undefined) return grant(c.granted);
    return c.restricted === undefined ? undefined : restriction(c.restricted);
  }
  if (c.granted !== undefined) return grant(c.granted);
  if (c.denied === undefined) return undefined;
  return c.restricted === undefined ? denial(c.denied) : restriction(c.restricted);
}

const strictness = (a: HtaccessAccess): number => (a.denied ? 2 : a.restriction !== undefined ? 1 : 0);

/** `Satisfy All`, the default: a client must pass both models, so the stricter wins. */
function joinAccess(a: HtaccessAccess | undefined, b: HtaccessAccess | undefined): HtaccessAccess | undefined {
  if (a === undefined || b === undefined) return a ?? b;
  if (strictness(a) !== strictness(b)) return strictness(a) > strictness(b) ? a : b;
  return a.line <= b.line ? a : b;
}

/** Flags that make a rule something other than an internal rewrite: redirect, forbidden, gone, proxy. */
const NOT_INTERNAL = /^(r|redirect|f|forbidden|g|gone|p|proxy)(=|$)/i;

/** `{n}`, `{n,}` or `{n,m}` at `lastIndex`; any other `{` is a literal. */
const BRACE_QUANTIFIER = /\{(\d+)(,(\d*))?\}/y;

/**
 * The quantifier at `i` of a regex source: its length (a lazy `?` after it
 * included), whether it repeats (`*`, `+`, `{n,}`, `{n,m}` with m > 1;
 * not `?`, `{0,1}` or `{1}`) and how much choice it leaves the engine
 * ({@link choiceBits}); undefined when none starts there.
 */
function quantifierAt(source: string, i: number): { readonly length: number; readonly repeats: boolean; readonly bits: number } | undefined {
  const c = source[i];
  let length: number;
  let least: number;
  let most: number;
  if (c === "*" || c === "+" || c === "?") [length, least, most] = [1, c === "+" ? 1 : 0, c === "?" ? 1 : Infinity];
  else if (c === "{") {
    BRACE_QUANTIFIER.lastIndex = i;
    const brace = BRACE_QUANTIFIER.exec(source);
    if (brace === null) return undefined;
    least = Number(brace[1]);
    [length, most] = [brace[0].length, brace[2] === undefined ? least : brace[3] === "" ? Infinity : Number(brace[3])];
  } else return undefined;
  return { length: source[i + length] === "?" ? length + 1 : length, repeats: most > 1, bits: choiceBits(least, most) };
}

/**
 * The choice an unbounded quantifier (`*`, `+`, `{n,}`) leaves the engine, in
 * bits: as much as one that may take any of 128 counts. A bounded quantifier
 * wider than that counts the same, since on a page name no longer than its
 * bound it backtracks as `*` does.
 */
const UNBOUNDED_BITS = 7;

/**
 * Unbounded quantifiers one alternative may hold in a row. A name that fails
 * `^.*.*.*.*x$` costs the engine a polynomial of degree 4 in its length:
 * 1.2 s for one 255-character name, minutes at degree 8 on 45 characters;
 * degree 3 stays near 15 ms there.
 */
const MAX_UNBOUNDED_IN_A_ROW = 3;

/**
 * The choice one alternative may hold in a row, in bits: three unbounded
 * quantifiers' worth. A bounded quantifier counts the same way, by how many
 * counts it may take, so a run of `.{0,99}` (6.6 bits each, 6.5 s at eight on
 * a 40-character name), `.{0,8}` (3.2 bits, 90 s at twelve) or `a?` (1 bit,
 * 24 s at thirty) is refused before it gets there; `.{0,99}` three times,
 * `.{0,8}` six times or `a?` twenty-one times stays under 50 ms.
 */
const MAX_BITS_IN_A_ROW = MAX_UNBOUNDED_IN_A_ROW * UNBOUNDED_BITS;

/**
 * The choice a quantifier of `least` to `most` repeats leaves the engine, in
 * bits: log2 of how many counts it may take, {@link UNBOUNDED_BITS} at most.
 * `{n}` leaves none, `?` one bit, `{1,4}` two, `*` and `.{0,200}` seven.
 */
function choiceBits(least: number, most: number): number {
  return most === Infinity ? UNBOUNDED_BITS : Math.min(UNBOUNDED_BITS, Math.log2(Math.max(1, most - least + 1)));
}

/** What {@link backtrackingRisk} found, as the notice says it. */
const RISKS = {
  exponential: "repeats a group holding a quantifier or alternation, which can take exponential time to match",
  polynomial: `holds quantifiers in a row that leave more choice than ${MAX_UNBOUNDED_IN_A_ROW} unbounded ones, which can take polynomial time to match`,
} as const;

/**
 * Why a regex may take super-linear time in V8's backtracking engine, or
 * undefined. `exponential`: a group it repeats ({@link quantifierAt}) that
 * holds a quantifier or an alternation (`(a+)+`, `(\w*\s?)*`, `(a|a)+`,
 * `((a+))+`), whose overlapping ways to match the engine retries one by one
 * when the subject fails. `polynomial`: quantifiers in one alternative whose
 * choice ({@link choiceBits}) adds up to more than {@link MAX_BITS_IN_A_ROW},
 * a group's counting as much as its own alternative holds
 * (`.*a.*b.*c.*d`, `(.*)(.*)(.*)(.*)`, `.{0,99}` four times, `a?`
 * twenty-two times). A group that holds choice counts it once, whatever
 * quantifier follows: one that repeats it is `exponential`, and V8 takes
 * skipping an optional group and matching it empty as one way. A single
 * scan of the source,
 * escapes and character classes skipped, groups on a stack, so it stays
 * linear itself. It errs towards refusing: a repeated alternation of
 * disjoint words (`(a|b)+`), or quantifiers a literal separates
 * (`^/[^/]+/[^/]+/[^/]+/[^/]+$`), are refused too.
 */
function backtrackingRisk(source: string): keyof typeof RISKS | undefined {
  /**
   * Each open group, the root frame being the pattern: whether it holds a
   * quantifier or alternation, the choice in bits in a row in its current
   * alternative, and the most in any alternative it closed.
   */
  const open: { holds: boolean; run: number; most: number }[] = [{ holds: false, run: 0, most: 0 }];
  let i = 0;
  while (i < source.length) {
    const c = source[i]!;
    let group: { readonly holds: boolean; readonly most: number } | undefined;
    if (c === "(") {
      open.push({ holds: false, run: 0, most: 0 });
      i += 1;
      // `(?:`, `(?=`, `(?!`, `(?<=`, `(?<!`, `(?<name>`: the `?` is no quantifier.
      if (source[i] === "?") {
        if (source[i + 1] !== "<") i += 2;
        else if (source[i + 2] === "=" || source[i + 2] === "!") i += 3;
        else {
          const close = source.indexOf(">", i);
          i = close < 0 ? source.length : close + 1;
        }
      }
      continue;
    }
    if (c === "|") {
      const frame = open[open.length - 1]!;
      [frame.holds, frame.most, frame.run] = [true, Math.max(frame.most, frame.run), 0];
      i += 1;
      continue;
    }
    if (c === ")" && open.length > 1) {
      const closed = open.pop()!;
      group = { holds: closed.holds, most: Math.max(closed.most, closed.run) };
      i += 1;
    } else if (c === "\\") i += 2;
    else if (c === "[") {
      // A class is one atom: to its `]`, escapes skipped (`[]` is empty in JavaScript).
      i += 1;
      while (i < source.length && source[i] !== "]") i += source[i] === "\\" ? 2 : 1;
      i += 1;
    } else i += 1;
    const quantifier = quantifierAt(source, i);
    if (quantifier !== undefined) {
      if (quantifier.repeats && group?.holds === true) return "exponential";
      i += quantifier.length;
    }
    const frame = open[open.length - 1]!;
    if (quantifier !== undefined || group?.holds === true) frame.holds = true;
    frame.run += group !== undefined && group.most > 0 ? group.most : (quantifier?.bits ?? 0);
    if (frame.run > MAX_BITS_IN_A_ROW) return "polynomial";
  }
  return undefined;
}

/** Whether a regex may take super-linear time to match; {@link backtrackingRisk} says why. */
export function mayBacktrack(source: string): boolean {
  return backtrackingRisk(source) !== undefined;
}

/** The sentence naming a pattern {@link mayBacktrack} refuses, `what` being its directive. */
const backtrackingNotice = (file: string, line: number, what: string, pattern: string): string =>
  `${file}:${line} ${what} pattern ${pattern} ${RISKS[backtrackingRisk(pattern) ?? "exponential"]};`;

/** The regex of a `<FilesMatch "regex">` or `<Files ~ "regex">` block; undefined for a wildcard name. */
function filesRegex(args: readonly string[], regex: boolean): string | undefined {
  const [first, second] = args;
  if (regex) return first;
  return first === "~" ? second : undefined;
}

/** A `<Files>` block's name test: a wildcard name, or a regex with `~`. */
function filesMatcher(args: readonly string[], regex: boolean): ((name: string) => boolean) | undefined {
  const [first] = args;
  if (first === undefined) return undefined;
  const source = filesRegex(args, regex);
  if (source !== undefined) {
    try {
      const re = new RegExp(source);
      return (name) => re.test(name);
    } catch {
      return undefined;
    }
  }
  // Wildcards per Apache's fnmatch: `*` and `?`, never across `/`.
  const re = new RegExp(`^${first.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]")}$`);
  return (name) => re.test(name);
}

/** Read one `.htaccess` file's text. */
export function parseHtaccess(file: string, text: string): Htaccess {
  const required: AccessLines = {};
  const compat: AccessLines = {};
  let allowFirst = false;
  const fileDenials: HtaccessFileDenial[] = [];
  const urlDenials: HtaccessUrlDenial[] = [];
  const frontControllers: HtaccessFrontController[] = [];
  const notices: string[] = [];
  let rewriteBase: string | undefined;
  /**
   * Open containers: a `<Files>` block's matcher, `other-methods` for a
   * `<Limit>`/`<LimitExcept>` that covers neither GET nor POST, or null for one read through.
   */
  const containers: Array<((name: string) => boolean) | null | "unreadable" | "other-methods"> = [];

  let overlong = 0;
  for (const { text: lineText, line } of logicalLines(text)) {
    if (isOverlongLine(lineText)) {
      overlong += 1;
      continue;
    }
    const trimmed = lineText.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const open = /^<\s*([A-Za-z]+)\b(.*?)>$/.exec(trimmed);
    if (open) {
      const name = open[1]!.toLowerCase();
      if (name === "files" || name === "filesmatch") {
        const args = htaccessWords(open[2]!);
        const pattern = filesRegex(args, name === "filesmatch");
        if (pattern !== undefined && mayBacktrack(pattern)) {
          notices.push(`${backtrackingNotice(file, line, `<${open[1]}>`, pattern)} its access rules are not applied.`);
          containers.push("unreadable");
          continue;
        }
        const matcher = filesMatcher(args, name === "filesmatch");
        if (matcher === undefined) notices.push(`${file}:${line} <${open[1]}> has a pattern that could not be read; its access rules are not applied.`);
        containers.push(matcher ?? "unreadable");
      } else if (name === "limit" || name === "limitexcept") {
        // <Limit m…> applies to the methods listed, <LimitExcept m…> to all others.
        const listed = new Set(htaccessWords(open[2]!).map((m) => m.toUpperCase()));
        const pages = name === "limit" ? listed.has("GET") || listed.has("POST") : !listed.has("GET") || !listed.has("POST");
        containers.push(pages ? null : "other-methods");
      } else {
        containers.push(null);
      }
      continue;
    }
    if (/^<\s*\//.test(trimmed)) {
      containers.pop();
      continue;
    }
    const raw = htaccessWords(trimmed);
    const w = raw.map((x) => x.toLowerCase());
    // Access rules for methods other than GET and POST say nothing about the pages.
    if (containers.includes("other-methods") && isAccessRule(w)) continue;
    const files = containers.find((c) => c !== null && c !== "other-methods");
    if (isAccessRule(w)) {
      if (files !== undefined) {
        if (isDenial(w) && files !== "unreadable") fileDenials.push({ matches: files, line });
      } else if (w[0] === "order") {
        allowFirst = /^(allow,deny|mutual-failure)$/.test(w.slice(1).join(""));
      } else {
        const lines = w[0] === "require" ? required : compat;
        if (isDenial(w)) lines.denied ??= line;
        else if (isGrant(w)) lines.granted ??= line;
        else lines.restricted ??= { line, directive: raw.join(" ") };
      }
      continue;
    }
    if (files !== undefined) continue;
    switch (w[0]) {
      case "redirectmatch": {
        if (raw[1] !== "403" || raw[2] === undefined) break;
        if (mayBacktrack(raw[2])) {
          notices.push(`${backtrackingNotice(file, line, "RedirectMatch 403", raw[2])} it is not applied.`);
          break;
        }
        try {
          urlDenials.push({ pattern: new RegExp(raw[2]), line });
        } catch {
          notices.push(`${file}:${line} RedirectMatch 403 pattern ${raw[2]} could not be read; it is not applied.`);
        }
        break;
      }
      case "rewritebase":
        if (raw[1] !== undefined) rewriteBase = raw[1];
        break;
      case "rewriterule": {
        const [, pattern, target, flags] = raw;
        if (pattern === undefined || target === undefined) break;
        if (flags !== undefined && flags.replace(/^\[|\]$/g, "").split(",").some((f) => NOT_INTERNAL.test(f.trim()))) break;
        addFrontController(frontControllers, notices, file, { directive: "RewriteRule", pattern, target, line });
        break;
      }
      case "fallbackresource":
        if (raw[1] !== undefined) addFrontController(frontControllers, notices, file, { directive: "FallbackResource", target: raw[1], line });
        break;
    }
  }
  if (overlong > 0) notices.push(overlongLinesNotice(file, overlong, "access and rewrite rules"));
  const access = joinAccess(requireAccess(required), compatAccess(compat, allowFirst));
  return { file, ...(access && { access }), fileDenials, urlDenials, ...(rewriteBase !== undefined && { rewriteBase }), frontControllers, notices };
}

/**
 * A rewrite target's file part: the text before its query string or fragment,
 * cut after a `.php` followed by `/` (path info, `index.php/$1`).
 */
function targetFile(target: string): string {
  const file = target.split(/[?#]/)[0]!;
  const pathInfo = /\.php(?=\/)/i.exec(file);
  return pathInfo === null ? file : file.slice(0, pathInfo.index + 4);
}

/**
 * A rewrite target's local `.php` file: `{ path }` when literal, `"dynamic"`
 * when a back-reference or variable chooses it (`$1.php`), else undefined.
 */
function phpTarget(target: string): { readonly path: string } | "dynamic" | undefined {
  const file = targetFile(target);
  if (/^[a-z][a-z0-9+.-]*:/i.test(file) || !file.toLowerCase().endsWith(".php")) return undefined;
  return /[$%]/.test(file) ? "dynamic" : { path: file };
}

/** Records `target`'s front controller, or a notice when the request chooses its file. */
function addFrontController(
  frontControllers: HtaccessFrontController[],
  notices: string[],
  file: string,
  rule: HtaccessFrontController,
): void {
  const target = phpTarget(rule.target);
  if (target === undefined) return;
  if (target === "dynamic") notices.push(`${file}:${rule.line} ${rule.directive} target ${rule.target} takes its PHP file from the request; no route recorded.`);
  else frontControllers.push({ ...rule, target: target.path });
}
