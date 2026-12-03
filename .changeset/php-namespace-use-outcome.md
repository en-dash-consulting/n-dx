---
"@n-dx/lang-php": patch
---

Internal: a PHP `use` of one of the project's namespaces, rather than a class, now has its own `namespace` outcome instead of counting as an unresolved internal reference.

`PhpOutcome` gains `{ kind: "namespace" }`: a `use` import no class answers that names a declared namespace or a leading part of one, or under which a class the file references resolves (`use App\Entity; new Entity\User();`). `php-resolve-report.mjs` leaves it out of the per-repository internal resolution rate, which counts references to the project's classes and files, and prints it as its own `namespace imports` count, so the rate is no longer understated or overstated. `ndx analyze` output is unchanged: neither outcome gives an edge.
