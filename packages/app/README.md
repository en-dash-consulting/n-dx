# @n-dx/app

The simplified desktop pages of n-dx, built with Vite, React and Graview. The
package is private. `@n-dx/web` ships what it builds and serves it at `/app/`.

```sh
pnpm --filter @n-dx/app dev        # an invented project, at http://localhost:5720
pnpm --filter @n-dx/app typecheck
pnpm --filter @n-dx/app build      # then build @n-dx/web to serve it
pnpm --filter @n-dx/app test       # reads the built files, so build first
pnpm --filter @n-dx/app browser    # opens the built pages in a browser, so build first
```

`browser` opens every drawn page over the invented project in Chromium, at
1360x900 and 930x700, dark and light, and walks through them by keyboard. It
fails on an error, a failed request, sideways scrolling, anything but one `main`
and one `h1`, an axe-core violation, a control Tab never reaches and an empty
page. It starts Playwright's own Chromium
(`pnpm --filter @n-dx/app exec playwright install chromium`), or the browser
`NDX_APP_BROWSER` names by its path, and never downloads one. With `--list` it
only asks for every page and its files, without a browser. A new page goes in
`scripts/browser/pages.ts`; a test fails until it is there.

To see the pages over a real project, save what its server answers at
`/api/app/state` and name the file. It holds that project's plan, so never
commit it.

```sh
NDX_APP_STATE=.local_testing/real-state.json pnpm --filter @n-dx/app dev
```

The frame, Home, asking and answering, a request's own page, About and its parts,
What changed, Pending work, the builds and the results with a page for each, Project
health, Usage, This computer, the Guide and what a project may do are drawn. A built
site reads the project it is served for and keeps in step with it. That server can
read what was typed, save it, agree on it, sort it and move it up, and start and stop
the project's own app. A built site draws no button for any other act; under `pnpm dev`
a fake server does them all.
What it reads goes by the words (`tests/fake/asking.ts`).

| Path | What is there |
|------|---------------|
| `src/contract.ts` | What the server sends and what can be asked of it |
| `src/domain/` | The kinds of record, and how usage is counted |
| `src/source/` | Where the records come from, and how acts are sent |
| `src/ui/` | The window, its parts and the pages |
| `scripts/browser/` | The check that opens the built pages in a browser |
| `tests/fake/server.ts` | The server of `pnpm dev`, the tests and that check |
| `tests/fixtures/state.json` | The invented project |

The rules the pages keep to are in [AGENTS.md](AGENTS.md).
