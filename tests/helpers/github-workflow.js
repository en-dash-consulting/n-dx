/**
 * Reads GitHub Actions workflow files as text, for the root tests that hold
 * `.github/workflows/*.yml` to a contract. There is no YAML dependency at the
 * root, so this parses only the shapes the workflows use: top-level `jobs:`,
 * a job's `steps:` and its `strategy.matrix` (list axes plus `include`).
 */

export const indentOf = (line) => line.length - line.trimStart().length;
export const meaningful = (line) => line.trim() !== "" && !line.trimStart().startsWith("#");
const unquote = (value) => value.trim().replace(/^(['"])(.*)\1$/, "$2");

/**
 * `{ name: lines }` for each job under the top-level `jobs:`. A header may be
 * quoted and may carry a trailing comment. Any other line indented less than
 * a job's body throws, so a job this parser cannot read is never folded into
 * the job above it in silence.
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
    } else if (indentOf(line) < 4 || !current) {
      throw new Error(`unrecognised line under jobs: ${JSON.stringify(line)}`);
    } else {
      jobs[current].push(line);
    }
  }
  return jobs;
}

/** A job-level scalar (`name`, `runs-on`, …), or null when the job does not set it. */
export function jobScalar(jobLines, key) {
  for (const line of jobLines) {
    const kv = /^ {4}([\w-]+):\s*(.*)$/.exec(line);
    if (kv && kv[1] === key) return unquote(kv[2].replace(/\s+#.*$/, ""));
  }
  return null;
}

/** The lines nested under `key:` at `indent` inside `lines`. */
export function block(lines, key, indent) {
  const head = new RegExp(`^ {${indent}}${key}:\\s*(#.*)?$`);
  const at = lines.findIndex((l) => head.test(l));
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
 * the step under its own keys. `indent` is the indent of the `steps:` key: 4
 * in a workflow's job, 2 under a composite action's `runs:`. Steps not
 * indented the way this parser reads them throw rather than go unseen.
 */
export function parseSteps(jobLines, indent = 4) {
  const headRe = new RegExp(`^ {${indent}}steps:\\s*(#.*)?$`);
  const at = jobLines.findIndex((l) => headRe.test(l));
  const next = jobLines.slice(at + 1).find(meaningful);
  if (at >= 0 && next !== undefined && indentOf(next) <= indent && /^\s*- /.test(next)) {
    throw new Error(`steps must be indented under \`steps:\`: ${JSON.stringify(next)}`);
  }
  const stepsBlock = block(jobLines, "steps", indent) ?? [];
  const itemRe = new RegExp(`^ {${indent + 2}}- (.*)$`);
  const keyIndent = indent + 4;
  const steps = [];
  let current = null;
  let scalarKey = null;
  for (const line of stepsBlock) {
    const item = itemRe.exec(line);
    if (meaningful(line) && !item && indentOf(line) <= indent + 2) {
      throw new Error(`unrecognised line under steps: ${JSON.stringify(line)}`);
    }
    if (item) {
      current = { index: steps.length, run: "" };
      steps.push(current);
      scalarKey = null;
      readStepKey(current, item[1]);
      continue;
    }
    if (!current || !meaningful(line)) continue;
    if (indentOf(line) === keyIndent) {
      scalarKey = readStepKey(current, line.trim());
    } else if (scalarKey && indentOf(line) > keyIndent) {
      current[scalarKey] += `${line.trim()}\n`;
    } else if (indentOf(line) === keyIndent + 2) {
      readStepKey(current, line.trim());
    }
  }
  return steps;
}

/** Records one `key: value` of a step; returns the key when its value is a block scalar. */
function readStepKey(step, text) {
  const kv = /^([\w-]+):\s*(.*)$/.exec(text);
  if (!kv) return null;
  const [, key, value] = kv;
  if (/^[|>][-+]?$/.test(value)) {
    step[key] = "";
    return key;
  }
  step[key] = unquote(value.replace(/\s+#.*$/, ""));
  return null;
}

/** A flow list `[a, b]` or a scalar. */
function parseValue(raw) {
  const text = raw.replace(/\s+#.*$/, "").trim();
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
      const kv = /^([\w-]+):\s*(.*)$/.exec(line.trim());
      inInclude = kv[1] === "include";
      if (!inInclude) axes[kv[1]] = parseValue(kv[2]);
      continue;
    }
    if (!inInclude) continue;
    const entry = /^- (.*)$/.exec(line.trim());
    if (entry) includes.push({});
    const kv = /^([\w-]+):\s*(.*)$/.exec(entry ? entry[1] : line.trim());
    if (kv) includes[includes.length - 1][kv[1]] = parseValue(kv[2]);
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
