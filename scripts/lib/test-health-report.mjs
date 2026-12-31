/**
 * The nightly Test health report and its one tracking issue
 * (.github/workflows/test-health.yml, run through scripts/test-health-report.mjs).
 *
 * The report is a list of sections. Each section gives its Markdown, the
 * problems it found (a stable key and a line of text), optional `news` (lines
 * to comment once, such as a test that flaked since the last report), an
 * optional `headline` and `incomplete` flag for the report's first line,
 * optional `unchecked` key prefixes (see below), and a state to keep for the
 * next run. Coverage is first, flaky tests
 * (scripts/lib/flaky-tests.mjs) second, the Actions cache's size third.
 *
 * THE ISSUE. One issue carries the report, found by a hidden marker in its
 * body AND by being opened by the workflow's bot: anyone can open an issue
 * with the marker, so the marker alone proves nothing. Its body is rewritten
 * with the current state each time, open or closed; editing a body notifies
 * nobody, so a comment is added for each problem new since the last report
 * and each line of news, and only then. What was reported lives in the body
 * as hidden JSON, so a problem that was fixed and comes back is new again;
 * unreadable JSON counts as nothing reported. No issue and nothing to say:
 * none is opened; creating one is a single call, and opening it is the
 * notification. Closed and something new: reopened, with a comment. Closed
 * and nothing new: its body is rewritten, it stays closed, and no comment is
 * added. GitHub calls come in through `api`, so tests need no network.
 *
 * NOTIFY, THEN SAVE. The comment is posted before the body (and a reopen's
 * state) is saved, so a failed post saves nothing and the next run plans the
 * same comment. A save that fails after its post must not cause a second one:
 * the hidden state keeps `savedAt`, and each comment carries a hidden marker
 * naming the `savedAt` of the state it was planned from and the keys of every
 * line it accounts for, those counted in "N more" included. Before posting,
 * the bot's own comments since that `savedAt` whose marker names it are read,
 * and the lines they account for are dropped. A key accounted for under an
 * older `savedAt` suppresses nothing, so a problem that was fixed and came
 * back is new. An unreadable marker accounts for nothing.
 *
 * UNCHECKED. A section lists in `unchecked` the key prefixes it could not
 * check tonight: a failed cache lookup, a suite that was not measured. An
 * earlier reported key under one of them stays reported (a "kept" key), so
 * the alert is not new again when the check next runs; only a check that ran
 * and found nothing clears it. A kept key is not one of tonight's problems:
 * the section says it was reported before and could not be checked. Prefixes
 * match whole key parts, so `coverage:below:rex` never covers `rex-x`.
 *
 * Text from outside (test names) reaches Markdown only through codeSpan, and
 * never the hidden JSON or a comment's marker: those hold only our own keys.
 */

import { METRICS } from "./coverage-floors.mjs";

export const MARKER = "<!-- n-dx:test-health -->";
export const BOT_LOGIN = "github-actions[bot]";
export const ISSUE_TITLE = "Test health: nightly report";
const STATE_RE = /<!-- test-health-state: (.*?) -->/s;
const COMMENT_RE = /<!-- test-health-comment: (.*?) -->/s;

/** JSON for a hidden HTML comment: `>` escaped so no value can close it early. */
const hiddenJson = (value) => JSON.stringify(value).replace(/>/g, "\\u003e");

/** The kept state of a body: `{ reported: string[], sections: {}, savedAt: string | null }`; empty when unreadable. */
export function readState(body) {
  const empty = { reported: [], sections: {}, savedAt: null };
  const match = STATE_RE.exec(body ?? "");
  if (!match) return empty;
  try {
    const state = JSON.parse(match[1]);
    if (!state || typeof state !== "object") return empty;
    return {
      reported: Array.isArray(state.reported) ? state.reported.filter((k) => typeof k === "string") : [],
      sections: state.sections && typeof state.sections === "object" ? state.sections : {},
      savedAt: typeof state.savedAt === "string" ? state.savedAt : null,
    };
  } catch {
    // Unreadable state is "nothing reported": every current problem is new again.
    return empty;
  }
}

const byBot = (item, botLogin) => item.user?.login === botLogin && item.user?.type === "Bot";

