/**
 * Who can say whether a line of what was agreed is so.
 *
 * @see src/server/app/agreed-lines.ts
 */
import { describe, it, expect } from "vitest";
import { agreedLines } from "../../../../src/server/app/agreed-lines.js";

const LINE = "A discount code past its last day is refused";

describe("agreedLines", () => {
  it("says a test checks a line only when a test that passed is named for it", () => {
    expect(agreedLines([LINE, "The page looks right"], ["src/shop/discount-code.test.ts"])).toEqual([
      { said: LINE, by: "test" },
      { said: "The page looks right", by: "you" },
    ]);
  });

  it.each([
    ["no test passed", []],
    ["the test shares one word", ["src/shop/discount.test.ts"]],
    ["only its folders share the words", ["discount/code/index.test.ts"]],
  ])("leaves it to the person when %s", (_, passed) => {
    expect(agreedLines([LINE], passed)).toEqual([{ said: LINE, by: "you" }]);
  });
});
