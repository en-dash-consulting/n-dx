import { join, relative, resolve } from "node:path";
import { mkdirSync, writeFileSync, rmSync, existsSync, readdirSync, statSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { dim, cyan, green } from "./cli-brand.js";
import { resolveLayout } from "./layout.js";
import { hasV2Tree } from "./migrate-chain.js";
import { execFileSyncCli } from "./win-spawn.js";
import { writeOwnConfigWhenFree } from "./config.js";

/**
 * Injected by cli.js: core spawns rex and imports none of it.
 *
 * @typedef {object} SampleAppDeps
 * @property {string} rexScript  Path to the rex CLI script (`tools.rex`).
 */

/** Marks the sample's change on a v2 tree (`rex add --source`) and its items on a v1 one (a tag). */
const SAMPLE_TAG = "sample-app";

// Helper to write a file, creating its parent directories if needed
function writeFileEnsureDir(filePath, content) {
  mkdirSync(resolve(filePath, ".."), { recursive: true });
  writeFileSync(filePath, content, "utf8");
}

const HTML_CONTENT = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>n-dx Sample App</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <div class="app-container">
    <header>
      <h1>n-dx Sample App</h1>
      <p>This is a playground to test n-dx autonomous capabilities.</p>
    </header>
    <main>
      <section class="counter-section">
        <h2>Counter</h2>
        <div class="counter-display">0</div>
        <button id="increment-btn">Increment</button>
      </section>
    </main>
  </div>
  <script src="app.js"></script>
</body>
</html>`;

const CSS_CONTENT = `:root {
  --primary-color: #6366f1;
  --bg-color: #f8fafc;
  --text-color: #0f172a;
  --card-bg: #ffffff;
}

body {
  margin: 0;
  font-family: system-ui, -apple-system, sans-serif;
  background-color: var(--bg-color);
  color: var(--text-color);
  display: flex;
  justify-content: center;
  padding: 2rem;
}

.app-container {
  max-width: 600px;
  width: 100%;
  background: var(--card-bg);
  padding: 2rem;
  border-radius: 12px;
  box-shadow: 0 4px 6px -1px rgb(0 0 0 / 0.1);
}

header {
  text-align: center;
  margin-bottom: 2rem;
}

h1 {
  color: var(--primary-color);
  margin-top: 0;
}

.counter-section {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
}

.counter-display {
  font-size: 3rem;
  font-weight: bold;
}

button {
  background-color: var(--primary-color);
  color: white;
  border: none;
  padding: 0.75rem 1.5rem;
  border-radius: 6px;
  font-size: 1rem;
  cursor: pointer;
  transition: opacity 0.2s;
}

button:hover {
  opacity: 0.9;
}`;

const JS_CONTENT = `document.addEventListener('DOMContentLoaded', () => {
  const btn = document.getElementById('increment-btn');
  const display = document.querySelector('.counter-display');
  
  let count = 0;
  
  btn.addEventListener('click', () => {
    // BUG: Concatenating instead of adding! (n-dx should fix this)
    count = count + "1";
    display.textContent = count;
  });
});`;

/**
 * A smoke test of app.js the full test gate can run: it loads the script
 * against a stand-in DOM and clicks the increment button. It passes before
 * and after the counter fix, and on the dark-mode task's usual shapes (a
 * toggle wired in app.js, `matchMedia`, `localStorage`), so it never blocks
 * the sample's own tasks; it fails when app.js cannot load or no longer wires
 * the button to update the page.
 *
 * The stand-in is permissive on purpose: any element lookup returns a working
 * element, so a correct change is never refused for using a DOM call the
 * stand-in did not foresee.
 */
const TEST_CONTENT = `import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

/** A stand-in element: records listeners, keeps classes, accepts any write. */
function element(initialText = "") {
  const classes = new Set();
  const listeners = {};
  const el = {
    textContent: initialText, innerText: initialText, innerHTML: "", value: "", checked: false,
    style: {}, dataset: {}, children: [], listeners,
    addEventListener(type, fn) { (listeners[type] ??= []).push(fn); },
    removeEventListener() {},
    setAttribute(name, value) { el[name] = String(value); },
    getAttribute(name) { return el[name] ?? null; },
    removeAttribute(name) { delete el[name]; },
    appendChild(child) { el.children.push(child); return child; },
    append(...nodes) { el.children.push(...nodes); },
    prepend(...nodes) { el.children.unshift(...nodes); },
    remove() {},
    focus() {},
    click() { for (const fn of listeners.click ?? []) fn({ target: el, preventDefault() {} }); el.onclick?.({ target: el, preventDefault() {} }); },
    querySelector: () => element(),
    querySelectorAll: () => [],
    closest: () => null,
    classList: {
      add: (...names) => names.forEach((n) => classes.add(n)),
      remove: (...names) => names.forEach((n) => classes.delete(n)),
      toggle: (name, force) => { const on = force ?? !classes.has(name); if (on) classes.add(name); else classes.delete(name); return on; },
      contains: (name) => classes.has(name),
    },
  };
  return el;
}

function loadApp() {
  const elements = new Map();
  const lookup = (key, initialText) => {
    if (!elements.has(key)) elements.set(key, element(initialText));
    return elements.get(key);
  };
  const ready = [];
  const store = new Map();
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  const mediaQuery = { matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} };
  const onReady = (type, fn) => { if (type === "DOMContentLoaded" || type === "load") ready.push(fn); };
  const document = {
    readyState: "loading",
    documentElement: lookup("html"),
    body: lookup("body"),
    addEventListener: onReady,
    getElementById: (id) => lookup("#" + id, id === "counter" ? "0" : ""),
    querySelector: (selector) => lookup(selector, selector === ".counter-display" ? "0" : ""),
    querySelectorAll: () => [],
    createElement: () => element(),
  };
  const window = { document, localStorage, matchMedia: () => mediaQuery, addEventListener: onReady };
  window.window = window;
  const source = readFileSync(new URL("./app.js", import.meta.url), "utf8");
  runInNewContext(source, { window, document, localStorage, matchMedia: window.matchMedia, console, setTimeout, clearTimeout });
  for (const fn of ready) fn({});
  return elements;
}

