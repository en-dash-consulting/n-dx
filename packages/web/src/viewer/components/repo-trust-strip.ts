/**
 * Repository trust strip — "this checkout widens what n-dx may execute, and
 * you have not said that is fine".
 *
 * Shown at the top of every page while `GET /api/trust` reports the
 * repository as `untrusted` or `changed`. It names the findings, says what is
 * being restricted meanwhile (hench runs under the default guard,
 * bypassPermissions is lowered, verify_criteria does not run the test
 * command), and offers the one action: trust this configuration. Trusting
 * records a digest in the user's ndx home through `POST /api/trust/accept`,
 * sent with the digest of what is shown: when the settings are others by then,
 * nothing is recorded and the strip shows those, for another press. Once
 * trusted, the strip disappears. "Not now" hides it until a request is
 * refused for the restriction ({@link noteRestrictedReply}), which also
 * re-reads a state that changed after the page loaded — the restriction
 * stays, and so does the CLI warning.
 *
 * Renders nothing for `baseline` and `trusted`, and nothing while loading or
 * when the route is unavailable (a standalone viewer without the server).
 */

import { h } from "preact";
import { useCallback, useEffect, useState } from "preact/hooks";

export type RepoTrustState = "baseline" | "trusted" | "untrusted" | "changed";

export interface RepoTrustFindingView {
  code: string;
  severity: "warning" | "info";
  message: string;
  values: string[];
}

export interface RepoTrustView {
  state: RepoTrustState;
  restricted: boolean;
  findings: RepoTrustFindingView[];
  sources: string[];
  /** Stands for exactly these settings. */
  digest?: string;
  /** PRD items with a saved run block. Absent from an older server. */
  prdRunBlocks?: number;
  /** The `sources` entry that holds those blocks. Absent from an older server. */
  prdRunBlocksPath?: string | null;
  inventory?: {
    prd: { items: number; epics: number } | null;
    analysis: { analyzedAt: string | null; version: string | null } | null;
    henchRuns: number | null;
  };
}

export interface RepoTrustNotice {
  headline: string;
  detail: string;
  /** What is restricted until trusted; shown first under Details, not in the visible line. */
  restrictions: string;
  warnings: string[];
  infos: string[];
  /** Sources for the Details list, capped at MAX_LISTED_SOURCES. */
  sources: string[];
  /** Sources beyond the Details cap. */
  moreSources: number;
}

/** Sources named in the always-visible line; the rest become "+N more". */
const MAX_NAMED_SOURCES = 3;
/** Longest source name printed in the always-visible line. */
const MAX_SOURCE_NAME = 40;
/** Total characters of source names in the always-visible line. */
const MAX_NAMED_CHARS = 100;
/** The restrictions sentence, shown first under Details. */
const RESTRICTIONS =
  "Until trusted, agent runs use the default guard, bypassPermissions is lowered to acceptEdits, "
  + "and verify_criteria does not run the repository's test command.";
/** Said when the settings were others by the time the button was pressed. */
const CHANGED_SINCE =
  "These settings changed after they were shown here, so nothing was accepted, and the details now show the new ones.";
/** Sources listed under Details before "+N more". */
const MAX_LISTED_SOURCES = 50;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * Pure computation of the strip's text, exported for direct unit testing.
 * Returns null when there is nothing to show.
 */
export function buildTrustNotice(view: RepoTrustView | null): RepoTrustNotice | null {
  if (!view || !view.restricted) return null;
  const warnings = view.findings.filter((f) => f.severity === "warning").map((f) => f.message);
  const infos = view.findings.filter((f) => f.severity === "info").map((f) => f.message);
  const n = warnings.length;
  const headline = view.state === "changed"
    ? "This repository's execution config changed since you trusted it"
    : "This repository's execution config is not trusted";
  // The PRD count has its own phrase, so the PRD directory is not also named.
  const prdCount = view.prdRunBlocks ?? 0;
  const prdItems = `${prdCount} PRD item${prdCount === 1 ? "" : "s"} with saved run settings`;
  const prdPhrase = prdCount > 0 ? ` and ${prdItems}` : "";
  const prdPath = prdCount > 0 ? view.prdRunBlocksPath ?? null : null;
  const nameable = prdPath === null ? view.sources : view.sources.filter((s) => s !== prdPath);
  const listed = view.sources.map((s) => (prdPath !== null && s === prdPath ? `${s} (${prdItems})` : s));
  // The phrase shares the line's budget, so the visible text stays under its cap.
  const budget = MAX_NAMED_CHARS - prdPhrase.length;
  const named: string[] = [];
  let namedChars = 0;
  for (const source of nameable.slice(0, MAX_NAMED_SOURCES)) {
    const name = clip(source, MAX_SOURCE_NAME);
    if (named.length > 0 && namedChars + name.length > budget) break;
    named.push(name);
    namedChars += name.length;
  }
  const rest = nameable.length - named.length;
  const list = rest > 0 ? [...named, `+${rest} more`] : named;
  const sources = list.length ? ` (${list.join(", ")})` : "";
  const detail =
    `${n} finding${n === 1 ? "" : "s"}${sources}${prdPhrase}. Agent runs are restricted until trusted.`;
  return {
    headline,
    detail,
    restrictions: RESTRICTIONS,
    warnings,
    infos,
    sources: listed.slice(0, MAX_LISTED_SOURCES),
    moreSources: Math.max(0, view.sources.length - MAX_LISTED_SOURCES),
  };
}

