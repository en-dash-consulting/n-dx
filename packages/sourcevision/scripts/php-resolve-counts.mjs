/**
 * The per-repository reference counts php-resolve-report.mjs prints, kept
 * apart so a test can pin what each lang-php outcome adds to them.
 *
 * `internal` and `internalResolved` count references to the project's own
 * classes and files: the internal resolution rate is their ratio. A `use` of a
 * project namespace (`namespace`) names no file, so it is counted on its own
 * and never in that rate.
 */

/** Zeroed counts for one repository. */
export function newReferenceCounts() {
  return { references: 0, internal: 0, internalResolved: 0, namespace: 0, builtin: 0, global: 0, external: 0, matched: 0 };
}

/** Add one reference with lang-php outcome `outcome` to `counts`. */
export function countReference(counts, outcome) {
  counts.references++;
  switch (outcome.kind) {
    case "internal":
      counts.internal++;
      counts.internalResolved++;
      break;
    case "namespace":
      counts.namespace++;
      break;
    case "unresolved":
      counts.internal++;
      break;
    case "external":
      counts.external++;
      if (outcome.dependency) counts.matched++;
      break;
    case "builtin":
      counts.builtin++;
      break;
    case "global":
      counts.global++;
      break;
  }
}
