import { expect, it } from "vitest";
import { add } from "./src/math.js";

it("adds in a jsdom environment", () => {
  expect(typeof document).toBe("object");
  expect(add(1, 2)).toBe(3);
});
