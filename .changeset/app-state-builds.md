---
"@n-dx/web": patch
---

Internal: `GET /api/app/state` also answers with a project's builds: what is building, what is ready to try and what was kept.

Each request says where it is, what went wrong with its last build in one plain sentence, who can check each line of what was agreed, and whether its work is on the project's shared copy. Each step has the stages its build recorded, a log in plain words, its reviewers and what became of each problem they raised. A problem several reviewers raised is sent once. Run records and event streams are read again only when they change.
