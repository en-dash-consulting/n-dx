---
"@n-dx/sourcevision": patch
---

`ndx analyze` now maps C# in `callgraph.json`, so god functions, hub functions and hotspot files are reported on .NET projects.

Methods, constructors, properties, indexers, operators and local functions are listed with the calls they make. A call is placed in a file through the types the C# import graph already resolves: a static `Type.Method()` through the type, an instance `field.Method()` through the type the file declares the field, parameter or local with, and a call on the file's own types to the file itself. A call on a `partial` type, whether `Type.Member()` or a bare `Member()` inside the type, lands in the part that declares the member. As in the JavaScript and TypeScript graph, `new T(…)` is not a call edge. Calls inside interpolated strings are not seen.
