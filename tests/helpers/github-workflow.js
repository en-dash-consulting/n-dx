/**
 * Reads GitHub Actions workflow files as text, for the root tests that hold
 * `.github/workflows/*.yml` to a contract. There is no YAML dependency at the
 * root, so this parses only the shapes the workflows use: top-level `jobs:`,
 * a job's `steps:` and its `strategy.matrix` (list axes plus `include`). A
 * line at a job's or a step's key indent that is not a key it can read
 * throws, so a setting is never dropped in silence.
 */

export const indentOf = (line) => line.length - line.trimStart().length;
export const meaningful = (line) => line.trim() !== "" && !line.trimStart().startsWith("#");
const unquote = (value) => value.trim().replace(/^(['"])(.*)\1$/, "$2");
const stripComment = (value) => value.replace(/(^|\s+)#.*$/, "");

/** Where a job's keys sit; parseSteps derives every step indent from it. */
const JOB_KEY_INDENT = 4;

/**
 * Reads `key: value` from `text` (a line with its indent removed): the key
 * plain, single-quoted or double-quoted, with optional spaces before the
 * colon. Returns `{ key, value }` with the raw value, or null when `text` is
 * not a key this reader knows: a flow mapping, `? key`, a merge key `<<`, an
 * alias, an anchor, or a quoted key with an escape.
 */
export function readKey(text) {
  const kv = /^(?:([\w-]+)|"([\w -]+)"|'([\w -]+)')\s*:(?:\s+(.*)|\s*)$/.exec(text);
  if (!kv) return null;
  return { key: kv[1] ?? kv[2] ?? kv[3], value: kv[4] ?? "" };
}

/** `readKey` on a line, or a throw naming the line. */
function requireKey(line, where) {
  const kv = readKey(line.trim());
  if (!kv) throw new Error(`unreadable key in ${where}: ${JSON.stringify(line)}`);
  return kv;
}

const isBlockScalar = (value) => /^[|>][-+0-9]*$/.test(stripComment(value).trim());

/**
 * `{ name: lines }` for each job under the top-level `jobs:`. A header may be
 * quoted and may carry a trailing comment. Any other line indented less than
 * a job's body throws, so a job this parser cannot read is never folded into
 * the job above it in silence. Each job's keys are checked by jobKeys.
 */
export function parseJobs(text) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const start = lines.findIndex((l) => /^jobs:\s*(#.*)?$/.test(l));
  if (start < 0) throw new Error("workflow has no top-level `jobs:`");
  const jobs = {};
  let current = null;
  for (const line of lines.slice(start + 1)) {
    if (!meaningful(line)) {
      if (current) jobs[current].push(line);
      continue;
    }
    if (indentOf(line) === 0) break;
    const header = /^ {2}(?:([\w-]+)|"([\w-]+)"|'([\w-]+)'):\s*(#.*)?$/.exec(line);
    if (header) {
      current = header[1] ?? header[2] ?? header[3];
      if (current in jobs) throw new Error(`job ${current} is declared twice`);
      jobs[current] = [];
    } else if (indentOf(line) < JOB_KEY_INDENT || !current) {
      throw new Error(`unrecognised line under jobs: ${JSON.stringify(line)}`);
    } else {
      jobs[current].push(line);
    }
  }
  for (const job of Object.values(jobs)) jobKeys(job);
  return jobs;
}

/**
 * `{ key: raw value }` for every key of a job. A line at the job's key indent
 * that readKey cannot read throws, naming it. Deeper lines (nested maps,
 * block scalars) are not keys, and nor is a `- ` item at that indent: YAML
 * reads it as an entry of the list under the key above.
 */
export function jobKeys(jobLines) {
  const keys = {};
  for (const line of jobLines) {
    if (!meaningful(line) || indentOf(line) !== JOB_KEY_INDENT || /^\s*-(\s|$)/.test(line)) continue;
    const { key, value } = requireKey(line, "a job");
    keys[key] = value;
  }
  return keys;
}

/** A job-level scalar (`name`, `runs-on`, …), or null when the job does not set it. */
export function jobScalar(jobLines, key) {
  const keys = jobKeys(jobLines);
  return key in keys ? unquote(stripComment(keys[key])) : null;
}

/** Index in `lines` of the `key:` line at `indent` that opens a nested block, or -1. */
function blockHead(lines, key, indent) {
  return lines.findIndex((l) => {
    if (!meaningful(l) || indentOf(l) !== indent) return false;
    const kv = readKey(l.trim());
    return kv?.key === key && stripComment(kv.value).trim() === "";
  });
}

/** The lines nested under `key:` at `indent` inside `lines`. */
export function block(lines, key, indent) {
  const at = blockHead(lines, key, indent);
  if (at < 0) return null;
  const body = [];
  for (const line of lines.slice(at + 1)) {
    if (meaningful(line) && indentOf(line) <= indent) break;
    body.push(line);
  }
  return body;
}

/**
 * Steps of a job: `{ name, id, if, run, index, ... }`, with block scalars
 * joined. A step's first key may be any key. A `with:` map is flattened into
 * the step under its own keys. `indent` is the indent of the `steps:` key: a
 * job's in a workflow, 2 under a composite action's `runs:`. Steps not indented
 * the way this parser reads them throw rather than go unseen, and so does a
 * line at a step's key indent (its first line after `- ` included) that
 * readKey cannot read.
 */
export function parseSteps(jobLines, indent = JOB_KEY_INDENT) {
  const itemIndent = indent + 2;
  const keyIndent = indent + 4;
  const nestedIndent = indent + 6;
  const at = blockHead(jobLines, "steps", indent);
  const next = jobLines.slice(at + 1).find(meaningful);
  if (at >= 0 && next !== undefined && indentOf(next) <= indent && /^\s*- /.test(next)) {
    throw new Error(`steps must be indented under \`steps:\`: ${JSON.stringify(next)}`);
  }
  const stepsBlock = block(jobLines, "steps", indent) ?? [];
  const steps = [];
  let current = null;
  let scalarKey = null;
  for (const line of stepsBlock) {
    if (!meaningful(line)) continue;
    const item = indentOf(line) === itemIndent ? /^\s*- (.*)$/.exec(line) : null;
    if (!item && (indentOf(line) <= itemIndent || !current)) {
      throw new Error(`unrecognised line under steps: ${JSON.stringify(line)}`);
    }
    if (item) {
      current = { index: steps.length, run: "" };
      steps.push(current);
      scalarKey = readStepKey(current, requireKey(item[1], "a step"));
    } else if (indentOf(line) === keyIndent) {
      scalarKey = readStepKey(current, requireKey(line, "a step"));
    } else if (scalarKey && indentOf(line) > keyIndent) {
      current[scalarKey] += `${line.trim()}\n`;
    } else if (indentOf(line) === nestedIndent) {
      const kv = readKey(line.trim());
      if (kv) readStepKey(current, kv);
    }
  }
  return steps;
}

/** Records one key of a step; returns the key when its value is a block scalar. */
function readStepKey(step, { key, value }) {
  if (isBlockScalar(value)) {
    step[key] = "";
    return key;
  }
  step[key] = unquote(stripComment(value));
  return null;
}

/** A flow list `[a, b]` or a scalar. */
function parseValue(raw) {
  const text = stripComment(raw).trim();
  const flow = /^\[(.*)\]$/.exec(text);
  return flow ? flow[1].split(",").map(unquote) : unquote(text);
}

/**
 * The matrix combinations of a job, expanded the way GitHub Actions does: the
 * product of the list keys, then each `include` entry merged into every
 * original combination it overwrites no original value of, or added on its
 * own when it fits none. An added combination is never merged into by a later
 * entry (GitHub's documented `fruit: banana` example). A matrix with no list
 * keys has no original combination: each `include` entry is its own job.
 */
export function matrixCombinations(jobLines) {
  const strategy = block(jobLines, "strategy", 4);
  const matrix = strategy && block(strategy, "matrix", 6);
  if (!matrix) return [{}];

  const axes = {};
  const includes = [];
  let inInclude = false;
  for (const line of matrix.filter(meaningful)) {
    const indent = indentOf(line);
    if (indent === 8) {
      const { key, value } = requireKey(line, "a matrix");
      inInclude = key === "include";
      if (!inInclude) axes[key] = parseValue(value);
      continue;
    }
    if (!inInclude) continue;
    const entry = /^- (.*)$/.exec(line.trim());
    if (entry) includes.push({});
    const kv = readKey(entry ? entry[1] : line.trim());
    if (kv) includes[includes.length - 1][kv.key] = parseValue(kv.value);
  }

  if (Object.keys(axes).length === 0 && includes.length > 0) return includes.map((entry) => ({ ...entry }));
  let combos = [{}];
  for (const [key, values] of Object.entries(axes)) {
    const list = Array.isArray(values) ? values : [values];
    combos = combos.flatMap((c) => list.map((v) => ({ ...c, [key]: v })));
  }
  const original = combos.map((c) => ({ ...c }));
  const added = [];
  for (const entry of includes) {
    let matched = false;
    original.forEach((orig, i) => {
      const fits = Object.entries(entry).every(([k, v]) => !(k in orig) || orig[k] === v);
      if (fits) {
        matched = true;
        Object.assign(combos[i], entry);
      }
    });
    if (!matched) added.push({ ...entry });
  }
  return [...combos, ...added];
}

/** Replaces `${{ matrix.x }}` in `text` with the combination's values. */
export function substitute(text, combo, where) {
  return text.replace(/\$\{\{\s*matrix\.([\w-]+)\s*\}\}/g, (_, key) => {
    if (!(key in combo)) throw new Error(`${where}: matrix.${key} is undefined for ${JSON.stringify(combo)}`);
    return combo[key];
  });
}
