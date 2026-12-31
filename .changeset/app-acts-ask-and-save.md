---
"@n-dx/web": patch
"@n-dx/llm-client": patch
"@n-dx/core": patch
---

Internal: a project's server takes `POST /api/app/act/<name>`, with which the new desktop pages will read a typed request and save it. No page uses it yet.

`read` makes one call to the light model, with nothing of the project in reach but the names of its parts, rules and requests. Claude gets no tools. Codex gets none that reads a file or goes to the web: its shell, plugins and the MCP servers in the person's own settings are off for the call. It answers with a draft, one question, an answer, or the request that is the same thing already. When the model fails or answers nonsense, it asks a question instead. `save` adds the draft as one change with its criteria and a task for each step. It can't start a build yet: with `build` it is refused and saves nothing. `agree`, `sort-into` and `build-sooner` edit a request that is in the plan. A write while something else holds the plan answers 409 with a way to try again.

`GET /api/app/state` lists the acts that are possible now in `can`, and lists a request's steps in the order they are built. The new task class `app.read` can be routed with `llm.routes.app.read`, and its spending is counted with the dashboard's.
