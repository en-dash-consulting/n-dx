// Sets off the spawn tests/integration/a-leaks.case.js left. The spawn is
// refused and fails this file's test, naming a-leaks as the file to fix.
import { expect, it } from "vitest";
import { setOff } from "../../leak.mjs";

it("only builds an object", async () => {
  const refused = await setOff("integration-spawn");
  expect(refused?.name).toBe("UnitTierViolation");
});
