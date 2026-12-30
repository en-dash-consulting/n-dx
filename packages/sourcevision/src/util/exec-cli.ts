/**
 * Windows-safe synchronous CLI helper for sourcevision.
 *
 * A re-export of llm-client's `execFileSyncCli`, so the one cmd.exe recipe —
 * verbatim quoting, the `%VAR%` and line-break refusal, `/v:off`, no console
 * window — lives in one place. This file once carried its own copy of the
 * recipe without the refusal; the import is what keeps the two from drifting
 * again. Sourcevision depends on @n-dx/llm-client (see package.json).
 *
 * Used by analyze-progress to spawn `ps`. rex is spawned through
 * `analyzers/rex-cli.ts`, which runs this install's rex and never looks it up
 * on PATH.
 */

export { execFileSyncCli } from "@n-dx/llm-client";
