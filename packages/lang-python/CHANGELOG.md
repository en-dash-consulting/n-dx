# @n-dx/lang-python

## 1.0.5

### Patch Changes

- Updated dependencies []:
  - @n-dx/lang-kit@1.0.5
  - @n-dx/lang-runtime@1.0.5

## 1.0.4

### Patch Changes

- [#1261](https://github.com/en-dash-consulting/n-dx/pull/1261) [`2cf2d13`](https://github.com/en-dash-consulting/n-dx/commit/2cf2d13fcf35003e5c6dd5e419f222ff02fdeda4) Thanks [@dependabot](https://github.com/apps/dependabot)! - Internal: development-only dependency updates with no behavior change.
  
  `typescript` ^7.0.2 → ^7.1.2 (every package listed here), `playwright` / `@playwright/test` ^1.65.2 → ^1.66.1 (graview-face, web), and `@types/react` ^19.3.3 → ^19.3.4 (graview-face).
- Updated dependencies [[`2cf2d13`](https://github.com/en-dash-consulting/n-dx/commit/2cf2d13fcf35003e5c6dd5e419f222ff02fdeda4), [`91b61c1`](https://github.com/en-dash-consulting/n-dx/commit/91b61c1c3503dbb4ecf3c584d7d3a74a42596951), [`0204551`](https://github.com/en-dash-consulting/n-dx/commit/0204551e947343fbf8ef048449acbc8d259ea5cc)]:
  - @n-dx/lang-kit@1.0.4
  - @n-dx/lang-runtime@1.0.4

## 1.0.3

### Patch Changes

- Updated dependencies [[`ec02f6d`](https://github.com/en-dash-consulting/n-dx/commit/ec02f6dd9656a21e66ded3d48f2522e25c8b725c)]:
  - @n-dx/lang-runtime@1.0.3
  - @n-dx/lang-kit@1.0.3

## 1.0.2

### Patch Changes

- [#1110](https://github.com/en-dash-consulting/n-dx/pull/1110) [`6d4cc61`](https://github.com/en-dash-consulting/n-dx/commit/6d4cc61336b5e791b9a9048c1d5277828338a255) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test-only: the Python pack's golden `facts.json` now includes the `parse` report that lang-runtime always returns.
- Updated dependencies [[`aef5587`](https://github.com/en-dash-consulting/n-dx/commit/aef5587aa05cd938859a83bd64d7b881e39982b9), [`57483e8`](https://github.com/en-dash-consulting/n-dx/commit/57483e83ccbbcd2a3ef7bd17d7b405101a6c7eb7), [`90da656`](https://github.com/en-dash-consulting/n-dx/commit/90da656d118777205b6efb7f83469a6042a338c5), [`9d46761`](https://github.com/en-dash-consulting/n-dx/commit/9d46761e762c93794f512cf7e6b9ce45ab8f65ff), [`b202d98`](https://github.com/en-dash-consulting/n-dx/commit/b202d9860b29ebac578209df35cb1bde5e6893d9), [`efb6089`](https://github.com/en-dash-consulting/n-dx/commit/efb6089938f80a3e1e56bd13c82394acc45d9c3f)]:
  - @n-dx/lang-runtime@1.0.2
  - @n-dx/lang-kit@1.0.2

## 1.0.1

### Patch Changes

- Updated dependencies []:
  - @n-dx/lang-kit@1.0.1
  - @n-dx/lang-runtime@1.0.1

## 1.0.0

### Major Changes

- [#1160](https://github.com/en-dash-consulting/n-dx/pull/1160) [`a7cb90d`](https://github.com/en-dash-consulting/n-dx/commit/a7cb90d31c11220f57687dfa24f9a344064f7617) Thanks [@endash-shal](https://github.com/endash-shal)! - n-dx 1.0.0 is the first stable release: the public surface declared in 0.9.0 is now frozen, and a breaking change to it needs a new major version.
  
  The frozen surfaces are the PRD schema, the MCP tools of both servers, the PRD bundle format, the `.ndx/` directory layout and the commit attribution trailers. Extensions, the Graview projection and the rex TypeScript helpers stay outside the freeze.
  
  This release removes no command and changes no stored format. The entries below it in this changelog are the changes since 0.10.5; the [1.0.0 release notes](https://github.com/en-dash-consulting/n-dx/blob/main/docs/releases/1.0.0.md) give them in short, plain language, starting with the few that may need action.

### Patch Changes

- Updated dependencies [[`a7cb90d`](https://github.com/en-dash-consulting/n-dx/commit/a7cb90d31c11220f57687dfa24f9a344064f7617), [`b6579b3`](https://github.com/en-dash-consulting/n-dx/commit/b6579b383380bdfbffcf66d51e964644bcdbc315), [`7901dd3`](https://github.com/en-dash-consulting/n-dx/commit/7901dd3fd6a396acdfee20a98ea94f17f1019fec), [`42b09ac`](https://github.com/en-dash-consulting/n-dx/commit/42b09acefbd2f6b43bd0162721e624485efbb0a5), [`0103405`](https://github.com/en-dash-consulting/n-dx/commit/0103405670975f87ce8e75b7ce301c156ab5414e), [`6334f74`](https://github.com/en-dash-consulting/n-dx/commit/6334f7437e0a7b40578d2ffaa4fb7b56166e1fec), [`28cc9b8`](https://github.com/en-dash-consulting/n-dx/commit/28cc9b85533f098ecd31c06418c0cad8909f5d1f), [`8220321`](https://github.com/en-dash-consulting/n-dx/commit/822032155e9c8b6a2d8b4a7731e25afb13658a63), [`522d244`](https://github.com/en-dash-consulting/n-dx/commit/522d2443552b620c3b957deb6b373abb7e5807f8), [`079d37f`](https://github.com/en-dash-consulting/n-dx/commit/079d37ff5c9a59b510b48c56147bc39267c19da6), [`b845420`](https://github.com/en-dash-consulting/n-dx/commit/b845420a4692302522cf1e97146d7fd0448f3433)]:
  - @n-dx/lang-kit@1.0.0
  - @n-dx/lang-runtime@1.0.0

## 0.10.5

### Patch Changes

- [#1096](https://github.com/en-dash-consulting/n-dx/pull/1096) [`f5b87db`](https://github.com/en-dash-consulting/n-dx/commit/f5b87db435673ff2b7cd145a5b97bd436d081a95) Thanks [@endash-shal](https://github.com/endash-shal)! - Test-only: every package suite can measure line, branch and function coverage with per-line hit counts, and fails below its recorded coverage floor.
  
  `pnpm test:coverage` runs each package's new `test:coverage` script, which writes HTML, lcov and JSON reports to `packages/<pkg>/coverage/`. `pnpm coverage:lines <pkg>` prints how many times the suite executed each line. Shared settings live in `tests/vitest-coverage.mjs`; see TESTING.md, "Code Coverage".

- [#1065](https://github.com/en-dash-consulting/n-dx/pull/1065) [`1dc0110`](https://github.com/en-dash-consulting/n-dx/commit/1dc01107170e5152c4874798bacd765fa490b8f8) Thanks [@endash-shal](https://github.com/endash-shal)! - Internal: refactor llm-client and the language packs without changing behaviour: shared HTTP retry and child-process settling, one merged project-config loader, vendor failover as a table, and shared span helpers in the packs.
- Updated dependencies [[`966597b`](https://github.com/en-dash-consulting/n-dx/commit/966597bab5a972213e5a2a12edffee0092445a6d), [`a01e575`](https://github.com/en-dash-consulting/n-dx/commit/a01e5753f70be4774dab4e2a0bcc673e48d13d0c), [`8aefbe2`](https://github.com/en-dash-consulting/n-dx/commit/8aefbe2a7f24f8ffc67cd1ba86e28ca93ebf33f1), [`f5b87db`](https://github.com/en-dash-consulting/n-dx/commit/f5b87db435673ff2b7cd145a5b97bd436d081a95), [`1e55cf9`](https://github.com/en-dash-consulting/n-dx/commit/1e55cf9f2dd1eafa6176f9965cc71e174aef4695), [`98a2c93`](https://github.com/en-dash-consulting/n-dx/commit/98a2c939f2081fe6c3825a5c85fcd629202bfe9e), [`e6b640b`](https://github.com/en-dash-consulting/n-dx/commit/e6b640b9e5956116d088dc775c79159c5d9ca898), [`6bf5241`](https://github.com/en-dash-consulting/n-dx/commit/6bf5241853c8233ce5202eee62aefcee64ca6927), [`9eddb9f`](https://github.com/en-dash-consulting/n-dx/commit/9eddb9f8bcf19d50b2de8662cf11c3e84bfc8fab), [`263d95e`](https://github.com/en-dash-consulting/n-dx/commit/263d95e1bd0d40c52b7e9bab1139a536a3b7b085), [`0c31f42`](https://github.com/en-dash-consulting/n-dx/commit/0c31f4223c595c4ee0d202c64533d411e998e675), [`a592749`](https://github.com/en-dash-consulting/n-dx/commit/a5927499f0f28212f41c6e494490a6c617fd5511), [`0a55de6`](https://github.com/en-dash-consulting/n-dx/commit/0a55de6523e6ace586a206f68cec4ad1b80d4d5d), [`80bcac9`](https://github.com/en-dash-consulting/n-dx/commit/80bcac989a958219ad4d4b2ad61ba1dd68f6e72b), [`f867805`](https://github.com/en-dash-consulting/n-dx/commit/f86780564927ea637da9293cbe34bf042c167921), [`86e8aab`](https://github.com/en-dash-consulting/n-dx/commit/86e8aabd3a8923a40ba44e7ad3649a2688f17862), [`fa3e4a3`](https://github.com/en-dash-consulting/n-dx/commit/fa3e4a37c721a7fc427248e2973960fb9c68c50f), [`966597b`](https://github.com/en-dash-consulting/n-dx/commit/966597bab5a972213e5a2a12edffee0092445a6d), [`f17f946`](https://github.com/en-dash-consulting/n-dx/commit/f17f94636d3a5d9ca51bb5c8615c720965bc0cc9), [`228d348`](https://github.com/en-dash-consulting/n-dx/commit/228d348026f1dd4d05585dc308780f539e1cb054), [`1dc0110`](https://github.com/en-dash-consulting/n-dx/commit/1dc01107170e5152c4874798bacd765fa490b8f8), [`d4d2866`](https://github.com/en-dash-consulting/n-dx/commit/d4d28664500af935874abbc49084703d7e28871f), [`a4f0ab9`](https://github.com/en-dash-consulting/n-dx/commit/a4f0ab91e1c6a69c86a296edb0e26bd831126f76), [`5e253e4`](https://github.com/en-dash-consulting/n-dx/commit/5e253e4a8e2043ddf5082703e307850f29e1a2ec)]:
  - @n-dx/lang-runtime@0.10.5
  - @n-dx/lang-kit@0.10.5

## 0.10.4

### Patch Changes

- Updated dependencies []:
  - @n-dx/lang-kit@0.10.4
  - @n-dx/lang-runtime@0.10.4

## 0.10.3

### Patch Changes

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`bbeee34`](https://github.com/en-dash-consulting/n-dx/commit/bbeee34c2a8e8cbf965700bbc8534739db9ee5e4) Thanks [@endash-shal](https://github.com/endash-shal)! - Resolve framework routers and Django URL patterns in module scope, honoring import order, conditional rebindings and package re-exports.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`6e6fddd`](https://github.com/en-dash-consulting/n-dx/commit/6e6fddd8313a78033fb5d03df2462b0a0c4da79c) Thanks [@endash-shal](https://github.com/endash-shal)! - Keep FastAPI and Flask routes whose application or router is bound again without a competing import: a Flask factory module ending in `app = create_app()`, `app = FastAPI()` wrapped as `app = VersionedFastAPI(app)` or in middleware, and a module router sharing its name with a function-local one, each of which lost every route. A fallback bound in an `except ImportError:` clause no longer replaces the import its `try` body makes, and a function-local re-import in a package's `__init__.py` no longer hides the module-level import of the same name.
- Updated dependencies [[`55d304a`](https://github.com/en-dash-consulting/n-dx/commit/55d304a06b9e7547490a64e91888a9c25ac64621), [`c01c1cf`](https://github.com/en-dash-consulting/n-dx/commit/c01c1cfdd02e8140e19816cdc7532a14536b691d), [`3edfb23`](https://github.com/en-dash-consulting/n-dx/commit/3edfb2303189207193062818fd0a358a2569e78f)]:
  - @n-dx/lang-kit@0.10.3
  - @n-dx/lang-runtime@0.10.3

## 0.10.2

### Patch Changes

- Updated dependencies [[`19816b7`](https://github.com/en-dash-consulting/n-dx/commit/19816b719a347f36cb8c96831089836cc62584f7)]:
  - @n-dx/lang-kit@0.10.2
  - @n-dx/lang-runtime@0.10.2

## 0.10.1

### Patch Changes

- Updated dependencies [[`de8bc93`](https://github.com/en-dash-consulting/n-dx/commit/de8bc939849ed25a4376dca29ec18646cc906954)]:
  - @n-dx/lang-runtime@0.10.1
  - @n-dx/lang-kit@0.10.1

## 0.10.0

### Patch Changes

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`24e4dba`](https://github.com/en-dash-consulting/n-dx/commit/24e4dba1b2278c4ed2d6309e7fa6a808c5f0ffb0) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add `@n-dx/lang-python`, the package for the opt-in Python language pack. It is empty for now; the grammar, structure queries and import resolver follow.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`95acf33`](https://github.com/en-dash-consulting/n-dx/commit/95acf3361a0bd1d68cc73054c5d220a9e8d83dd6) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The Python outbound-call rules follow Python's scoping when they decide a receiver is a client: a parameter or any other binding of a module-level client's name inside a function makes the call's receiver unknown rather than `certain`, `global` and `nonlocal` are honoured, lambdas and comprehensions are scopes, and a client bound in an enclosing function is now seen by the functions nested in it.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`2db6705`](https://github.com/en-dash-consulting/n-dx/commit/2db670583b73e1c74c2e662df0d8c24d19bf36b3) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The Python outbound-call and route rules no longer take quadratic time on a name followed by a long run of spaces in an env lookup, or on a route prefix with a long run of `/` followed by another character. Results are unchanged.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`1bb77bf`](https://github.com/en-dash-consulting/n-dx/commit/1bb77bf3a8e6935295bcc59686fe79990f7a2a73) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The Python pack resolves imports: absolute, from-import submodule or attribute, relative, src-layout and namespace-package imports become edges to project files across each project's source roots, so Python files join the import graph and zones, beside TypeScript in a mixed repository. Externals are named `python:<top-level module>`, so npm and PyPI packages of the same name stay apart; stdlib is `python:stdlib:<module>` from a pinned Python 3.13 list, and a third-party module is matched to a declared dependency by PEP 503 name only. A target imported only under `TYPE_CHECKING` is a `type` edge. Without the pack every artifact is unchanged.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`22a8d63`](https://github.com/en-dash-consulting/n-dx/commit/22a8d632eb780c0ba39340970e990d84c934bc39) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The Python pack produces `outboundCalls` through a python-clients framework pack, so a Python repository's outbound calls reach outbound.json: `requests`, `httpx` and `aiohttp` HTTP calls (module functions, sessions and clients, `async with` included), `urllib.request`, gRPC channels, confluent_kafka and kafka-python producers and consumers, pika `basic_publish`/`basic_consume`, Celery `send_task` and `os.environ`/`os.getenv` lookups. Targets are literal, env, `settings.X` config or unknown, and confidence is `certain` for an imported module or a bound client, `likely` only for `basic_publish`, `basic_consume` and `send_task` on an unknown receiver. Without the Python pack, or in a repository without Python, every artifact is unchanged.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`bf141e2`](https://github.com/en-dash-consulting/n-dx/commit/bf141e29a91a42da1b2b6c184c291650f088ef92) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The Python pack reads structure: the pinned tree-sitter-python 0.25.0 grammar, imports as written (relative dots kept, `TYPE_CHECKING` and `ImportError`-guarded imports marked, `from __future__` skipped), classes, functions, methods, decorators, module-level names and literal `__all__`, and calls; dynamic imports are counted in its notices. `ndx sv pack add python` installs it. Its imports are not resolved yet, so Python files still get no edges, and without the pack every artifact is unchanged.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`049159f`](https://github.com/en-dash-consulting/n-dx/commit/049159f68262553326f892a4f72feb618caeca51) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The FastAPI, Flask and Django rules now follow a module that a package's `__init__.py` re-exports under another name when it is the base of a dotted name or a Django `include(module)`. With `from .v1 import routes as endpoints` in `app/api/__init__.py`, `include_router(endpoints.router, prefix="/api")` gives `/api/x`, not `/x`. A name `__init__.py` binds to an object rather than a module is no longer taken as the submodule of the same name.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`086e4b3`](https://github.com/en-dash-consulting/n-dx/commit/086e4b3cc789f0f3dfd20cb03c771980b4adf389) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The FastAPI, Flask and Django rules now follow `from pkg import name` into what `pkg/__init__.py` binds to `name`, so a router or blueprint that `__init__.py` re-exports from `pkg/name.py` gets its mount prefix (`include_router(router, prefix="/api")` gives `/api/x`, not `/x`). The name is taken as the submodule only when `__init__.py` binds nothing by that name.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`1ff9b98`](https://github.com/en-dash-consulting/n-dx/commit/1ff9b984f42eb62d46972f4d0d5d400b581627e5) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The FastAPI, Flask and Django rules no longer follow an imported name that the file binds again at module level after the import (`from .routers import router` then `router = make_other()`): a mount through it is not followed, and a `router.register(…)` on it is not counted as a Django REST framework registration.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`7e3cded`](https://github.com/en-dash-consulting/n-dx/commit/7e3cdedf02eb5ac2ef6daeaa11e02e20ef8c8725) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The Python pack produces `routes` through FastAPI, Flask and Django framework packs, so a Python repository's routes reach components.json `serverRoutes`. FastAPI `include_router`, Flask `register_blueprint` and Django `include` are followed across files through the pack's resolver, which a framework now receives as an optional third argument to `FrameworkPack.read`. A prefix or path that is not a literal is kept as written in `${expression}` form and counted in a notice; Django REST framework router registrations are counted, not expanded. Without the Python pack, or in a repository without Python, every artifact is unchanged. Pairing call captures (lang-runtime's `callSites`, and the new `innermostEach`) is now n log n rather than quadratic in a file's size, so large files no longer take seconds per framework.
- Updated dependencies [[`fe61362`](https://github.com/en-dash-consulting/n-dx/commit/fe613620a2f05fd1ae1d10008ad054d865850ac2), [`ae7a6cf`](https://github.com/en-dash-consulting/n-dx/commit/ae7a6cfea0ecb476b8ff3df58dc2e7c9cec323f4), [`f0547c4`](https://github.com/en-dash-consulting/n-dx/commit/f0547c402f756734ecf85a26365141d6bc806d03), [`02fb706`](https://github.com/en-dash-consulting/n-dx/commit/02fb706ebe718b2feb133cd5c1c9134bcaf24676), [`1c9ca5e`](https://github.com/en-dash-consulting/n-dx/commit/1c9ca5e4cfcc161657a9958887463b2f8cd37a2a), [`f47ebc5`](https://github.com/en-dash-consulting/n-dx/commit/f47ebc52247e319e1f61e6a77b13701da2c06a8e), [`9ff58a3`](https://github.com/en-dash-consulting/n-dx/commit/9ff58a316861865c0cfe0237b95cbca755375f74), [`380dd67`](https://github.com/en-dash-consulting/n-dx/commit/380dd67fce4a3a4dea57b06681fc9ad3842e0e2f), [`295506c`](https://github.com/en-dash-consulting/n-dx/commit/295506cedd33d8d0d7ddaabf9b453b33a5b71413), [`bcb494a`](https://github.com/en-dash-consulting/n-dx/commit/bcb494a54b15ba96c66083129f9191426bcb2b6b), [`ec5f864`](https://github.com/en-dash-consulting/n-dx/commit/ec5f86406c203d43858144c24e0b8f73a96b64f5), [`1bb77bf`](https://github.com/en-dash-consulting/n-dx/commit/1bb77bf3a8e6935295bcc59686fe79990f7a2a73), [`bf141e2`](https://github.com/en-dash-consulting/n-dx/commit/bf141e29a91a42da1b2b6c184c291650f088ef92), [`f901248`](https://github.com/en-dash-consulting/n-dx/commit/f9012480fce7578a73592eeddc371f472026fed6), [`7e3cded`](https://github.com/en-dash-consulting/n-dx/commit/7e3cdedf02eb5ac2ef6daeaa11e02e20ef8c8725), [`8e49fb7`](https://github.com/en-dash-consulting/n-dx/commit/8e49fb7984f76c5efc30a2b0d423e02be55aec92), [`df60182`](https://github.com/en-dash-consulting/n-dx/commit/df601824a2589d91c43f469cdffcf777cfb9270e)]:
  - @n-dx/lang-kit@0.10.0
  - @n-dx/lang-runtime@0.10.0
