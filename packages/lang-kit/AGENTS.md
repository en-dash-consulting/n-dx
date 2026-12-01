## lang-kit

`@n-dx/lang-kit` is the foundation tier's language package: pure language facts
and the pack contract that sourcevision's engine and language packs share.

### Rules

- **Imports nothing from `@n-dx/*`.** No dependencies beyond Node: the
  package declares no `dependencies`. `tests/e2e/architecture-policy.test.js`
  fails on either.
- **Pure.** It never reads config, the filesystem layout or the environment on
  its own; callers pass in what it needs.
- **No language SDK at run time.** Nothing here may require a toolchain
  (JDK, Go, Terraform) to be installed.
- **One public entry**, `.` (`src/index.ts`). There is no `./dist/*` escape hatch.

### What it holds

Language ids and configs, file-to-language detection, build-file readers and
the small TOML/XML/YAML parsers, and the IaC resource-kind table (`IAC_KINDS`,
which the iso-map bundle aliases to `src/iac-kinds.ts` alone), and the
facts-out pack contract (`src/pack-contract.ts`): the per-file `FileFacts` a
pack returns, with `PRODUCED_FACT_KINDS` (imports, symbols, calls, resources,
routes, outbound calls, entry points, config reads, flag checks, version floor, legacy constructs, dynamic code, declarations) and `DECLARED_FACT_KINDS` (components, typed but not
yet produced). `VersionFloorFact` is one per file: the oldest language
version its syntax needs, the rule and construct that set it and the
language's own page (migration guide or changelog); versions compare with `compareLanguageVersions`.
`LegacyConstructFact` is one use of a construct a later version removed or
deprecated (`LEGACY_STATUSES`; `notice` is never a removal), each version a
`LanguageBoundary` with its page. `DynamicCodeFact` is one place code runs a
string as code or chooses what to run from a value (`DYNAMIC_CODE_KINDS`),
with the expression as written and never a value; its optional `database`
names the tables, `table.column`s and query calls a database-driven site
reads, `notice` the pack notice code that counts the site, and an include
site's `candidates` its possible files with their `total`.
`DeclarationsFact` is one per file: its namespaces and named types, each
with its qualified name (any pack may fill it). `ConfigReadFact` and `FlagCheckFact` are language-neutral and
never carry a value; a flag's `normalized` name comes from
`normalizeFlagName`, so every pack spells one flag alike. `OutboundCallFact.confidence` means what sourcevision's
`Confidence` means: how sure the pack is that it is an outbound call at all. `ResourceFact`'s optional `module`, `provider`, `references`
and `attributes` are filled by the Terraform pack; attribute values are kept
as written, never normalised, except that an optional `instance` marks a fact
whose attributes were resolved through module calls (one fact per distinct
resolution, each attribute's `written` expression kept in `instance.resolved`). The Python pack fills the optional
`FileReference.typeOnly` (a target reached only under `if TYPE_CHECKING:`,
recorded by sourcevision as a `type` edge), `FileReferences.written` (imports as written, each with an `ImportGuard` when
it might not run), `SymbolFact.decorators` and `SymbolFact.exports`
(`__all__`), and the `variable` symbol kind. The PHP pack fills the `trait`,
`namespace` and `constant` symbol kinds (a trait contains its members, a
namespace does not), the `conditional` `ImportGuard`, `WrittenImport.form`
(`IMPORT_FORMS`) and `alias`, `WrittenImport.candidates` (a dynamic
include's possible files, held in memory, never import edges; with
`candidatesTotal` when the list was cut),
`CallFact.construct` (`new`) and `RouteFact.source` (a docroot or
`.htaccess` line, for a route not declared in its handler's code), and
`EntryPointFact` (`cli` or `cron`, with its `source` and a cron job's
`schedule` as written and its `crontab` file and line). The contract names no parser type; `@n-dx/lang-runtime`'s
`src/pack-facts.ts` reads tree-sitter captures into it.

The pack entry (`src/pack-entry.ts`) is the one object a pack package exports
as `pack`: `LanguagePackEntry` carries the package name and version, the
language id and config, `produces`, and `analyzeProject({ projectDir, files,
kinds })`, which returns `FileFacts` per file read, the files it could not
read, optional `notices` for what it read but skipped, an optional `parse`
report (`PackParseReport`: files with syntax errors, oversized, unreadable or
not UTF-8; every list empty when all parsed cleanly, absent for a pack with no parser), and a `degraded` notice
(reason, remedy) when it could not run at all.
It is per project because resolution needs the whole project. Its doc comment
says what each field means for a pack that is not tree-sitter based (a TS/JS
pack on the compiler, a SCIP tier); keep it parser-neutral. sourcevision checks
what it imports with `isLanguagePackEntry`.

The Python build readers (`src/python-build.ts`, `readPythonProjects(projectDir,
files)`) read `pyproject.toml` (PEP 621, PEP 735, Poetry, setuptools, hatch,
uv workspace), `setup.cfg` (`src/ini-lite.ts`), requirements files with
`-r`/`-c` includes (`src/python-requirements.ts`) and the literal arguments of
`setup.py`'s `setup(...)` (`src/python-setup-py.ts`; never executed, a
non-literal is a notice). Projects, includes and uv member globs are matched
against the `files` inventory, not the disk. Dependencies reuse
`BuildDependency` (`group` empty, `artifact` PEP 503-normalised, specifier as
written) with file and line. `parseTomlLocated` gives each value's line.

The Composer reader (`src/php-composer.ts`, `readComposerProjects(projectDir,
files)`) gives one model per `composer.json` in the inventory, skipping one
inside another project's vendor directory: requirements as written (a name
with no `vendor/` part is `platform`), autoload blocks with repository-relative
paths, repositories, `vendorDir`, and the beside-it `composer.lock`'s packages
(`version` in memory only; autoload paths relative to the package root).
Malformed JSON is a notice and an empty model. `composer.lock` is capped at
`MAX_COMPOSER_LOCK_BYTES` (16 MiB); every other file at the build file cap.

