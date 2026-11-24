/**
 * Run file archival and compression.
 *
 * Compresses old run files (`.json` → `.json.gz`) to reduce filesystem
 * overhead while preserving all historical data. Compressed files are
 * transparently readable by the run store and aggregation systems.
 *
 * ## Design
 *
 * Uses Node.js built-in `zlib` (gzip) — no external dependencies. Files
 * are compressed in-place (same `runs/` directory) with a `.json.gz`
 * extension. The original `.json` file is removed after successful
 * compression.
 *
 * Archival is an explicit operation (not automatic on every run) so
 * callers can control when the I/O cost is incurred. Configuration
 * lives in `.n-dx.json` under the `archival` key.
 *
 * ## Timestamps
 *
 * The `.json.gz` keeps the source file's atime and mtime. Readers that keep
 * "the newest N run files by mtime" (the Sidecar's Describe and Diagnose)
 * would otherwise rank a just-archived old run as the newest file in the
 * directory and push genuinely recent runs out of their window.
 *
 * When a file was compressed is recorded apart from it, in
 * {@link ARCHIVE_INDEX_FILENAME} beside the runs, so the archived bytes decode
 * to exactly the source's bytes. {@link readArchivedRun} and
 * {@link loadArchiveIndex} surface it. The dot-name keeps every run-file
 * reader from mistaking the index for a run.
 *
 * @module hench/store/run-archiver
 */

import { join } from "node:path";
import { readFile, writeFile, readdir, rename, stat, unlink, utimes } from "node:fs/promises";
import { resolveLayout } from "../prd/llm-gateway.js";
import { gzip, gunzip } from "node:zlib";
import { promisify } from "node:util";

const gzipAsync = promisify(gzip);
const gunzipAsync = promisify(gunzip);

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** Configuration for run file archival. */
export interface ArchivalConfig {
  /** Number of days after which completed run files are compressed. */
  maxAgeDays: number;
  /** Whether archival is enabled. */
  enabled: boolean;
}

/** Result of a single file compression. */
export interface CompressedFileResult {
  /** Original filename (e.g., `"abc123.json"`). */
  file: string;
  /** Original file size in bytes. */
  originalSize: number;
  /** Compressed file size in bytes. */
  compressedSize: number;
  /** When the file was compressed (ISO 8601); also recorded in the archive index. */
  archivedAt: string;
}

/**
 * The archive index: archived filename (`<id>.json.gz`) → when it was
 * compressed. Kept outside the run record so archival never changes a run's
 * content.
 */
export type ArchiveIndex = Record<string, { archivedAt: string }>;

/** An archived run as read back: the record exactly as stored, and when it was compressed. */
export interface ArchivedRunRead {
  /** The parsed run record, unchanged by archival. */
  data: unknown;
  /** When the file was compressed (ISO 8601); null when the index has no entry (archived before the index was kept). */
  archivedAt: string | null;
}

/** Summary of an archival pass. */
export interface ArchivalResult {
  /** Number of files compressed. */
  filesCompressed: number;
  /** Number of files skipped (too recent, already compressed, or errors). */
  filesSkipped: number;
  /** Total bytes saved (original - compressed). */
  bytesSaved: number;
  /** Per-file compression results. */
  details: CompressedFileResult[];
  /** Files that failed to archive (filename → error message). */
  errors: Array<{ file: string; error: string }>;
}

// ---------------------------------------------------------------------------
// Constants & defaults
// ---------------------------------------------------------------------------

export const DEFAULT_ARCHIVAL_CONFIG: ArchivalConfig = {
  maxAgeDays: 30,
  enabled: true,
};

/** The archive index's name inside the runs directory. Dot-named so no run-file reader lists it. */
export const ARCHIVE_INDEX_FILENAME = ".archive-index.json";

// ---------------------------------------------------------------------------
// Configuration loading
// ---------------------------------------------------------------------------

/**
 * Load archival configuration from `.n-dx.json`.
 *
 * Reads the `archival` section from the project config file. Missing
 * or invalid fields fall back to {@link DEFAULT_ARCHIVAL_CONFIG}.
 *
 * @param projectDir Project root directory containing `.n-dx.json`.
 */
