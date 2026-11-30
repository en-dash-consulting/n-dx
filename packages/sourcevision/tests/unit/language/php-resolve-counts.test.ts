import { describe, it, expect } from "vitest";
// The counts behind scripts/php-resolve-report.mjs (a manual measurement tool).
import { countReference, newReferenceCounts } from "../../../scripts/php-resolve-counts.mjs";

describe("php-resolve-report counts", () => {
  // Review of PR #1134: a namespace import was counted as a resolved internal reference, overstating the rate.
  it("leaves a namespace import out of the internal resolution rate", () => {
    const counts = newReferenceCounts();
    for (let i = 0; i < 80; i++) countReference(counts, { kind: "internal", via: "psr-4", target: "src/A.php" });
    for (let i = 0; i < 20; i++) countReference(counts, { kind: "unresolved", reason: "no-file" });
    for (let i = 0; i < 20; i++) countReference(counts, { kind: "namespace" });
    expect(counts).toMatchObject({ references: 120, internal: 100, internalResolved: 80, namespace: 20 });
  });

  it("counts externals, matched ones, built-ins and globals apart from internal references", () => {
    const counts = newReferenceCounts();
    countReference(counts, { kind: "external", package: "monolog/monolog", dependency: "monolog/monolog" });
    countReference(counts, { kind: "external", package: "Foo" });
    countReference(counts, { kind: "builtin" });
    countReference(counts, { kind: "global" });
    expect(counts).toEqual({ references: 4, internal: 0, internalResolved: 0, namespace: 0, builtin: 1, global: 1, external: 2, matched: 1 });
  });
});
