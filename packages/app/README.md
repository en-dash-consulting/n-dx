# @n-dx/app

The simplified desktop pages of n-dx, built with Vite, React and Graview. The
package is private. `@n-dx/web` ships what it builds and serves it at `/app/`.

```sh
pnpm --filter @n-dx/app dev        # an invented project, at http://localhost:5720
pnpm --filter @n-dx/app typecheck
pnpm --filter @n-dx/app build      # then build @n-dx/web to serve it
pnpm --filter @n-dx/app test       # reads the built files, so build first
```

Only the frame and Home are drawn so far; the other pages have a title. A built
site has no project's records yet, and says so on Home.

| Path | What is there |
|------|---------------|
| `src/contract.ts` | What the server sends and what can be asked of it |
| `src/domain/` | The kinds of record, the acts, and how usage is counted |
| `src/source/` | Where the records come from |
| `src/ui/` | The window, its parts and the pages |
| `tests/fixtures/state.json` | The invented project |

The rules the pages keep to are in [AGENTS.md](AGENTS.md).
