---
"@n-dx/web": patch
---

Internal: a project's server answers `GET /api/app/state`, which the new desktop pages will read a project from. No page uses it yet.

It holds the project, its parts, what each part does, its rules, and every request with its steps, in plain words. Every open request is sent, with the 200 closed most recently and a count of the older ones. An unchanged project answers 304. A project with no plan, a v1 plan or records that could not be read gets a 200 that says so.
