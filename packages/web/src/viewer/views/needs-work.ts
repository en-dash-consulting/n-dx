/**
 * The needs-work set: which analysis items need work and which zones that
 * marks, as sourcevision's one rule (`deriveNeedsWork`) decides it.
 * `/api/sv/needs-work` serves it through the server's domain gateway, so the
 * Analysis page, the Overview and the Graview projection never disagree about
 * which zones need attention. The viewer keeps no threshold or step limit of
 * its own.
 *
 * Every component that needs it for one load of zones.json shares one
 * request: the answer is cached by the zones object it was asked for. A
 * failed request is not cached, so the next component to ask retries it.
 */

import { useEffect, useState } from "preact/hooks";
import type { NextStep } from "./next-steps.js";

/** A zone metric that flags a zone. */
export type ZoneConcern = "cohesion" | "coupling";

/** A "!" on the map: "crit" for critical or high, "warn" for warning, medium or metrics alone. */
export type ZoneMark = "warn" | "crit";

export type NeedsWorkKind = "step" | "problem" | "suggestion" | "relationship" | "pattern" | "move";

/** A gated group of finding kinds, named as the Problems, Suggestions and Architecture views' thresholds are. */
export type EnrichmentGate = "architecture" | "problems" | "suggestions";

export interface NeedsWorkItem {
  key: string;
  kind: NeedsWorkKind;
  level: string;
  title: string;
  detail?: string;
  /** The zones it touches. */
  zones: string[];
  /** The findings it stands for, as indices into zones.json's findings. */
  findings: number[];
}

export interface ZoneNeed {
  mark: ZoneMark;
  /** An item touches it; otherwise only its metrics mark it. */
  needsWork: boolean;
  recommendation?: string;
  /** Its metrics that flag it. */
  concerns: ZoneConcern[];
}

export interface NeedsWork {
  /** The recommended next steps. */
  steps: NextStep[];
  /** Steps, then the findings no step covers, in list order; a gated kind is left out. */
  items: NeedsWorkItem[];
  /** The enrichment pass the rule's gates read. */
  enrichmentPass: number;
  /** The kinds the analysis has not reached the pass for: neither listed nor marking a zone. */
  gated: Array<{ gate: EnrichmentGate; kinds: NeedsWorkKind[]; pass: number }>;
  /** The zones each finding touches, by finding index. */
  findingZones: string[][];
  /** Every top-level zone marked, by id. */
  zones: Record<string, ZoneNeed>;
}

export const NEEDS_WORK_ENDPOINT = "/api/sv/needs-work";

const cache = new WeakMap<object, Promise<NeedsWork | null>>();

async function fetchNeedsWork(): Promise<NeedsWork | null> {
  try {
    const res = await fetch(NEEDS_WORK_ENDPOINT);
    if (!res.ok) return null;
    const body = await res.json() as Partial<NeedsWork>;
    return {
      steps: body.steps ?? [],
      items: body.items ?? [],
      enrichmentPass: body.enrichmentPass ?? 0,
      gated: body.gated ?? [],
      findingZones: body.findingZones ?? [],
      zones: body.zones ?? {},
    };
  } catch {
    // Best-effort: without it nothing is marked, only readiness gaps are listed
    // and the attention counts read as unknown.
    return null;
  }
}

/**
 * The needs-work request for `key`, shared by every caller while it is
 * pending or once it has answered. A failure is dropped from the cache, so a
 * transient error (a server restart, a zones.json still being written) is
 * retried by the next mount or poll rather than kept for the life of the load.
 */
export function sharedNeedsWork(key: object, fetcher: () => Promise<NeedsWork | null> = fetchNeedsWork): Promise<NeedsWork | null> {
  const cached = cache.get(key);
  if (cached) return cached;
  const pending = fetcher();
  cache.set(key, pending);
  void pending.then((value) => {
    if (value === null && cache.get(key) === pending) cache.delete(key);
  });
  return pending;
}

/**
 * The needs-work set for the zones loaded, or null while loading and when the
 * request fails. `key` is the loaded zones object: one request per load,
 * shared by every caller. `null` means no zones are loaded, so nothing is
 * asked; `undefined` asks without sharing.
 */
export function useNeedsWork(key?: object | null): NeedsWork | null {
  const [value, setValue] = useState<NeedsWork | null>(null);
  useEffect(() => {
    if (key === null) {
      setValue(null);
      return;
    }
    let cancelled = false;
    const pending = key === undefined ? fetchNeedsWork() : sharedNeedsWork(key);
    void pending.then((v) => { if (!cancelled) setValue(v); });
    return () => { cancelled = true; };
  }, [key]);
  return value;
}

/**
 * The zones the metrics flag, in the order given: what the health views count
 * as needing attention. Null while the needs-work set is not known (loading,
 * failed, or no server to ask), so a view shows the count as unknown rather
 * than as 0, which would read as healthy.
 */
export function attentionZones<Z extends { id: string }>(zones: readonly Z[], needsWork: NeedsWork | null): Z[] | null {
  if (!needsWork) return null;
  return zones.filter((z) => (needsWork.zones[z.id]?.concerns.length ?? 0) > 0);
}
