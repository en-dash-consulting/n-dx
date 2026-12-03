---
"@n-dx/lang-php": patch
---

With the PHP pack, an include that reads the host variable through `global $host`, a closure's `use ($host)` or an arrow function is now counted under `[php-host-include]`.

Before, only an assignment in the include's own function counted, so the common legacy pattern `$host = $_SERVER['HTTP_HOST']; function cfg() { global $host; include "config/$host.php"; }` was counted as a generic dynamic include. `global` takes the file's variable as last assigned in the file, since PHP binds it when the function runs; `use` and an arrow function take the enclosing scope's variable where the closure is written, and an arrow function's own parameter still shadows it. A function that neither declares the variable `global` nor assigns it is unchanged.