A config's `skipUnlessContains` names directories skipped unless they directly
hold a marker file (Python's `env`, `build` and `dist` without `__init__.py`).
`skipBesideMarker` names directories skipped only as build output: under the
project root or a directory holding a marker, never below `src/` (Java's
`target`, `build`, `out` and `generated` beside `pom.xml` or `build.gradle*`,
so `src/main/java/…/target/` stays a package). `skipOnlyBeside` names
directories skipped only when their parent holds a marker, or the root does
and the parent is one `skipOnlyBesideRootParents` lists (PHP's `vendor` beside
`composer.json`, or a docroot's `public/vendor/` under a root one, never
Laravel's `resources/views/vendor/`); sourcevision's always-skipped vendored
set yields to it. A marker with one `*` is a pattern (`markerMatches`; PHP's
`cache`, `tmp`, `.phpunit.cache` without a `*.php` file); `*/<marker>`
looks one subdirectory down, passing over subdirectories listed as `!<name>`
or `!<name>/<marker>` (by what they hold), which are also skipped inside a
kept directory (PHP's `cache/drivers/x.php` keeps `cache`; a Symfony
environment cache holding `*Container.php` and a hashed `cache/3f/3f*.php`
do not).
`.inc`, `.module` and `.install` (`PHP_REPOSITORY_ONLY_EXTENSIONS`) are PHP
only in a repository detected as PHP, where the PHP pack parses them;
detection never counts them.
`skipsDirectory` applies these rules
and `skipDirectories`, the caller doing the I/O and passing the directory's
place; a name both conditional rules list is kept if either keeps it.

Java build files (`pom.xml`, Gradle scripts) are read through
`src/build-file.ts`, capped at `MAX_BUILD_FILE_BYTES` (1 MiB); a larger file
is skipped with a notice. Maven `${…}` interpolation (`src/maven-properties.ts`,
not re-exported) expands each property once per context, failures included,
and stops at `MAX_PROPERTY_EXPANSION` (4096 characters) or
`MAX_PROPERTY_NESTING` (64 properties deep), past which the value is
unresolved. A property's value, or its reason for failing, does not depend on
which reference reached it first; the exception is a cycle, whose reason names
the member that closed it. Scans of repository content must stay linear: use
`indexOf` for block and comment spans, not a lazy `[\s\S]*?` regex, and
`trimTrailing`/`trimLeading`/`trimChar` (`src/text-trim.ts`) for a repeated
character at either end, not `/x+$/`. Test a
scan's pathological input through `tests/helpers/call-within-budget.ts`, which
runs the call in a worker and terminates it past a budget, so a regression
fails the test by name instead of hanging the suite.

`src/sql-references.ts` reads table names from embedded SQL text; it is here
so the Java, Go and PHP packs share it without depending on each other.
`withoutUrlUserinfo` (`src/url-userinfo.ts`) is the one URL userinfo rule,
for sourcevision's output redaction and the packs' URL targets alike.

Detection takes the config override and the
project file search as arguments (`detectLanguage(rootDir, { override,
searchProjectFiles })`); sourcevision's `src/language/detect.ts` supplies both,
the search being the inventory's own walk. With no other marker at the root,
a `composer.json` or `index.php` in a direct child directory (`phpBB/`,
`catalog/`) marks PHP; markers are never read deeper (C#'s aside). Such a
marker adds PHP beside the TypeScript fallback when a direct child holds
`package.json` or the repository has source of a language with no config,
and beside any language whose source outside the marker's folders
outnumbers PHP's, ordered by source count (`phpOneDownLanguages`). A
repository with no marker is the language with the most source files when
that is not TypeScript and the walk's Terraform count is lower; otherwise it
is Terraform alone only when that walk finds Terraform files and no
`isFallbackSourceFile` file (JS/TS, a language with no config, or PHP with
no weak PHP marker); those counts are not weighed. Before deciding Terraform alone it searches again with no
other config, so source only the fallback skips (`dist/`) keeps the fallback
and the result's inventory never lists source detection did not count.
Resolvers, the parser runner, queries and grammars live in the runtime and the
packs; pack loading lives in sourcevision. Domain packages import it directly,
as they do `@n-dx/llm-client`; hench and web have no gateway for it.