export async function loadArchivalConfig(
  projectDir: string,
): Promise<ArchivalConfig> {
  try {
    const raw = await readFile(resolveLayout(projectDir).configFile, "utf-8");
    const data = JSON.parse(raw) as Record<string, unknown>;
    const section = data.archival as Record<string, unknown> | undefined;
    if (!section || typeof section !== "object") {
      return { ...DEFAULT_ARCHIVAL_CONFIG };
    }
    return {
      maxAgeDays:
        typeof section.maxAgeDays === "number" && section.maxAgeDays > 0
          ? section.maxAgeDays
          : DEFAULT_ARCHIVAL_CONFIG.maxAgeDays,
      enabled:
        typeof section.enabled === "boolean"
          ? section.enabled
          : DEFAULT_ARCHIVAL_CONFIG.enabled,
    };
  } catch {
    return { ...DEFAULT_ARCHIVAL_CONFIG };
  }
}

// ---------------------------------------------------------------------------
// Compression utilities
// ---------------------------------------------------------------------------

/**
 * Read a gzip-compressed JSON file and parse it.
 *
 * @param filePath Absolute path to a `.json.gz` file.
 * @returns Parsed JSON data.
 */
export async function readCompressedJSON(filePath: string): Promise<unknown> {
  const compressed = await readFile(filePath);
  const decompressed = await gunzipAsync(compressed);
  return JSON.parse(decompressed.toString("utf-8"));
}

/** The archived name of a `.json` run file. */
function archivedName(filename: string): string {
  return filename.replace(/\.json$/, ".json.gz");
}

/**
 * Read the archive index of a runs directory. A missing or unreadable index
 * reads as empty: the archived runs are still there, only their compression
 * times are unknown.
 *
 * @param runsDir The runs directory.
 */
export async function loadArchiveIndex(runsDir: string): Promise<ArchiveIndex> {
  let data: unknown;
  try {
    data = JSON.parse(await readFile(join(runsDir, ARCHIVE_INDEX_FILENAME), "utf-8"));
  } catch {
    return {};
  }
  const index: ArchiveIndex = {};
  if (!data || typeof data !== "object" || Array.isArray(data)) return index;
  for (const [file, entry] of Object.entries(data as Record<string, unknown>)) {
    const at = (entry as { archivedAt?: unknown } | null)?.archivedAt;
    if (typeof at === "string") index[file] = { archivedAt: at };
  }
  return index;
}

/**
 * Add compression times to the index, dropping entries whose archive no longer
 * exists (retention deleted it). Written through a scratch file and a rename,
 * so a reader never sees half an index.
 */
async function recordArchived(runsDir: string, results: CompressedFileResult[]): Promise<void> {
  if (results.length === 0) return;
  const index = await loadArchiveIndex(runsDir);
  for (const r of results) index[archivedName(r.file)] = { archivedAt: r.archivedAt };
  const present = new Set(await readdir(runsDir));
  for (const file of Object.keys(index)) {
    if (!present.has(file)) delete index[file];
  }
  const target = join(runsDir, ARCHIVE_INDEX_FILENAME);
  const scratch = `${target}.${process.pid}.tmp`;
  await writeFile(scratch, JSON.stringify(index, null, 2) + "\n", "utf-8");
  await rename(scratch, target);
}

/** Compress one run file without touching the index; see {@link compressRunFile}. */
async function compressOne(
  runsDir: string,
  filename: string,
  now: number,
): Promise<CompressedFileResult> {
  const sourcePath = join(runsDir, filename);
  const destPath = join(runsDir, archivedName(filename));

  const source = await stat(sourcePath);
  const raw = await readFile(sourcePath);
  const compressed = await gzipAsync(raw);

  // Write compressed file first, then remove original (atomic-ish). Once its
  // bytes are down the archive takes the source's times, so a reader ordering
  // run files by mtime still sees the run's age, not the archival's. An
  // archive whose times could not be set is removed rather than left claiming
  // to be the newest run.
  await writeFile(destPath, compressed);
  try {
    // Seconds as a number: a Date would round the source's sub-millisecond time.
    await utimes(destPath, source.atimeMs / 1000, source.mtimeMs / 1000);
  } catch (err) {
    await unlink(destPath).catch(() => {});
    throw err;
  }
  await unlink(sourcePath);

  return {
    file: filename,
    originalSize: raw.length,
    compressedSize: compressed.length,
    archivedAt: new Date(now).toISOString(),
  };
}

/**
 * Compress a JSON file in-place: writes `.json.gz` alongside the original,
 * carrying the original's mtime and atime, removes the original `.json` file,
 * and records the compression time in the archive index.
 *
 * @param runsDir The runs directory.
 * @param filename The `.json` filename to compress.
 * @param now Optional compression time (for testing). Defaults to `Date.now()`.
 * @returns Compression result with size statistics.
 */
