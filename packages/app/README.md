# @n-dx/app

The simplified desktop pages of n-dx, built with Vite, React and Graview. The
package is private. `@n-dx/web` ships what it builds and serves it at `/app/`.

```sh
pnpm --filter @n-dx/app dev        # an invented project, at http://localhost:5720
pnpm --filter @n-dx/app typecheck
pnpm --filter @n-dx/app build      # then build @n-dx/web to serve it
pnpm --filter @n-dx/app test       # reads the built files, so build first
```

To see the pages over a real project, save what its server answers at
`/api/app/state` and name the file. It holds that project's plan, so never
commit it.

```sh
NDX_APP_STATE=.local_testing/real-state.json pnpm --filter @n-dx/app dev
```

The frame, Home, a request's own page, About and its parts, What changed,
Pending work, the builds with a page for each, Project health, Usage, This computer
and the Guide are drawn so far; asking, answering and a result have a title. A
built site reads the project it is served for and keeps in step with it. That server
can't do any of the acts yet, so a built site draws no button for one; under
`pnpm dev` a fake server does them.

| Path | What is there |
|------|---------------|
| `src/contract.ts` | What the server sends and what can be asked of it |
| `src/domain/` | The kinds of record, and how usage is counted |
| `src/source/` | Where the records come from, and how acts are sent |
| `src/ui/` | The window, its parts and the pages |
| `tests/fake/server.ts` | The server of `pnpm dev` and the tests |
| `tests/fixtures/state.json` | The invented project |

The rules the pages keep to are in [AGENTS.md](AGENTS.md).
