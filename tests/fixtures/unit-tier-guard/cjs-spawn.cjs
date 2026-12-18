// A CommonJS caller of child_process. `require` reaches the real module, not
// the vitest alias (tests/hidden-child-process.js), so only the unit-tier
// guard's own patch of that module can see these spawns.
const cp = require("node:child_process");

exports.spawnSyncNode = () => cp.spawnSync(process.execPath, ["-e", ""]);
exports.execFileSyncNode = () => cp.execFileSync(process.execPath, ["-e", ""]);