export async function compressRunFile(
  runsDir: string,
  filename: string,
  now?: number,
): Promise<CompressedFileResult> {
  const result = await compressOne(runsDir, filename, now ?? Date.now());
  await recordArchived(runsDir, [result]);
  return result;
}

/**
 * Read an archived run and when it was compressed. The record comes back as
 * stored; the compression time comes from the archive index, never from the
 * record.
 *
 * @param runsDir The runs directory.
 * @param filename The `.json.gz` filename.
 */
export async function readArchivedRun(
  runsDir: string,
  filename: string,
): Promise<ArchivedRunRead> {
  const data = await readCompressedJSON(join(runsDir, filename));
  const index = await loadArchiveIndex(runsDir);
  return { data, archivedAt: index[filename]?.archivedAt ?? null };
}

// ---------------------------------------------------------------------------
// Archival identification
// ---------------------------------------------------------------------------

/**
 * Identify run files in a directory that are eligible for archival.
 *
 * A file is eligible if:
 * 1. It has a `.json` extension (not already compressed)
 * 2. It is not a metadata file (e.g., checkpoint)
 * 3. Its modification time is older than `maxAgeDays` from now
 *
 * @param runsDir Path to the `.hench/runs/` directory.
 * @param maxAgeDays Threshold in days.
 * @param now Optional reference time (for testing). Defaults to `Date.now()`.
 * @returns Array of filenames eligible for archival.
 */
export async function identifyArchivableRuns(
  runsDir: string,
  maxAgeDays: number,
  now?: number,
): Promise<string[]> {
  const cutoff = (now ?? Date.now()) - maxAgeDays * 24 * 60 * 60 * 1000;

  let files: string[];
  try {
    files = await readdir(runsDir);
  } catch {
    return [];
  }

  const jsonFiles = files.filter(
    (f) => f.endsWith(".json") && !f.startsWith("."),
  );

  const eligible: string[] = [];

  await Promise.all(
    jsonFiles.map(async (file) => {
      try {
        const st = await stat(join(runsDir, file));
        if (st.mtimeMs < cutoff) {
          eligible.push(file);
        }
      } catch {
        // File disappeared between readdir and stat — skip
      }
    }),
  );

  // Sort for deterministic output
  eligible.sort();
  return eligible;
}

// ---------------------------------------------------------------------------
// Main archival orchestrator
// ---------------------------------------------------------------------------

/**
 * Archive old run files by compressing them with gzip.
 *
 * Scans the `runs/` directory, identifies files older than the configured
 * threshold, and compresses each one (`.json` → `.json.gz`). The original
 * uncompressed file is removed after successful compression.
 *
 * All token usage metadata is fully preserved in the compressed file, which
 * keeps the source's mtime; compression times go to the archive index.
 *
 * @param runsDir Path to the `.hench/runs/` directory.
 * @param config Archival configuration.
 * @param now Optional reference time (for testing).
 * @returns Summary of the archival operation.
 */
export async function archiveOldRuns(
  runsDir: string,
  config: ArchivalConfig = DEFAULT_ARCHIVAL_CONFIG,
  now?: number,
): Promise<ArchivalResult> {
  if (!config.enabled) {
    return {
      filesCompressed: 0,
      filesSkipped: 0,
      bytesSaved: 0,
      details: [],
      errors: [],
    };
  }

  const eligible = await identifyArchivableRuns(runsDir, config.maxAgeDays, now);

  // Count total .json files for skip calculation
  let totalJsonFiles: string[];
  try {
    const allFiles = await readdir(runsDir);
    totalJsonFiles = allFiles.filter(
      (f) => f.endsWith(".json") && !f.startsWith("."),
    );
  } catch {
    totalJsonFiles = [];
  }

  const details: CompressedFileResult[] = [];
  const errors: Array<{ file: string; error: string }> = [];

  for (const file of eligible) {
    try {
      const result = await compressOne(runsDir, file, now ?? Date.now());
      details.push(result);
    } catch (err) {
      errors.push({
        file,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // One index write for the pass rather than one per file. A failure here
  // leaves the archives in place with unknown compression times; it is
  // reported rather than undoing the pass.
  try {
    await recordArchived(runsDir, details);
  } catch (err) {
    errors.push({
      file: ARCHIVE_INDEX_FILENAME,
      error: err instanceof Error ? err.message : String(err),
    });
  }

  const bytesSaved = details.reduce(
    (sum, d) => sum + (d.originalSize - d.compressedSize),
    0,
  );

  return {
    filesCompressed: details.length,
    filesSkipped: totalJsonFiles.length - eligible.length,
    bytesSaved,
    details,
    errors,
  };
}
