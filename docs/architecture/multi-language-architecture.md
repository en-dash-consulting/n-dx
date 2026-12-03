# Multi-Language Architecture

> How n-dx supports analysis of codebases in multiple programming languages.

---

## Overview

n-dx's analysis pipeline was originally built for TypeScript/JavaScript. Rather than forking the pipeline per language, multi-language support is implemented as a **language registry** that parameterizes every language-specific decision through a single configuration interface. The core algorithms (Louvain zone detection, PRD management, agent execution) remain language-agnostic.

---

## Language Registry

The registry is the backbone of multi-language support. Every downstream subsystem — inventory, imports, archetypes, test detection, guard configuration — reads from the same `LanguageConfig` interface rather than hardcoding language-specific constants.

**Location:** `packages/lang-kit/src/` (`@n-dx/lang-kit`, foundation tier)

```
lang-kit/src/
  registry.ts      # LanguageConfig interface definition
  go.ts            # Go configuration (also java.ts, python.ts, swift.ts, terraform.ts, csharp.ts)
  typescript.ts    # TypeScript/JavaScript configuration (backward-compatible defaults)
  detect.ts        # Auto-detection, multi-language detection, config merging
  index.ts         # Barrel exports
```

lang-kit reads no config. `packages/sourcevision/src/language/detect.ts` is the
layer that reads the project config's `language` override and walks the tree
for Terraform files, then calls lang-kit's `detectLanguage` / `detectLanguages`
with both.

### LanguageConfig Interface

```typescript
interface LanguageConfig {
  id: string;                       // "go", "typescript"
  displayName: string;              // "Go", "TypeScript"
  extensions: Set<string>;          // Source file extensions
  parseableExtensions: Set<string>; // Extensions the import parser handles
  testFilePatterns: RegExp[];       // Test file detection patterns
  configFilenames: Set<string>;     // Build/config file names
  skipDirectories: Set<string>;     // Directories to skip during traversal
  generatedFilePatterns: RegExp[];  // Machine-generated file patterns
  entryPointPatterns: RegExp[];     // Entry point file patterns
  moduleFile?: string;              // Package manifest filename
}
```

Each language provides a complete configuration. The registry does not use inheritance — configurations are flat and self-contained. This avoids subtle bugs from partial overrides and makes each language's behavior fully inspectable.

---

## Language Detection

Detection runs at the start of `ndx analyze` and writes the result to `manifest.json`.

### Detection Chain

1. **Explicit override** — `.n-dx.json` contains `"language": "go"` (or `typescript`, `javascript`, `swift`, `python`, `csharp`) → use that
2. **Single marker** — exactly one of `go.mod`, `package.json`, `Package.swift`/`*.xcodeproj`, a Python manifest, or a `*.sln`/`*.csproj` within three levels → that language
3. **Several markers** — count each language's source files down to three levels below the root (skipping dependency and build directories, and not counting `*.min.js`) → majority wins as primary
4. **No marker** — TypeScript fallback (backward compatible)

### Single-Language vs Multi-Language

Two detection functions serve different needs:

| Function | Returns | Use Case |
|----------|---------|----------|
| `detectLanguage()` | Single `LanguageConfig` | Primary language for manifest, archetypes, Hench guard defaults |
| `detectLanguages()` | `LanguageConfig[]` (primary first) | Import parsing — both parsers run when both languages present |

### Manifest Fields

```json
{
  "language": "go",
  "languages": ["go", "typescript"]
}
```

- `language` — the resolved primary language (drives archetype selection, Hench templates)
- `languages` — all detected languages, primary first (drives import parser dispatch)

---

## Import Parser Dispatch

The import analyzer uses language detection to route files to the correct parser. This is the key integration point — it allows a single `ndx analyze` run to produce a unified import graph from multiple languages.

### Dispatch Logic

```
For each source file in inventory:
  if extension is .go        → extractGoImports()
  if extension is .ts/.tsx/… → TypeScript compiler API
  if extension is .swift     → buildSwiftImportGraph()   (declared-symbol references)
  if extension is .cs or WebForms markup → buildCSharpImportGraph()

Merge results into unified imports.json
```