test("app.js wires the increment button to update the page", () => {
  const elements = loadApp();
  const button = elements.get("#increment-btn") ?? elements.get("button");
  assert.ok(button, "app.js looks up the increment button");
  const before = new Map([...elements].map(([key, el]) => [key, String(el.textContent)]));
  button.click();
  const changed = [...elements].some(([key, el]) => String(el.textContent) !== before.get(key));
  assert.ok(changed, "a click on the increment button updates the counter display");
});
`;

/** The gate command install-sample sets when the project has none: the sample's own test. */
export const SAMPLE_TEST_COMMAND = "node --test sample-app/app.test.mjs";

/**
 * Files whose presence means hench's test-command auto-detection may find the
 * project's own suite (tools/test-command-resolver.ts in hench). A project
 * with any of them keeps whatever its gate already runs. `package.json` is
 * not one: it counts only with a test script (see projectHasTestCommand).
 */
const TEST_MARKERS = ["Makefile", "makefile", "GNUmakefile", "Package.swift", "Cargo.toml", "go.mod", "composer.json", "phpunit.xml", "phpunit.xml.dist", "pyproject.toml", "requirements.txt"];

/** Parsed JSON at `path`, or null when it is missing or unreadable. */
function readJsonOrNull(path) {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

/** True when a config's hench section names a gate command. */
function hasGateCommand(hench) {
  return Boolean(hench && (hench.fullTestCommand || hench.testGate?.command));
}

/**
 * True when the full test gate already has something to run in `targetDir`:
 * a command in any config layer, or a file auto-detection reads.
 */
function projectHasTestCommand(targetDir, layout) {
  if (hasGateCommand(readJsonOrNull(join(layout.henchDir, "config.json")))) return true;
  if (hasGateCommand(readJsonOrNull(layout.configFile)?.hench)) return true;
  if (hasGateCommand(readJsonOrNull(layout.localConfigFile)?.hench)) return true;
  // hench auto-detects a package.json only for a `test` or `test:all` script.
  const scripts = readJsonOrNull(join(targetDir, "package.json"))?.scripts;
  if (scripts?.test || scripts?.["test:all"]) return true;
  if (TEST_MARKERS.some((name) => existsSync(join(targetDir, name)))) return true;
  try {
    return readdirSync(targetDir).some((name) => name.endsWith(".xcodeproj") || name.endsWith(".xcworkspace"));
  } catch {
    return false;
  }
}

/**
 * Give the full test gate the sample's test when the project has no test
 * command, so an unattended run on the sample (`ndx work --auto`, the
 * dashboard's Start) does not fail the gate after the agent's change.
 *
 * It goes in the machine-local config file, not `.hench/config.json`: a
 * command the repository ships is withheld until the user trusts the
 * checkout, while the local file is the user's own and is kept.
 *
 * @returns {Promise<string | null>} The file written, or null when the project already had a command.
 */
async function setSampleTestCommand(targetDir) {
  const layout = resolveLayout(targetDir);
  if (projectHasTestCommand(targetDir, layout)) return null;
  const file = layout.localConfigFile;
  await writeOwnConfigWhenFree(targetDir, [file], () => {
    const data = readJsonOrNull(file) ?? {};
    data.hench = { ...(data.hench ?? {}), fullTestCommand: SAMPLE_TEST_COMMAND };
    writeFileEnsureDir(file, JSON.stringify(data, null, 2) + "\n");
  });
  return file;
}

/**
 * Undo {@link setSampleTestCommand}: remove `hench.fullTestCommand` from the
 * local config while it is still the sample's, and nothing else.
 *
 * @returns {Promise<boolean>} Whether it was removed.
 */
async function removeSampleTestCommand(targetDir) {
  const file = resolveLayout(targetDir).localConfigFile;
  if (readJsonOrNull(file)?.hench?.fullTestCommand !== SAMPLE_TEST_COMMAND) return false;
  await writeOwnConfigWhenFree(targetDir, [file], () => {
    const data = readJsonOrNull(file);
    if (data?.hench?.fullTestCommand !== SAMPLE_TEST_COMMAND) return;
    delete data.hench.fullTestCommand;
    if (Object.keys(data.hench).length === 0) delete data.hench;
    // Nothing left is the file install-sample created; leave no empty file behind.
    if (Object.keys(data).length === 0) rmSync(file, { force: true });
    else writeFileSync(file, JSON.stringify(data, null, 2) + "\n", "utf8");
  });
  return true;
}

function generatePrdMarkdown(item) {
  const frontmatter = [
    "---",
    `id: "${item.id}"`,
    `level: ${item.level}`,
    `title: "${item.title}"`,
    `status: ${item.status}`,
    `description: >-\n  ${item.description.replace(/\n/g, "\n  ")}`,
  ];
  
  if (item.tags && item.tags.length > 0) {
    frontmatter.push(`tags: [${item.tags.join(", ")}]`);
  }
  
  if (item.acceptanceCriteria && item.acceptanceCriteria.length > 0) {
    frontmatter.push("acceptanceCriteria:");
    for (const ac of item.acceptanceCriteria) {
      frontmatter.push(`  - "${ac}"`);
    }
  }
  
  frontmatter.push("---");
  frontmatter.push("");
  frontmatter.push(`# ${item.title}`);
  frontmatter.push("");
  frontmatter.push(`⚪ [${item.status}]`);
  frontmatter.push("");
  frontmatter.push(`## Summary`);
  frontmatter.push("");
  frontmatter.push(item.description);
  
  return frontmatter.join("\n") + "\n";
}

