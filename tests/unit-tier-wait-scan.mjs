/**
 * The unit-tier guard's code check: find the real waits a test file's own code
 * writes, without a compiler.
 *
 * A wait is a `setTimeout` inside the executor of a `new Promise(...)` whose
 * callback settles that promise, either directly (`setTimeout(resolve, ms)`)
 * or through a wrapper (`setTimeout(() => resolve(value), ms)`), and whose
 * delay is not 0. A delay that is not a literal (`ms`, `DELAY`) counts, since
 * nothing here can prove it is 0.
 *
 * EXEMPTION. A `setTimeout` whose handle is kept (`t = setTimeout(…)`) is a
 * time limit, not a wait, when the file's code also cancels that name
 * (`clearTimeout(t)`, `clearInterval(t)`). Keeping a handle alone proves
 * nothing: `const t = setTimeout(() => resolve(1), 5)` never cancelled is a
 * wait, and the run-time rule cannot see its wrapped resolve. A cancel on
 * some path only is still accepted here; the run-time rule
 * (tests/unit-tier-guard.mjs) judges whether a directly settling timer was
 * cancelled by the end of the test.
 *
 * The run-time rule cannot see a wrapped resolve (the timer's callback is an
 * arrow function, not the promise's own resolve), and a timer that only runs
 * on a slow machine; this check sees both, so the two together decide a
 * `sleeps` row (TESTING.md#unit-tier-guard).
 *
 * Only code counts. Before it looks, the check blanks the contents of quoted
 * strings, template text, comments and regular expression literals
 * ({@link maskNonCode}), so sample code a test keeps in a string is not read
 * as a wait. Code inside a template's `${...}` stays.
 */

/** Words after which a `/` starts a regular expression, not a division. */
const REGEX_AFTER_WORD = new Set([
  "return", "typeof", "instanceof", "in", "of", "new", "delete", "void", "throw",
  "case", "do", "else", "yield", "await",
]);

/**
 * `source` with every character that is not code replaced by a space: the
 * contents of quoted strings, template text, line and block comments, and the
 * body of a regular expression literal. Newlines stay, so line numbers and
 * offsets are unchanged; the delimiters (quotes, backticks, the regex's
 * slashes) stay too. Code inside `${...}` is kept, nested templates included.
 *
 * @param {string} source
 * @returns {string}
 */
export function maskNonCode(source) {
  const out = source.split("");
  const blank = (from, to) => {
    for (let k = from; k < to; k++) if (out[k] !== "\n" && out[k] !== "\r") out[k] = " ";
  };
  const n = source.length;

  /**
   * Scan code from `i`. Inside a template's `${`, stop at its closing `}` and
   * return that index; at top level, return `n`.
   */
  function code(i, inTemplate) {
    let depth = 0;
    // The last significant token, to tell a regex `/` from a division.
    let prevChar = "";
    let prevWord = "";
    while (i < n) {
      const c = source[i];
      if (c === "'" || c === '"') {
        let j = i + 1;
        while (j < n && source[j] !== c && source[j] !== "\n") j += source[j] === "\\" ? 2 : 1;
        blank(i + 1, Math.min(j, n));
        i = j + 1;
        prevChar = c;
        prevWord = "";
      } else if (c === "`") {
        i = template(i + 1);
        prevChar = "`";
        prevWord = "";
      } else if (c === "/" && source[i + 1] === "/") {
        let j = source.indexOf("\n", i);
        if (j < 0) j = n;
        blank(i, j);
        i = j;
      } else if (c === "/" && source[i + 1] === "*") {
        let j = source.indexOf("*/", i + 2);
        j = j < 0 ? n : j + 2;
        blank(i, j);
        i = j;
      } else if (c === "/" && startsRegex(prevChar, prevWord)) {
        let j = i + 1;
        let inClass = false;
        while (j < n && source[j] !== "\n") {
          if (source[j] === "\\") j++;
          else if (source[j] === "[") inClass = true;
          else if (source[j] === "]") inClass = false;
          else if (source[j] === "/" && !inClass) break;
          j++;
        }
        blank(i + 1, Math.min(j, n));
        i = j + 1;
        prevChar = "/";
        prevWord = "";
      } else if (/[A-Za-z0-9_$]/.test(c)) {
        let j = i;
        while (j < n && /[A-Za-z0-9_$]/.test(source[j])) j++;
        prevWord = source.slice(i, j);
        prevChar = source[j - 1];
        i = j;
      } else {
        if (c === "{") depth++;
        else if (c === "}") {
          if (depth === 0 && inTemplate) return i;
          depth--;
        }
        if (!/\s/.test(c)) {
          prevChar = c;
          prevWord = "";
        }
        i++;
      }
    }
    return n;
  }

  /** Scan template text from `i` (just past the backtick); return the index past its closing backtick. */
  function template(i) {
    while (i < n) {
      const c = source[i];
      if (c === "\\") {
        blank(i, i + 2);
        i += 2;
      } else if (c === "`") {
        return i + 1;
      } else if (c === "$" && source[i + 1] === "{") {
        i = code(i + 2, true) + 1;
      } else {
        blank(i, i + 1);
        i++;
      }
    }
    return n;
  }

  code(0, false);
  return out.join("");
}