/** Fired on `window` when a request was refused because the repository is restricted. */
export const REPO_RESTRICTED_EVENT = "ndx:repo-restricted";

/**
 * Tell the strip a refusal said the repository is restricted, so it shows
 * again with its Trust button: the strip read the trust state when the page
 * loaded, and that state can change afterwards, or the reader chose "Not now".
 * Returns whether the reply was such a refusal.
 */
export function noteRestrictedReply(data: Record<string, unknown>): boolean {
  if (data.restricted !== true) return false;
  window.dispatchEvent(new Event(REPO_RESTRICTED_EVENT));
  return true;
}

export interface RepoTrustStripProps {
  /** Injected for tests; defaults to the global, base-path-aware fetch. */
  fetchImpl?: typeof fetch;
  /** Injected for tests; skips the initial fetch when provided. */
  initial?: RepoTrustView | null;
}

export function RepoTrustStrip({ fetchImpl, initial }: RepoTrustStripProps = {}) {
  const doFetch = fetchImpl ?? fetch;
  const [view, setView] = useState<RepoTrustView | null>(initial ?? null);
  const [hidden, setHidden] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await doFetch("/api/trust");
      if (!res.ok) return;
      setView((await res.json()) as RepoTrustView);
    } catch {
      // No server (static export) or no route: nothing to show.
    }
  }, [doFetch]);

  useEffect(() => {
    if (initial === undefined) void load();
  }, [initial, load]);

  // A refusal elsewhere on the page brings the strip back, current.
  useEffect(() => {
    const onRestricted = () => {
      setHidden(false);
      void load();
    };
    window.addEventListener(REPO_RESTRICTED_EVENT, onRestricted);
    return () => window.removeEventListener(REPO_RESTRICTED_EVENT, onRestricted);
  }, [load]);

  const accept = useCallback(async (shown: RepoTrustView) => {
    setBusy(true);
    setError(null);
    try {
      const res = await doFetch("/api/trust/accept", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Never left out: without one the server trusts whatever is there now. It refuses an empty one.
        body: JSON.stringify({ digest: shown.digest ?? "" }),
      });
      if (res.status === 409) {
        const now = (await res.json()) as Partial<RepoTrustView>;
        // The hub has a 409 of its own, which carries no settings.
        if (now.findings) {
          setView(now as RepoTrustView);
          setOpen(true);
          setError(CHANGED_SINCE);
          return;
        }
      }
      if (!res.ok) {
        setError(`Could not record trust (HTTP ${res.status}).`);
        return;
      }
      setView((await res.json()) as RepoTrustView);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not record trust.");
    } finally {
      setBusy(false);
    }
  }, [doFetch]);

  const notice = buildTrustNotice(view);
  if (!view || !notice || hidden) return null;

  return h("div", { class: "repo-trust-strip", role: "alert" },
    h("div", { class: "repo-trust-strip__row" },
      h("span", { class: "repo-trust-strip__icon", "aria-hidden": "true" }, "⚠"),
      h("div", { class: "repo-trust-strip__text" },
        h("strong", null, notice.headline),
        h("span", null, " " + notice.detail),
      ),
      h("div", { class: "repo-trust-strip__actions" },
        h("button", { type: "button", class: "repo-trust-strip__btn", onClick: () => setOpen(!open), "aria-expanded": open },
          open ? "Hide details" : "Details"),
        // The second click of a double-click could land on settings a 409 just swapped in, unread.
        h("button", { type: "button", class: "repo-trust-strip__btn repo-trust-strip__btn--primary", disabled: busy, onClick: (e: MouseEvent) => { if (e.detail <= 1) void accept(view); } },
          busy ? "Recording…" : "Trust this configuration"),
        h("button", { type: "button", class: "repo-trust-strip__btn", onClick: () => setHidden(true) }, "Not now"),
      ),
    ),
    open
      ? h("div", { class: "repo-trust-strip__details" },
          h("p", { class: "repo-trust-strip__restrictions" }, notice.restrictions),
          h("ul", { class: "repo-trust-strip__list" },
            ...notice.warnings.map((m) => h("li", { class: "repo-trust-strip__warning" }, m)),
            ...notice.infos.map((m) => h("li", { class: "repo-trust-strip__info" }, m)),
          ),
          notice.sources.length
            ? h("div", { class: "repo-trust-strip__sources" },
                "Read from:",
                h("ul", null,
                  ...notice.sources.map((p) => h("li", { class: "repo-trust-strip__source" }, p)),
                  notice.moreSources > 0 ? h("li", { class: "repo-trust-strip__source" }, `+${notice.moreSources} more`) : null,
                ),
              )
            : null,
        )
      : null,
    error ? h("div", { class: "repo-trust-strip__error", role: "status" }, error) : null,
  );
}
