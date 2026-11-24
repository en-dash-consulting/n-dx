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
 * in WASM. So this times the parse and its queries at two sizes and bounds
 * the growth (TESTING.md, Flake Resistance, technique 2), the small size large
 * enough that neither reading fits in one clean scheduler slice. Skips when
 * the grammar is not built.
 */

import { describe, expect, it } from "vitest";
import { createTreeSitterRunner, skipUnlessGrammar } from "@n-dx/lang-runtime";
import { phpGrammarPath, phpPack } from "../../src/index.js";

const SMALL = 5_000;
const LARGE = 20_000;
const SIZE_RATIO = LARGE / SMALL;

/**
 * Allowed growth, a multiple of {@link SIZE_RATIO}. Measured best of three on
 * an idle machine: clean, 5,000 → 20,000 operands read 3.8x to 4.3x
 * (30–34 ms → 128–134 ms); with the `binary_expression`-rooted guards and
 * instanceof patterns restored, 1,250 → 5,000 read 15.94x (369 ms → 5.9 s),
 * quadratic. The bound, 2x linear (8x), sits between them. At 2,500 operands
 * the clean reading was 17 ms, short enough to fit one scheduler slice while
 * the large one does not, hence the larger sizes.
 */
const GROWTH_BOUND = SIZE_RATIO * 2;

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
        const elapsedMs = async (operands: number): Promise<number> => {
          const source = chain(operands);
          let best = Infinity;
          for (let i = 0; i < 3; i++) {
            const started = performance.now();
            const result = await runner.parseSource(target, "chain.php", source);
            best = Math.min(best, performance.now() - started);
            expect(result.status).toBe("parsed");
          }
          return best;
        };
        await elapsedMs(100);
        const small = await elapsedMs(SMALL);
        const large = await elapsedMs(LARGE);
        expect(large / small, `${SMALL} operands ${small.toFixed(1)} ms, ${LARGE} operands ${large.toFixed(1)} ms`).toBeLessThan(GROWTH_BOUND);
      } finally {
        runner.dispose();
      }
    },
    // A hang guardrail: quadratic, each run at the large size took over 90 s.
    30_000 * BUDGET_MULTIPLIER,
  );
});
