/**
 * The nightly Test health report and its one tracking issue
 * (.github/workflows/test-health.yml, run through scripts/test-health-report.mjs).
 *
 * The report is a list of sections. Each section gives its Markdown, the
 * problems it found (a stable key and a line of text) and a state to keep for
 * the next run. Coverage is the first; more checks add sections.
 *
 * THE ISSUE. One issue carries the report, found by a hidden marker in its
 * body AND by being opened by the workflow's bot: anyone can open an issue
 * with the marker, so the marker alone proves nothing. Its body is rewritten
 * with the current state each time; editing a body notifies nobody, so a
 * comment is added for each problem that is new since the last report, and
 * only then. What was reported lives in the body as hidden JSON; unreadable
 * JSON counts as nothing reported. No issue and nothing wrong: none is
 * opened. Closed and something new: reopened, with a comment. Closed and
 * nothing new: left alone. GitHub calls come in through `api`, so tests need
 * no network.
 */

import { METRICS } from "./coverage-floors.mjs";

export const MARKER = "<!-- n-dx:test-health -->";
export const BOT_LOGIN = "github-actions[bot]";
export const ISSUE_TITLE = "Test health: nightly report";
const STATE_RE = /<!-- test-health-state: (.*?) -->/s;

/** The kept state of a body: `{ reported: string[], sections: {} }`; empty when unreadable. */
export function readState(body) {
  const empty = { reported: [], sections: {} };
  const match = STATE_RE.exec(body ?? "");
  if (!match) return empty;
  try {
    const state = JSON.parse(match[1]);
    if (!state || typeof state !== "object") return empty;
    return {
      reported: Array.isArray(state.reported) ? state.reported.filter((k) => typeof k === "string") : [],
      sections: state.sections && typeof state.sections === "object" ? state.sections : {},
    };
  } catch {
    // Unreadable state is "nothing reported": every current problem is new again.
    return empty;
  }
}

/** The tracking issue among `issues`: marker in its body and opened by `botLogin`. Open ones first, then the newest. */
export function findTrackingIssue(issues, botLogin = BOT_LOGIN) {
  const ours = issues.filter(
    (i) => !i.pull_request && i.user?.login === botLogin && i.user?.type === "Bot" && (i.body ?? "").includes(MARKER),
  );
  ours.sort((a, b) => (a.state === "open") === (b.state === "open") ? b.number - a.number : a.state === "open" ? -1 : 1);
  return ours[0] ?? null;
}

const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
const scopeName = (scope) => (scope === "all" ? "" : ` (${scope})`);

/** Problems of one coverage record. */
function recordProblems(r) {
  const problems = [];
  if (r.tests === "failed") problems.push({ key: `coverage:tests:${r.suite}`, text: `${r.suite}: tests failed in the coverage run` });
  if (!r.measured) problems.push({ key: `coverage:unmeasured:${r.suite}`, text: `${r.suite}: coverage not measured (${r.reason ?? "no result"})` });
  for (const s of r.scopes ?? []) {
    for (const b of s.below) {
      problems.push({
        key: `coverage:below:${r.suite}:${s.scope}:${b.metric}`,
        text: `${r.suite}${scopeName(s.scope)}: ${b.metric} ${fmt(b.actual)} below its floor ${fmt(b.floor)}`,
      });
    }
  }
  return problems;
}

const problemList = (problems) => (problems.length ? `\n\n${problems.map((p) => `- ${p.text}`).join("\n")}` : "");

function coverageTable(records) {
  const rows = ["| Suite | Tests | Coverage | " + METRICS.join(" | ") + " |", "|---|---|---|" + METRICS.map(() => "---").join("|") + "|"];
  for (const r of records) {
    const scopes = r.scopes?.length ? r.scopes : [{ scope: "all", floors: {}, actual: null, below: [] }];
    for (const s of scopes) {
      const verdict = !r.measured ? `**not measured**: ${r.reason ?? "no result"}` : s.below.length ? "**below floor**" : "ok";
      const cells = METRICS.map((m) => {
        const floor = s.floors?.[m];
        const actual = s.actual?.[m];
        if (floor === undefined) return actual === undefined ? "–" : fmt(actual);
        const text = `${actual === undefined ? "–" : fmt(actual)} / ${fmt(floor)}`;
        return s.below.some((b) => b.metric === m) ? `**${text}**` : text;
      });
      rows.push(`| ${r.suite}${scopeName(s.scope)} | ${r.tests} | ${verdict} | ${cells.join(" | ")} |`);
    }
  }
  return rows.join("\n");
}