JS/TS and C# are parsed whatever the detected language; Go and Swift only when detected. C# has no file-level imports, so `csharp-imports.ts` indexes every file's namespace-qualified types and resolves each type name the way the compiler looks it up — enclosing namespaces, then `using` / `global using` namespaces, then aliases. WebForms `.aspx`/`.ascx`/`.master`/`.ashx`/`.asmx` files link to their code-behind, master page, registered controls and `Inherits`/`Class` type through their `<%@ … %>` directives.

The call graph (`callgraph.json`) covers JS/TS through the TypeScript compiler API and C# through `csharp-callgraph.ts`, a lexer pass over the same blanked source: methods, constructors, properties, operators and local functions, with each call placed in a file through the C# import edges' type names, the receiver's declared type, or the file's own types. Calls inside interpolated strings are not seen.

All parsers produce the same output types (`ImportEdge[]`, `ExternalImport[]`), so the zone detection algorithm receives a single merged graph regardless of how many languages contributed edges.

### Cross-Language Isolation

Files from different languages never produce edges to each other. A `.go` file cannot import a `.ts` file and vice versa. The merged graph contains two disconnected subgraphs — one per language. The zone algorithm naturally clusters each language's files into separate zones.

### Config Merging

When multiple languages are detected, `mergeLanguageConfigs()` produces a unified config:

- **Extensions** — union of all language extensions
- **Test patterns** — concatenation of all language test patterns
- **Config filenames** — union of all config filenames
- **Skip directories** — union of all skip directories
- **Parseable extensions** — union (both `.go` and `.ts`/`.tsx` become parseable)

This merged config is used by the inventory analyzer so that files from both languages are correctly classified.

---

## Archetype Language Scoping

Archetype signals support an optional `languages` field that restricts when a signal fires:

```typescript
{
  kind: "filename",
  pattern: "^main\\.go$",
  weight: 0.9,
  languages: ["go"]    // Only fires in Go projects
}
```

| `languages` value | Behavior |
|-------------------|----------|
| Absent/undefined | Fires for all projects (backward compatible) |
| `["go"]` | Fires only when primary language is Go |
| `["typescript", "javascript"]` | Fires only for TS/JS projects |

This prevents false positives — `main.go` shouldn't trigger the entrypoint archetype in a JS project that happens to have a stray `.go` file, and `useAuth.ts` shouldn't trigger the hook archetype in a Go project's vendored JS dependencies.

### Language-Scoped Archetypes

| Archetype | Go Signals | React/TS Signals |
|-----------|-----------|-----------------|
| `entrypoint` | `main.go`, `/cmd/` | `index.[tj]sx?`, `main.[tj]sx?` |
| `types` | `types.go`, `models.go`, `entities.go` | `types.[tj]sx?`, `.d.ts` |
| `route-handler` | `handler.go`, `/handler/`, `/handlers/` | `routes?[-.]`, `router.[tj]sx?` |
| `route-module` | *(none — N/A for Go)* | convention exports (`loader`, `action`) |
| `component` | *(none — N/A for Go)* | `.tsx$`, `/components/` |
| `hook` | *(none — N/A for Go)* | `use[A-Z]*.[tj]sx?` |
| `page` | *(none — N/A for Go)* | `/pages/`, `/views/` |

Archetypes without language-scoped signals (utility, middleware, model, service, config, gateway, schema, cli-command, store, test-helper) use directory-based signals that work identically across languages.

---

## Hench Guard Templates

Hench's security guard uses language-specific allowed commands. Blocked paths are the same for every language — n-dx state, `.git/**`, credential files, and every ecosystem's dependency directories — because the language is detected from marker files the repository ships, and a marker must not loosen what an untrusted checkout is kept out of:

| Setting | TypeScript/JS | Go | PHP |
|---------|--------------|-----|-----|
| Allowed commands | `npm`, `npx`, `node`, `git`, `tsc`, `vitest` | `go`, `make`, `git`, `golangci-lint` | `php`, `composer`, `phpunit` (as `vendor/bin/phpunit`), `git` |
| Blocked paths | `.hench/**`, `.rex/**`, `.ndx/**`, `.git/**`, `**/node_modules/**`, `**/vendor/**`, `**/.build/**`, `**/DerivedData/**`, `**/Pods/**`, `**/Carthage/**`, credential files | same | same |