/** Run rex with `--format=json` and parse what it prints. */
function rexJson(deps, args) {
  const out = execFileSyncCli(process.execPath, [deps.rexScript, ...args, "--format=json"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  return JSON.parse(out);
}

/** v2: a change with two tasks, added through `rex add` so rex owns the layout. */
function installV2Items(targetDir, deps) {
  if (!deps?.rexScript) throw new Error("install-sample on a v2 project needs the rex CLI path (SampleAppDeps.rexScript)");
  const change = rexJson(deps, [
    "add", "change",
    "--title=Sample App Improvements",
    "--description=Enhance the sample application with new features and bug fixes to demonstrate n-dx capabilities.",
    `--source=${SAMPLE_TAG}`,
    targetDir,
  ]);
  const tasks = [
    {
      title: "Fix Counter Bug",
      description: "The counter in app.js concatenates string '1' instead of doing numerical addition. Fix the bug.",
      criteria: ["Clicking increment adds 1 numerically to the counter"],
    },
    {
      title: "Add Dark Mode",
      description: "Implement a dark mode theme toggle. Add a button to the header that toggles a 'dark' class on the body, swapping the CSS variables to dark variants.",
      criteria: ["Dark mode button exists in header", "Clicking button toggles dark mode styles"],
    },
  ];
  for (const task of tasks) {
    rexJson(deps, [
      "add", "task",
      `--parent=${change.id}`,
      `--title=${task.title}`,
      `--description=${task.description}`,
      ...task.criteria.map((c) => `--criterion=${c}`),
      targetDir,
    ]);
  }
}

/** Flags `ndx` reads from every command's arguments (cli.js main). */
const GLOBAL_FLAGS = new Set(["--quiet", "-q", "--verbose", "--debug"]);

/**
 * The project directory from the command's arguments: its one positional, or
 * the working directory. A flag is never a directory: `--help` used to be
 * resolved as one and the sample installed into ./--help. The global flags
 * are allowed and skipped; any other flag is refused.
 */
function sampleTargetDir(command, rest) {
  const unknown = rest.filter((arg) => arg.startsWith("-") && !GLOBAL_FLAGS.has(arg));
  if (unknown.length) {
    throw Object.assign(new Error(`Unknown option for ndx ${command}: ${unknown.join(" ")}`), {
      suggestion: `Usage: ndx ${command} [dir]. Run 'ndx help ${command}' for details.`,
    });
  }
  const dir = rest.find((arg) => !arg.startsWith("-"));
  return dir ? resolve(process.cwd(), dir) : process.cwd();
}

/**
 * @param {string[]} rest
 * @param {SampleAppDeps} [deps]  Needed on a v2 project.
 */
export async function handleInstallSample(rest, deps) {
  const targetDir = sampleTargetDir("install-sample", rest);
  const sampleDir = join(targetDir, "sample-app");

  console.log(`\n${cyan("n-dx")} installing sample app into ${dim(sampleDir)}...`);

  // 1. Create source files
  writeFileEnsureDir(join(sampleDir, "index.html"), HTML_CONTENT);
  writeFileEnsureDir(join(sampleDir, "style.css"), CSS_CONTENT);
  writeFileEnsureDir(join(sampleDir, "app.js"), JS_CONTENT);
  writeFileEnsureDir(join(sampleDir, "app.test.mjs"), TEST_CONTENT);

  // 2. Create the sample PRD items in the project's layout
  if (hasV2Tree(targetDir)) installV2Items(targetDir, deps);
  else installV1Items(join(resolveLayout(targetDir).rexDir, "prd_tree"));

  // 3. Give the test gate something to run, unless the project already has a suite
  const testConfigFile = await setSampleTestCommand(targetDir);
  if (testConfigFile) {
    console.log(`${green("✔")} Test gate set to ${dim(SAMPLE_TEST_COMMAND)} in ${dim(relative(targetDir, testConfigFile))} (destroy-sample removes it)`);
  }

  console.log(`${green("✔")} Sample app installed successfully!`);
  console.log(`\n${cyan("Next Steps:")}`);
  console.log(`  ndx status`);
  console.log(`  ndx work --auto\n`);
}

/** v1: a hand-written epic, feature and two tasks in the folder tree. */
function installV1Items(prdTreeDir) {
  const epicId = randomUUID();
  const featureId = randomUUID();
  const task1Id = randomUUID();
  const task2Id = randomUUID();

  // Epic
  const epicPath = join(prdTreeDir, "sample-app-improvements");
  writeFileEnsureDir(join(epicPath, "index.md"), generatePrdMarkdown({
    id: epicId,
    level: "epic",
    title: "Sample App Improvements",
    status: "in_progress",
    description: "Enhance the sample application with new features and bug fixes to demonstrate n-dx capabilities.",
    tags: ["sample-app"]
  }));

  // Feature
  const featurePath = join(epicPath, "interactive-elements");
  writeFileEnsureDir(join(featurePath, "index.md"), generatePrdMarkdown({
    id: featureId,
    level: "feature",
    title: "Interactive Elements",
    status: "in_progress",
    description: "Improve interactivity and fix core functionality in the sample app.",
    tags: ["sample-app"],
    acceptanceCriteria: ["All interactive elements work as expected", "Styling is consistent across themes"]
  }));

  // Task 1
  const task1Path = join(featurePath, "fix-counter-bug");
  writeFileEnsureDir(join(task1Path, "index.md"), generatePrdMarkdown({
    id: task1Id,
    level: "task",
    title: "Fix Counter Bug",
    status: "pending",
    description: "The counter in app.js concatenates string '1' instead of doing numerical addition. Fix the bug.",
    tags: ["sample-app"],
    acceptanceCriteria: ["Clicking increment adds 1 numerically to the counter"]
  }));

  // Task 2
  const task2Path = join(featurePath, "add-dark-mode");
  writeFileEnsureDir(join(task2Path, "index.md"), generatePrdMarkdown({
    id: task2Id,
    level: "task",
    title: "Add Dark Mode",
    status: "pending",
    description: "Implement a dark mode theme toggle. Add a button to the header that toggles a 'dark' class on the body, swapping the CSS variables to dark variants.",
    tags: ["sample-app"],
    acceptanceCriteria: ["Dark mode button exists in header", "Clicking button toggles dark mode styles"]
  }));
}

/**
 * @param {string[]} rest
 * @param {SampleAppDeps} [deps]  Needed on a v2 project.
 */
export async function handleDestroySample(rest, deps) {
  const targetDir = sampleTargetDir("destroy-sample", rest);
  const sampleDir = join(targetDir, "sample-app");
  const rexDir = resolveLayout(targetDir).rexDir;

  console.log(`\n${cyan("n-dx")} destroying sample app...`);

  // PRD first: a v2 removal that cannot take the PRD lock throws here, before
  // anything is deleted.
  if (hasV2Tree(targetDir)) removeV2Items(join(rexDir, "changes"), targetDir, deps);
  else removeV1Items(join(rexDir, "prd_tree"));

  if (existsSync(sampleDir)) {
    rmSync(sampleDir, { recursive: true, force: true });
    console.log(`${green("✔")} Removed sample-app directory`);
  }
  if (await removeSampleTestCommand(targetDir)) {
    console.log(`${green("✔")} Removed the sample's test gate command`);
  }
  console.log(`${green("✔")} Sample app destroyed successfully!`);
}

/**
 * v2: finds the changes `install-sample` added (`source: sample-app` in the
 * folder's `index.md`; reading rex's on-disk contract, as `migrate-chain.js`
 * does) and removes each with `rex remove`, which holds the PRD lock and logs.
 * A change's tasks go with it. Core never deletes the folders itself.
 */
function removeV2Items(changesDir, targetDir, deps) {
  if (!deps?.rexScript) throw new Error("destroy-sample on a v2 project needs the rex CLI path (SampleAppDeps.rexScript)");
  const marker = new RegExp(`^source:\\s*["']?${SAMPLE_TAG}["']?\\s*$`, "m");
  // A top-level change sits under changes/, or under changes/inbox/ while unplaced.
  for (const parent of [changesDir, join(changesDir, "inbox")]) {
    if (!existsSync(parent)) continue;
    for (const entry of readdirSync(parent)) {
      const dir = join(parent, entry);
      if (!statSync(dir).isDirectory()) continue;
      const index = join(dir, "index.md");
      if (!existsSync(index)) continue;
      const text = readFileSync(index, "utf8");
      const id = /^id:\s*["']?([^"'\s]+)["']?\s*$/m.exec(text)?.[1];
      if (!id || !marker.test(text)) continue;
      execFileSyncCli(process.execPath, [deps.rexScript, "remove", id, "--yes", targetDir], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "inherit"],
      });
      console.log(`${green("✔")} Removed PRD change: ${entry}`);
    }
  }
}

/** v1: remove every item file tagged `sample-app`. */
function removeV1Items(prdTreeDir) {
  function walkAndRemove(dir) {
    if (!existsSync(dir)) return;
    const entries = readdirSync(dir);
    for (const entry of entries) {
      const fullPath = join(dir, entry);
      if (statSync(fullPath).isDirectory()) {
        walkAndRemove(fullPath);
        
        // Remove empty directories
        if (existsSync(fullPath) && readdirSync(fullPath).length === 0) {
          rmSync(fullPath, { recursive: true, force: true });
        }
      } else if (entry.endsWith(".md")) {
        const content = readFileSync(fullPath, "utf8");
        if (content.includes("sample-app") && content.includes("tags:")) {
          rmSync(fullPath);
          console.log(`${green("✔")} Removed PRD item: ${entry}`);
        }
      }
    }
  }

  walkAndRemove(prdTreeDir);
}