/** The tracking issue among `issues`: marker in its body and opened by `botLogin`. Open ones first, then the newest. */
export function findTrackingIssue(issues, botLogin = BOT_LOGIN) {
  const ours = issues.filter((i) => !i.pull_request && byBot(i, botLogin) && (i.body ?? "").includes(MARKER));
  ours.sort((a, b) => (a.state === "open") === (b.state === "open") ? b.number - a.number : a.state === "open" ? -1 : 1);
  return ours[0] ?? null;
}

/**
 * Untrusted text as one inline code span it cannot leave: one line, at most
 * `max` characters, no backtick to close the span, no `|` to end a table
 * cell, no `<` or `>` to open or close an HTML comment. Inside a code span
 * GitHub makes no mention, link or reference.
 */
export function codeSpan(text, max = 120) {
  const clean = String(text ?? "")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
    .replace(/`/g, "'")
    .replace(/\|/g, "¦")
    .replace(/</g, "‹")
    .replace(/>/g, "›")
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(clean);
  const capped = chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : clean;
  return `\`${capped || "(no name)"}\``;
}

const plural = (n, one) => `${n} ${n === 1 ? one : `${one}s`}`;
const fmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
const scopeName = (scope) => (scope === "all" ? "" : ` (${scope})`);

/** Whether `key` is `prefix` or lies under it, comparing whole `:` parts. */
export function underPrefix(key, prefix) {
  const k = key.split(":");
  const p = prefix.split(":");
  return p.length <= k.length && p.every((part, i) => part === k[i]);
}

/** Key prefixes a coverage record leaves unchecked: its floors when not measured, its tests when they did not run. */
function recordUnchecked(r) {
  const unchecked = [];
  if (!r.measured) unchecked.push(`coverage:below:${r.suite}`);
  if (r.tests !== "passed" && r.tests !== "failed") unchecked.push(`coverage:tests:${r.suite}`);
  return unchecked;
}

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
 * because an earlier run of this commit on main succeeded, so the last numbers
 * are shown with their commit from `previous`, the section's kept state. With
 * no numbers kept the section is incomplete and its headline says coverage
 * was not measured, so the report never reads "Nothing wrong"; it has no
 * problem, so alone it opens no issue and sends no comment.
 */
export function coverageSection({ records, expected, skipped = false, previous = null, sha }) {
  if (skipped) {
    if (!previous?.records) {
      return {
        id: "coverage",
        title: "Coverage floors",
        markdown: `Coverage did not run: an earlier run of ${sha} on main succeeded. No numbers from it are recorded here.`,
        headline: "**Coverage not measured.**",
        incomplete: true,
        problems: [],
        unchecked: ["coverage"],
        state: previous ?? null,
      };
    }
    const problems = previous.records.flatMap(recordProblems);
    const markdown = `Coverage did not run: an earlier run of ${sha} on main succeeded. Last numbers, from ${previous.sha ?? "an unknown commit"}:${problemList(problems)}\n\n${coverageTable(previous.records)}`;
    return { id: "coverage", title: "Coverage floors", markdown, problems, unchecked: previous.records.flatMap(recordUnchecked), state: previous };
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
  return { id: "coverage", title: "Coverage floors", markdown: `${lead}\n\n${coverageTable(all)}`, problems, unchecked: all.flatMap(recordUnchecked), state: { sha, records: all } };
}

/** GitHub's per-repository Actions cache limit, which it states as 10 GB; read here as 10 GiB. */
export const CACHE_LIMIT_BYTES = 10 * 1024 ** 3;

/**
 * The Actions cache section, from GitHub's `/actions/cache/usage` answer
 * (`usage`) or the `error` that lookup threw. Over the limit is a problem, so
 * the first report over it comments and later ones do not. A failed lookup
 * marks the section incomplete, so the report never reads "Nothing wrong",
 * and leaves `cache:over-limit` unchecked: only a size read at or under the
 * limit clears an earlier alert.
 */
export function cacheSection({ usage = null, error = null }) {
  const base = { id: "cache", title: "Actions cache", state: null };
  const bytes = usage?.active_caches_size_in_bytes;
  if (error || typeof bytes !== "number") {
    return { ...base, markdown: `Cache size not read: ${codeSpan(error?.message ?? error ?? "no size in GitHub's answer")}`, problems: [], unchecked: ["cache:over-limit"], incomplete: true };
  }
  const size = `${(bytes / 1024 ** 3).toFixed(2)} GB`;
  const count = usage.active_caches_count;
  const caches = `${count} cache${count === 1 ? "" : "s"}`;
  if (bytes <= CACHE_LIMIT_BYTES) return { ...base, markdown: `${size} in ${caches}, of GitHub's 10 GB limit.`, problems: [] };
  return {
    ...base,
    markdown: `**${size} in ${caches}, over GitHub's 10 GB limit**: it evicts the least recently used.`,
    problems: [{ key: "cache:over-limit", text: `Actions caches: ${size}, over GitHub's 10 GB limit` }],
  };
}

/** Per section, the keys of `reported` it keeps: under one of its `unchecked` prefixes and not among tonight's problems. */
export function keptKeys(sections, reported) {
  const tonight = new Set(sections.flatMap((s) => s.problems.map((p) => p.key)));
  const taken = new Set();
  return sections.map((s) => {
    const kept = reported.filter((k) => !tonight.has(k) && !taken.has(k) && (s.unchecked ?? []).some((prefix) => underPrefix(k, prefix)));
    for (const k of kept) taken.add(k);
    return kept;
  });
}

/**
 * The issue body (and job summary): every section, then the hidden marker and
 * state, saved at `savedAt`. `reported`: the keys the last report saved, so a
 * section that could not check one keeps it.
 */
export function renderReport({ sections, runUrl, date, savedAt = null, reported = [] }) {
  const problems = sections.flatMap((s) => s.problems);
  const kept = keptKeys(sections, reported);
  const state = {
    version: 1,
    savedAt,
    reported: [...problems.map((p) => p.key), ...kept.flat()],
    sections: Object.fromEntries(sections.map((s) => [s.id, s.state])),
  };
  const json = hiddenJson(state);
  const unchecked = kept.flat().length;
  const lead = [
    problems.length ? `**${plural(problems.length, "problem")}.**` : null,
    unchecked ? `**${plural(unchecked, "earlier alert")} not checked.**` : null,
    ...sections.map((s) => s.headline),
  ].filter(Boolean);
  // Never "nothing wrong" when a section could not look.
  if (!lead.length && !sections.some((s) => s.incomplete)) lead.push("**Nothing wrong.**");
  const keptNote = (keys) => (keys.length ? `\n\nReported before and not checked this time: ${keys.map((k) => codeSpan(k)).join(", ")}.` : "");
  const parts = [
    `# Test health`,
    [...lead, `Updated ${date}${runUrl ? ` by [this run](${runUrl})` : ""}.`].join(" "),
    ...sections.map((s, i) => `## ${s.title}\n\n${s.markdown}${keptNote(kept[i])}`),
    MARKER,
    `<!-- test-health-state: ${json} -->`,
  ];
  return parts.join("\n\n") + "\n";
}

/** The keys a comment's marker accounts for under `savedAt`: none when unreadable or planned from another state. */
export function markerKeys(commentBody, savedAt) {
  const match = COMMENT_RE.exec(commentBody ?? "");
  if (!match) return [];
  try {
    const marker = JSON.parse(match[1]);
    if (!marker || typeof marker !== "object" || !Object.hasOwn(marker, "savedAt") || marker.savedAt !== savedAt) return [];
    return Array.isArray(marker.keys) ? marker.keys.filter((k) => typeof k === "string") : [];
  } catch {
    // An unreadable marker accounts for nothing: the line is sent again.
    return [];
  }
}

/** Every key the bot's own `comments` account for under `savedAt`. */
export function accountedKeys(comments, savedAt, botLogin = BOT_LOGIN) {
  return new Set(comments.filter((c) => byBot(c, botLogin)).flatMap((c) => markerKeys(c.body, savedAt)));
}

/**
 * What to do with the issue: `{ action: "none" | "create" | "update" | "reopen", number?, body?, comment? }`.
 * `issue` is findTrackingIssue's answer; "update" leaves a closed issue closed.
 * `accounted`: keys an earlier post planned from the same saved state already
 * sent. They leave the comment but not the action, so a reopen whose comment
 * was already posted still reopens. A key the body keeps unchecked is not
 * among tonight's problems, so it is never new.
 */
export function planIssue({ issue, sections, body, accounted = new Set() }) {
  const problems = sections.flatMap((s) => s.problems);
  const { reported, savedAt } = readState(issue?.body);
  const reportedKeys = new Set(reported);
  const fresh = problems.filter((p) => !reportedKeys.has(p.key));
  const pending = fresh.length + sections.reduce((n, s) => n + (s.news?.length ?? 0), 0);
  const unsent = (entry) => !accounted.has(entry.key);

  const lines = fresh.filter(unsent).map((p) => p.text);
  const keys = new Set(fresh.filter(unsent).map((p) => p.key));
  for (const s of sections) {
    const news = (s.news ?? []).filter(unsent);
    const max = s.maxNews ?? Infinity;
    lines.push(...news.slice(0, max).map((n) => n.text));
    if (news.length > max) lines.push(s.moreNews?.(news.length - max) ?? `${plural(news.length - max, "more line")} in the report`);
    // Those counted in "N more" are accounted for too.
    for (const n of news) keys.add(n.key);
  }
  const marker = `<!-- test-health-comment: ${hiddenJson({ savedAt, keys: [...keys] })} -->`;
  const comment = lines.length ? `New since the last report:\n\n${lines.map((l) => `- ${l}`).join("\n")}\n\n${marker}` : null;

  if (!issue) return problems.length || pending ? { action: "create", body } : { action: "none" };
  if (issue.state === "closed" && pending) return { action: "reopen", number: issue.number, body, comment };
  // A closed issue with nothing new is rewritten too, without a comment, so a
  // fixed problem leaves the hidden state and is new again if it comes back.
  return { action: "update", number: issue.number, body, comment };
}

/** The tracking issue could not be brought up to date; `body` is the report, when it got that far. */
export class IssueNotUpdatedError extends Error {
  constructor(body, cause) {
    super(`The tracking issue was not updated: ${cause?.message ?? cause}`, { cause });
    this.body = body;
  }
}

/**
 * Lists the issues, builds the sections with the kept state, and applies the
 * plan: for an update or a reopen, the comment first, then the body.
 * `buildSections(previousSections)` returns the sections; `now` is the ISO
 * time saved as `savedAt`; `api` has listIssues(), listComments(number, since)
 * (`since` an ISO time, or null for all), createIssue({ title, body }),
 * updateIssue(number, { body, state? }) and createComment(number, body).
 */
export async function syncIssue({ api, buildSections, runUrl, date, now = new Date().toISOString(), botLogin = BOT_LOGIN }) {
  const issue = findTrackingIssue(await api.listIssues(), botLogin);
  const kept = readState(issue?.body);
  const sections = buildSections(kept.sections);
  const body = renderReport({ sections, runUrl, date, savedAt: now, reported: kept.reported });
  try {
    let plan = planIssue({ issue, sections, body });
    if (plan.action === "create") await api.createIssue({ title: ISSUE_TITLE, body });
    if (plan.action === "update" || plan.action === "reopen") {
      if (plan.comment) {
        // A post whose save then failed: its marker names this saved state.
        const comments = await api.listComments(plan.number, kept.savedAt);
        plan = planIssue({ issue, sections, body, accounted: accountedKeys(comments, kept.savedAt, botLogin) });
        if (plan.comment) await api.createComment(plan.number, plan.comment);
      }
      await api.updateIssue(plan.number, plan.action === "reopen" ? { body, state: "open" } : { body });
    }
    return { ...plan, sections, body };
  } catch (err) {
    throw new IssueNotUpdatedError(body, err);
  }
}

/**
 * Writes the report with `write` and, with `issue`, first brings the tracking
 * issue up to date. When the issue cannot be updated the report is still
 * written, with a line saying so, and the error is thrown after.
 */
export async function publishReport({ api, issue, buildSections, runUrl, date, now, write, botLogin = BOT_LOGIN }) {
  if (!issue) {
    const body = renderReport({ sections: buildSections({}), runUrl, date });
    write(body);
    return { action: "none", body, issue: false };
  }
  try {
    const result = await syncIssue({ api, buildSections, runUrl, date, now, botLogin });
    write(result.body);
    return { ...result, issue: true };
  } catch (err) {
    const body = err instanceof IssueNotUpdatedError ? err.body : renderReport({ sections: buildSections({}), runUrl, date });
    write(`${body}\n**The tracking issue was not updated:** ${codeSpan(err.cause?.message ?? err.message ?? err, 300)}\n`);
    throw err;
  }
}
