/**
 * What was agreed, line by line, and who can say whether it is so. Pure.
 *
 * @module web/server/app/agreed-lines
 */

import type { AgreedLine } from "../../shared/index.js";
import { mapCriteriaToTests } from "../rex-gateway.js";

/**
 * Words a line must share with a test's name before the test is said to check
 * it. Rex's own reports accept one, which is a hint for a developer. Here the
 * claim is that nobody else needs to look.
 */
const SHARED_WORDS = 2;

/**
 * `passedTests` are the test files a recorded run named and passed. A line no
 * such test maps to is the person's to check. Folders are not part of a test's
 * name: a word in one says nothing about what is checked.
 */
export function agreedLines(done: string[], passedTests: readonly string[]): AgreedLine[] {
  const names = passedTests.map((path) => path.split(/[\\/]/).pop()!);
  return mapCriteriaToTests(done, names, SHARED_WORDS).map(({ criterion, covered }) => ({ said: criterion, by: covered ? "test" : "you" }));
}
