/**
 * Temp-directory teardown that survives Windows file locking.
 *
 * The implementation, its retry budget and why it warns rather than throws on
 * Windows are in tests/temp-dir.mjs, shared by every suite. Spawn drivers with
 * the package as `cwd`, never the temp directory: Windows locks a process's
 * cwd outright and no retry budget outlasts a process that has not been reaped.
 */

export { removeTempDir } from "../../../../tests/temp-dir.mjs";
