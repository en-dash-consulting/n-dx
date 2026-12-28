/**
 * Wire shapes of Plan's area routes, as the viewer reads them.
 *
 * Mirrors `server/routes-rex/product-areas.ts`;
 * `tests/integration/server/routes-rex-product-areas.test.ts` fails to compile when
 * the two drift.
 */

/** One area the scan proposes. */
export interface ScannedArea {
  title: string;
  summary: string;
  /** Where it came from: the analysis's own grouping, a zone, a folder, or the project as a whole. */
  source: "sourcevision-area" | "sourcevision-zone" | "folder" | "project";
  /** The sourcevision area or zone id, or the folder path. */
  evidence: string;
  /** Source files behind it; 0 when unknown. */
  files: number;
}

/** A proposal that resembles an area on the map without sharing its name. */
export interface LookalikeArea extends ScannedArea {
  resembles: string;
}

export interface AreaScan {
  /** Whether a sourcevision analysis with zones was read. */
  analysisPresent: boolean;
  /** What the proposals came from: the analysis, or the folders when it is absent or its zones are all too small. */
  basis: "analysis" | "folders";
  analyzedAt?: string;
  areas: ScannedArea[];
  /** Proposals left out because the map has an area of that name. */
  skipped: { title: string; duplicateOf: string }[];
  /** Proposals that resemble an area on the map: listed for the operator to decide, never added by the scan itself. */
  lookalikes: LookalikeArea[];
  /** Candidates after this page, including look-alikes. */
  more: number;
  nextOffset?: number;
}

export interface AddedArea {
  id: string;
  title: string;
  slug: string;
  capabilityId: string;
}

/** `POST /api/rex/product/areas/scan`. `added` is empty when `mode` is `propose`. */
export interface AreaScanOutcome {
  layout: "v2";
  mode: "propose" | "write";
  scan: AreaScan;
  added: AddedArea[];
}

/** `POST /api/rex/product/areas`. */
export interface AddAreasResult {
  layout: "v2";
  added: AddedArea[];
  skipped: { title: string; reason: "empty-title" | "duplicate" }[];
}

/** What the viewer posts to add areas: a scan's accepted proposals, or one typed by hand. */
export interface AddAreasRequest {
  areas: { title: string; summary?: string }[];
  source: "scan" | "manual";
}
