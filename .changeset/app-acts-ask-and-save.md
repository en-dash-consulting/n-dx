---
"@n-dx/web": patch
"@n-dx/llm-client": patch
"@n-dx/core": patch
---

Internal: a project's server takes `POST /api/app/act/<name>`. The early preview at `/app/` uses it to read a typed request and save it.

`read` makes one call to the light model, with nothing of the project in reach but the names of its parts, rules and requests. The call reaches nothing else: tools, MCP servers, hooks, reports and the person's own settings are off, for Claude and for Codex, only the environment variables a call needs are handed on, and a file or a skill named in the words is not sent along. Claude Code still adds the email address of whoever is signed in, which can't be turned off. When the AI can't be kept to that, for example because its settings name a gateway or a company adds its own, it is not asked, and the refusal offers to save the words as they are. It answers with a draft, one question, an answer, or the request that is the same thing already. When the model fails or answers nonsense, it asks a question instead. After two answers it asks nothing more: it drafts its best guess and says in one sentence what it took for granted. Somebody who says it is something else, or something to build, is taken at their word. `save` adds the draft as one change with its criteria and a task for each step, or without a draft keeps the words as an idea. Whether a request is a fix or something new is what the model read; when it could not tell, `save` and `sort-into` ask the person. A fix goes on what it fixes, and `sort-into` asks which when that is not clear. Saving the same thing twice within a minute keeps one. It can't start a build yet: with `build` it is refused and saves nothing. `agree`, `sort-into` and `build-sooner` edit a request that is in the plan. An answer sent to `agree` with its question is saved only while that question is the open one. A write while something else holds the plan answers 409 with a way to try again.

`GET /api/app/state` lists the acts that are possible now in `can`, and lists a request's steps in the order they are built. It also says which AI the project builds with (`builds-with`) and which one ran each build (`run-by`), and an AI is no longer shown as stopped once it has worked again. The new task class `app.read` can be routed with `llm.routes.app.read`, and its spending is counted with the dashboard's.

A Codex call that is stopped, or reaches its time limit, now ends within a few seconds even when Codex ignores the first request to stop, and when a script such as npm's started it.