/** Whether a `/` after this token starts a regular expression. */
function startsRegex(prevChar, prevWord) {
  if (prevWord) return REGEX_AFTER_WORD.has(prevWord);
  return prevChar === "" || !/[)\]A-Za-z0-9_$'"`]/.test(prevChar);
}

/**
 * Index just past the call whose `(` is at `open`, skipping strings,
 * template literals and comments. Returns `source.length` when unbalanced.
 */
function closeOf(source, open) {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const c = source[i];
    if (c === '"' || c === "'" || c === "`") {
      i = stringEnd(source, i);
    } else if (c === "/" && source[i + 1] === "/") {
      i = source.indexOf("\n", i);
      if (i < 0) return source.length;
    } else if (c === "/" && source[i + 1] === "*") {
      i = source.indexOf("*/", i + 2);
      if (i < 0) return source.length;
      i += 1;
    } else if (c === "(" || c === "[" || c === "{") {
      depth++;
    } else if (c === ")" || c === "]" || c === "}") {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return source.length;
}

/** Index of the closing quote of the string starting at `start`. */
function stringEnd(source, start) {
  const quote = source[start];
  for (let i = start + 1; i < source.length; i++) {
    if (source[i] === "\\") i++;
    else if (source[i] === quote) return i;
    else if (quote === "`" && source[i] === "$" && source[i + 1] === "{") i = closeOf(source, i + 1) - 1;
  }
  return source.length;
}

/** Split call arguments `a, b, c` at top-level commas. */
function splitArgs(text) {
  const args = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'" || c === "`") i = stringEnd(text, i);
    else if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (c === "," && depth === 0) {
      args.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  const last = text.slice(start).trim();
  if (last) args.push(last);
  return args;
}

/** The settle functions' names an executor declares: `(resolve, reject) =>`, `r =>`, `function (res)`. */
function executorParams(executor) {
  const m = /^(?:async\s+)?(?:function\s*\w*\s*\(([^)]*)\)|\(([^)]*)\)\s*(?::[^=]*)?=>|([A-Za-z_$][\w$]*)\s*=>)/.exec(executor);
  if (!m) return [];
  return (m[1] ?? m[2] ?? m[3] ?? "")
    .split(",")
    .map((p) => p.replace(/[:=].*$/s, "").trim())
    .filter((p) => /^[A-Za-z_$][\w$]*$/.test(p));
}

/** Whether a timer callback settles the promise through one of `names`. */
function settles(callback, names) {
  if (names.includes(callback)) return true;
  const body = /^(?:async\s*)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>\s*\{?\s*(?:void\s+)?([A-Za-z_$][\w$]*)\s*\(/.exec(callback)
    ?? /^function\s*\w*\s*\([^)]*\)\s*\{\s*([A-Za-z_$][\w$]*)\s*\(/.exec(callback);
  return body !== null && names.includes(body[1]);
}

/** The delay in ms a literal names, `undefined` for an expression, 0 when absent. */
function delayOf(arg) {
  if (arg === undefined) return 0;
  const literal = arg.replace(/_/g, "");
  return /^\d+(\.\d+)?$/.test(literal) ? Number(literal) : undefined;
}

/**
 * The name a `setTimeout` handle is kept in, from the code just before the
 * call: `t` in `const t = `, `this.limit` in `this.limit = `. `undefined` when
 * the handle is not assigned.
 *
 * @param {string} before
 */
function keptHandle(before) {
  if (/[=!<>]=\s*$/.test(before)) return undefined; // a comparison, not an assignment
  return /([A-Za-z_$][\w$]*(?:\s*\.\s*[A-Za-z_$][\w$]*)*)\s*=\s*$/.exec(before)?.[1]?.replace(/\s+/g, "");
}

/** Whether the code calls `clearTimeout`/`clearInterval` on `name` (also as `Number(name)`). */
function isCleared(source, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`\\bclear(?:Timeout|Interval)\\s*\\(\\s*(?:Number\\s*\\(\\s*)?${escaped}(?![\\w$.])`).test(source);
}

/**
 * The waits above 0 ms a test file's own code writes.
 *
 * @param {string} source
 * @returns {{ line: number, delay: string }[]}  `delay` as written.
 */
export function findPromiseWaits(text) {
  const source = maskNonCode(text);
  const waits = [];
  const promise = /\bnew\s+Promise\s*(?:<[^>()]*>)?\s*\(/g;
  for (let m; (m = promise.exec(source)); ) {
    const open = m.index + m[0].length - 1;
    const close = closeOf(source, open);
    const raw = source.slice(open + 1, close - 1);
    const start = open + 1 + raw.length - raw.trimStart().length;
    const executor = raw.trim();
    const names = executorParams(executor);
    if (names.length === 0) continue;
    const timer = /\bsetTimeout\s*\(/g;
    for (let t; (t = timer.exec(executor)); ) {
      // A kept handle is a limit, not a wait, only when the file cancels it.
      const kept = keptHandle(executor.slice(0, t.index));
      if (kept !== undefined && isCleared(source, kept)) continue;
      const tOpen = t.index + t[0].length - 1;
      const [callback, delay] = splitArgs(executor.slice(tOpen + 1, closeOf(executor, tOpen) - 1));
      if (callback === undefined || !settles(callback, names)) continue;
      const ms = delayOf(delay);
      if (ms === 0) continue;
      waits.push({ line: source.slice(0, start + t.index).split("\n").length, delay: delay ?? "" });
    }
  }
  return waits;
}
