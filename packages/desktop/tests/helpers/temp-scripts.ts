import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Temp directories and executable `#!/bin/sh` scripts for the ndx-locate tests; call `cleanup` in `afterEach`. */
export function tempScripts(): { tempDir: () => string; script: (body: string) => string; cleanup: () => void } {
  const dirs: string[] = [];
  const tempDir = () => {
    const dir = mkdtempSync(join(tmpdir(), "ndx-desktop-locate-"));
    dirs.push(dir);
    return dir;
  };
  const script = (body: string) => {
    const file = join(tempDir(), "probe.sh");
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
    return file;
  };
  const cleanup = () => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  };
  return { tempDir, script, cleanup };
}
