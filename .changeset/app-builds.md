---
"@n-dx/web": patch
---

Internal: the early preview at `/app/` can start, stop and carry on a build, and every refusal says what is in the way and what to do about it.

`build-now` builds all steps of a request in order, one at a time, over the same start route as the dashboard. Behind the hub it goes through the hub's limits and its queue, and the request says its place in line. Only one build runs in a folder at a time. A save point is made right before each step starts. `without` holds for the steps of that build and is never saved. Trust and changed settings are never accepted by it, and both are looked at again before each step.

`stop-build` takes a waiting build out of the queue, or ends the run and its AI and then sets aside what the unfinished step did. When that can't be done cleanly, the folder is left as it is, the request says why, and sending `stop-build` again tries once more, also after a restart. Until then a build of that request, or of another one here, is refused with the name of the request whose work it is. When only the person can change what is in the way, such as a file of their own they went on working on, they can also build over it. What the AI had already saved in the project stays there, and the request names it. When that took in files of the person's own that were not saved yet, the request says so and the copy of them is kept. Anything else that changed in the folder during the build, such as a file the person made, is set aside along with the step, and the request names it. Sent right after `build-now`, `stop-build` keeps the build from starting. After a restart of the server a build that still works is known as one, also before it has recorded a run, and the copy is let go of only once the build has ended. `carry-on` goes on at the first unfinished step. `files-back` and `files-fine` settle what becomes of a person's own files that a build changed. `save` with `build` saves first and then builds.

`GET /api/app/state` says when a build waits, was stopped or did not start, and why. A request built from the app is still to be tried once its last step is finished, also when finishing it applied the change.
