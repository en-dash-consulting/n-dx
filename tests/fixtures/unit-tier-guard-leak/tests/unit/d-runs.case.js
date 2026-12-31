// Registered for spawns-process and sleeps, and sets off what c-leaks.case.js
// left. Each test fails naming c-leaks: this file's rows do not excuse work
// another file started, and that work is not counted as this file's.
import { afterAll, expect, it } from "vitest";
import { setOff } from "../../leak.mjs";

it("sets off a leaked spawn", async () => {
  const refused = await setOff("unit-spawn");
  expect(refused?.name).toBe("UnitTierViolation");
});

it("sets off a leaked timer", async () => {
  expect(await setOff("unit-timer")).toBeNull();
});

// Runs before the guard's own afterAll, which judges the rows.
afterAll(() => {
  const observed = [...globalThis[Symbol.for("n-dx.unit-tier-guard")].observed];
  if (observed.length > 0) throw new Error(`KEPT-ALIVE: the guard counted ${observed.join(", ")} as this file's`);
});
