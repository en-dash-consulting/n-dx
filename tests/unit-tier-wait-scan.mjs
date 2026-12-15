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
 * EXEMPTION. A `setTimeout` whose handle is kept (`t = setTimeout(…)`) is
 * skipped, because keeping the handle is how a time limit gets cancelled.
 * That is acceptable only because the run-time rule (tests/unit-tier-guard.mjs)
 * still catches such a timer when nothing cancels it by the end of the test;
 * tests/unit/unit-tier-guard.test.js has a test for exactly that case.
 *
 * The run-time rule cannot see a wrapped resolve (the timer's callback is an
 * arrow function, not the promise's own resolve), and a timer that only runs
 * on a slow machine; this check sees both, so the two together decide a
 * `sleeps` row (TESTING.md#unit-tier-guard).
 */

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
 * The waits above 0 ms a test file's own code writes.
 *
 * @param {string} source
 * @returns {{ line: number, delay: string }[]}  `delay` as written.
 */
export function findPromiseWaits(source) {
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
      // A kept handle is a limit someone may cancel; the run-time rule judges it.
      if (/(?:^|[^=!<>])=\s*$/.test(executor.slice(0, t.index))) continue;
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
