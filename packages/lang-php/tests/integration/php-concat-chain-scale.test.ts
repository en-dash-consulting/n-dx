/**
 * The PHP queries the imports read (`queries/php/`) stay linear in a long
 * left-nested `.` chain (`$x = $v0 . $v1 . …;`, generated templates and SQL
 * builders). A pattern rooted at a `binary_expression` that constrains its
 * operator or right operand (`guards.scm`'s short-circuit operands,
 * `references.scm`'s `instanceof`) keeps one in-progress match per enclosing
 * expression while tree-sitter's query cursor walks the left operand, so the
 * chain cost time quadratic in its length: 5,000 operands took 6 s.
 *
 * Counting is not available: the work is inside tree-sitter's query engine,
 * in WASM, and the cursor's match limit is never reached by the regressed
 * patterns. So this times the parse and its queries at two sizes and bounds
 * the growth (TESTING.md, Flake Resistance, technique 2), the small size large
 * enough that neither reading fits in one clean scheduler slice on an idle
 * machine. Skips when the grammar is not built.
 */

import { describe, expect, it } from "vitest";
import { createTreeSitterRunner, skipUnlessGrammar } from "@n-dx/lang-runtime";
import { phpGrammarPath, phpPack } from "../../src/index.js";

const SMALL = 5_000;
const LARGE = 20_000;
const SIZE_RATIO = LARGE / SMALL;

/**
 * Allowed growth, a multiple of {@link SIZE_RATIO}. Measured on an idle
 * machine: clean, 5,000 → 20,000 operands read 3.8x to 4.3x
 * (30–34 ms → 128–134 ms); with the `binary_expression`-rooted guards and
 * instanceof patterns restored, 1,250 → 5,000 read 15.94x (369 ms → 5.9 s),
 * quadratic. The bound, 2x linear (8x), sits between them. At 2,500 operands
 * the clean reading was 17 ms, short enough to fit one scheduler slice while
 * the large one does not, hence the larger sizes.
 */
const GROWTH_BOUND = SIZE_RATIO * 2;

/**
 * Small-then-large pairs timed, passing at the first whose growth is under
 * {@link GROWTH_BOUND}. Load can inflate one pair: with twice as many busy
 * threads as cores, the 30 ms small reading sometimes still lands in one
 * clean slice while every 120 ms large reading is preempted, so a best of
 * three at each size read 10.9x to 11.9x in 4 of 15 rounds on clean code. A
 * single pair read 8x or more in 17 of 100 pairs there, and no run of five
 * pairs failed in 20. A quadratic regression fails every pair.
 */
const PAIRS = 5;

const BUDGET_MULTIPLIER = Number(process.env["NDX_TEST_TIME_MULTIPLIER"] ?? 20);

/** One statement concatenating `operands` variables. */
const chain = (operands: number): string => `<?php\n$x = ${Array.from({ length: operands }, (_, i) => `$v${i % 50}`).join(" . ")};\n`;

describe("php queries over a long concatenation chain", () => {
  it(
    "grow linearly with the chain's length",
    async (ctx) => {
      skipUnlessGrammar(ctx, phpGrammarPath());
      const runner = createTreeSitterRunner();
      const target = { pack: phpPack, grammarPath: phpGrammarPath() };
      try {
        await runner.prepare(target);
        const elapsedMs = async (source: string): Promise<number> => {
          const started = performance.now();
          const result = await runner.parseSource(target, "chain.php", source);
          const elapsed = performance.now() - started;
          expect(result.status).toBe("parsed");
          return elapsed;
        };
        await elapsedMs(chain(100));
        const [small, large] = [chain(SMALL), chain(LARGE)];
        const readings: string[] = [];
        let growth = Infinity;
        for (let pair = 0; pair < PAIRS && growth >= GROWTH_BOUND; pair++) {
          const [smallMs, largeMs] = [await elapsedMs(small), await elapsedMs(large)];
          growth = Math.min(growth, largeMs / smallMs);
          readings.push(`${smallMs.toFixed(1)} ms -> ${largeMs.toFixed(1)} ms`);
        }
        expect(growth, `${SMALL} -> ${LARGE} operands: ${readings.join(", ")}`).toBeLessThan(GROWTH_BOUND);
      } finally {
        runner.dispose();
      }
    },
    // A hang guardrail: quadratic, each run at the large size took over 90 s, and all five pairs run.
    30_000 * BUDGET_MULTIPLIER,
  );
});