A PHP project is one with a root `composer.json` and no root `package.json`; each marker counts only as a regular file, not a directory or symbolic link of that name. With both, it is PHP only when its `.php`/`.phtml`/`.inc` files outnumber its JS/TS files (a tie is JS/TS), counted as lang-kit's rule 3 counts: three levels deep, skipping dot-directories and dependency/build directories such as `vendor/` and `node_modules/`, within a fixed budget. `hench init` and repository trust (`detectRepoLanguage`) apply the same rule. Before the test gate, hench runs `php -l` on each changed `.php`/`.phtml`/`.inc`/`.module`/`.install` file and `composer validate --no-check-publish` when `composer.json` exists and the change touched it or `composer.lock` (the command checks the lock too, so a lock stale before the run would otherwise fail every run); a failure fails the run. The test gate auto-detects `vendor/bin/phpunit` when `phpunit.xml` or `phpunit.xml.dist` exists and the binary is installed. Each check needs its tool already present (on PATH, or in `vendor/`): n-dx installs nothing, and a missing tool skips its check (`packages/hench/src/tools/php-guards.ts`).

Dependency directories are blocked at any depth: the guard anchors a pattern at the project root, and a workspace package's or a polyglot frontend's `node_modules/` runs at the next install as the root's does.

The `guardDefaultsForLanguage(language)` function returns the appropriate template. The resolved language from `manifest.language` drives the selection.

The trust assessment (`ndx trust .`) asks only for the detected language's own dependency directories: a repository guard that drops one — `node_modules/**` in a JS/TS checkout, `vendor/**` in Go, the Swift set in Swift — raises a `dependency-paths-removed` warning and needs `ndx trust accept .`, so hench clamps it until then. A guard that drops another ecosystem's directory raises nothing, because older `ndx init` defaults never listed them. Either spelling counts as listed — the root-anchored `node_modules/**` older defaults wrote, or `**/node_modules/**` — because the clamp adds the any-depth form whenever the checkout is restricted.

---

## Adding a New Language

To add support for a new language (e.g., Python, Rust):

### 1. Create language config

Add `packages/lang-kit/src/python.ts` and export it from `src/index.ts`:

```typescript
export const pythonConfig: LanguageConfig = {
  id: "python",
  displayName: "Python",
  extensions: new Set([".py"]),
  parseableExtensions: new Set([".py"]),
  testFilePatterns: [/^test_.*\.py$/, /_test\.py$/],
  configFilenames: new Set(["pyproject.toml", "setup.py", "setup.cfg", "requirements.txt"]),
  skipDirectories: new Set(["__pycache__", ".venv", "venv", ".tox"]),
  generatedFilePatterns: [/_pb2\.py$/, /_pb2_grpc\.py$/],
  entryPointPatterns: [/^main\.py$/, /^__main__\.py$/],
  moduleFile: "pyproject.toml",
};
```

### 2. Register in detection chain

Update `packages/lang-kit/src/detect.ts`:
- Add `pyproject.toml` / `setup.py` as project markers
- Add file-count tiebreak for `.py` extensions

### 3. Write import parser

Create `packages/sourcevision/src/analyzers/python-imports.ts`:
- Parse `import x` and `from x import y` statements
- Classify stdlib vs third-party vs internal
- Return `ImportEdge[]` and `ExternalImport[]`

### 4. Add import dispatch

Update `imports.ts` to route `.py` files to the new parser.

### 5. Add archetype signals

Update `archetypes.ts` with language-scoped signals for Python conventions.

### 6. Add Hench guard template

Add `PYTHON_GUARD_DEFAULTS` with allowed commands (`python`, `pip`, `pytest`, `mypy`).

### 7. Write tests and fixture

Create a fixture project and unit/integration tests covering all phases.

---

## Known Limitations

1. **Primary language drives archetype selection** — in mixed-language projects, only the primary language's scoped archetypes fire. A Go+TS project with Go as primary won't detect React hooks in the TS files.

2. **No cross-language edges** — the import graph has disconnected subgraphs per language. The zone algorithm cannot detect architectural relationships between a Go API server and its TypeScript frontend.

3. **Hench guard is single-language** — the agent gets either Go or TS/JS allowed commands, not both. In a mixed project, the agent can only run toolchain commands for the primary language.

4. **Language detection is project-level** — subdirectories cannot have different primary languages. A monorepo with `backend/` (Go) and `frontend/` (TS) is treated as one project with a single primary.
