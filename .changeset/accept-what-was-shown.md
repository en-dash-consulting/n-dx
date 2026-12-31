---
"@n-dx/web": patch
"@n-dx/llm-client": patch
---

Internal: a project's server can record trust and changed settings for exactly what somebody was shown, and the hub can take one waiting run out of its queue.

`POST /api/trust/accept` takes the `digest` that `GET /api/trust` gave. When the settings have another one by now, it answers 409 with the evaluation as it is and records nothing. `GET /api/hench/config/changes` answers the names of the changed files and a `token`, and `POST /api/hench/config/accept` takes that token and refuses when a file changed again. Without a digest or a token both behave as before.

`DELETE /p/<id>/api/hub/queue/<task>` takes one waiting run of that project out of the queue. Another project's run, or none, answers 404.
