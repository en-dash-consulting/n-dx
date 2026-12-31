---
"@n-dx/web": patch
"@n-dx/llm-client": patch
"@n-dx/core": patch
---

Internal: a project's server takes `POST /api/app/act/<name>`, with which the new desktop pages will read a typed request and save it. No page uses it yet.

`read` makes one call to the light model, with nothing of the project in reach but the names of its parts, rules and requests. The call reaches nothing else: tools, MCP servers, hooks and the person's own settings are off, for Claude and for Codex. When Codex can't be kept to that, it is not asked, and the refusal offers to save the words as they are. It answers with a draft, one question, an answer, or the request that is the same thing already. When the model fails or answers nonsense, it asks a question instead. `save` adds the draft as one change with its criteria and a task for each step, or without a draft keeps the words as an idea. Whether a request is a fix or something new is what the model read; when it could not tell, `save` and `sort-into` ask the person. It can't start a build yet: with `build` it is refused and saves nothing. `agree`, `sort-into` and `build-sooner` edit a request that is in the plan. A write while something else holds the plan answers 409 with a way to try again.

`GET /api/app/state` lists the acts that are possible now in `can`, and lists a request's steps in the order they are built. The new task class `app.read` can be routed with `llm.routes.app.read`, and its spending is counted with the dashboard's.
