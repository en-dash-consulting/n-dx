---
"@n-dx/lang-php": patch
---

With the PHP pack, an include whose host variable is set in an `if`/`else` with a fixed fallback in one branch is now counted under `[php-host-include]`, whichever branch holds the fallback.

Before, the last assignment in document order decided, so `if (isset($_SERVER['HTTP_HOST'])) { $host = $_SERVER['HTTP_HOST']; } else { $host = 'localhost'; }` before `include "config/$host.php";` was counted as a generic dynamic include. An assignment in a branch, loop or short-circuit operand the include is not in may not have run, so what the variable held before still counts. A host variable reassigned from something else outside any branch still makes the include a plain dynamic one.
