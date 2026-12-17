// Page state that n-dx does not hold: this round's picks, and review decisions.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export function createStore(projectDir) {
  const file = join(projectDir, ".ndx", "simple", "state.json");
  let data = { round: [], reviewed: {} };
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    data = { round: parsed.round ?? [], reviewed: parsed.reviewed ?? {} };
  } catch {}

  function save() {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(data, null, 2));
    renameSync(tmp, file);
  }

  return {
    get round() { return data.round; },
    get reviewed() { return data.reviewed; },
    setRound(ids) { data.round = ids; save(); },
    setReviewed(id, value) {
      if (value === null) delete data.reviewed[id]; else data.reviewed[id] = value;
      save();
    },
  };
}