/**
 * The coverage section. `records` are scripts/coverage-floors.mjs's files; an
 * expected suite without one is not measured. `skipped`: coverage did not run
 * (this commit was already checked), so the last numbers are shown with their
 * commit from `previous`, the section's kept state.
 */
export function coverageSection({ records, expected, skipped = false, previous = null, sha }) {
  if (skipped) {
    if (!previous?.records) {
      return { id: "coverage", title: "Coverage floors", markdown: "Coverage did not run: this commit was already checked. No earlier numbers are recorded.", problems: [], state: previous ?? null };
    }
    const problems = previous.records.flatMap(recordProblems);
    const markdown = `Coverage did not run: this commit was already checked. Last numbers, from ${previous.sha ?? "an unknown commit"}:${problemList(problems)}\n\n${coverageTable(previous.records)}`;
    return { id: "coverage", title: "Coverage floors", markdown, problems, state: previous };
  }
  const bySuite = new Map(records.map((r) => [r.suite, r]));
  const all = expected.map(
    (suite) => bySuite.get(suite) ?? { suite, sha, measured: false, reason: "no coverage result was uploaded", tests: "not-run", scopes: [] },
  );
  for (const r of records) if (!expected.includes(r.suite)) all.push(r);
  const problems = all.flatMap(recordProblems);
  const lead = problems.length
    ? `${problems.length} problem${problems.length === 1 ? "" : "s"} at ${sha}:${problemList(problems)}`
    : `Every suite at or above its floors at ${sha}.`;
  return { id: "coverage", title: "Coverage floors", markdown: `${lead}\n\n${coverageTable(all)}`, problems, state: { sha, records: all } };
}

/** The issue body (and job summary): every section, then the hidden marker and state. */
export function renderReport({ sections, runUrl, date }) {
  const problems = sections.flatMap((s) => s.problems);
  const state = { version: 1, reported: problems.map((p) => p.key), sections: Object.fromEntries(sections.map((s) => [s.id, s.state])) };
  // `>` escaped so no value can close the HTML comment early.
  const json = JSON.stringify(state).replace(/>/g, "\\u003e");
  const parts = [
    `# Test health`,
    `${problems.length ? `**${problems.length} problem${problems.length === 1 ? "" : "s"}.**` : "**Nothing wrong.**"} Updated ${date}${runUrl ? ` by [this run](${runUrl})` : ""}.`,
    ...sections.map((s) => `## ${s.title}\n\n${s.markdown}`),
    MARKER,
    `<!-- test-health-state: ${json} -->`,
  ];
  return parts.join("\n\n") + "\n";
}

/**
 * What to do with the issue: `{ action: "none" | "create" | "update" | "reopen", number?, body?, comment? }`.
 * `issue` is findTrackingIssue's answer.
 */
export function planIssue({ issue, sections, body }) {
  const problems = sections.flatMap((s) => s.problems);
  const reported = new Set(readState(issue?.body).reported);
  const fresh = problems.filter((p) => !reported.has(p.key));
  const comment = fresh.length ? `New since the last report:\n\n${fresh.map((p) => `- ${p.text}`).join("\n")}` : null;
  if (!issue) return problems.length ? { action: "create", body } : { action: "none" };
  if (issue.state === "closed") return fresh.length ? { action: "reopen", number: issue.number, body, comment } : { action: "none" };
  return { action: "update", number: issue.number, body, comment };
}

/**
 * Lists the issues, builds the sections with the kept state, and applies the plan.
 * `buildSections(previousSections)` returns the sections; `api` has
 * listIssues(), createIssue({ title, body }), updateIssue(number, { body, state? })
 * and createComment(number, body).
 */
export async function syncIssue({ api, buildSections, runUrl, date, botLogin = BOT_LOGIN }) {
  const issue = findTrackingIssue(await api.listIssues(), botLogin);
  const sections = buildSections(readState(issue?.body).sections);
  const body = renderReport({ sections, runUrl, date });
  const plan = planIssue({ issue, sections, body });
  if (plan.action === "create") await api.createIssue({ title: ISSUE_TITLE, body });
  if (plan.action === "update") await api.updateIssue(plan.number, { body });
  if (plan.action === "reopen") await api.updateIssue(plan.number, { body, state: "open" });
  if (plan.comment && (plan.action === "update" || plan.action === "reopen")) await api.createComment(plan.number, plan.comment);
  return { ...plan, sections, body };
}
