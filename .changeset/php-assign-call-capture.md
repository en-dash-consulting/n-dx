---
"@n-dx/lang-php": patch
---

With the PHP pack, `ndx analyze` no longer copies a large array or closure passed to a call in an assignment (`$config = array_merge($defaults, array(…));`).

The pack now keeps the text of an assignment from a call only for the calls its include evaluator computes (`dirname`, `str_replace`, `strtr`, `strtolower`, `strtoupper`, `trim`, `ltrim`, `rtrim`, `get_include_path`) and `getenv`, or when the call's text reads `$_SERVER['HTTP_HOST']` or `['SERVER_NAME']`, so `$host = preg_replace('/^www\./', '', $_SERVER['HTTP_HOST'])` before an include still counts under `[php-host-include]`. A plain `=` from any other call leaves the variable's value unknown, as an array or closure already did. A `.=` from any other call still appends an unknown part without copying the call: `$url = 'https://api.example.com/v2/orders?'; $url .= http_build_query($params);` keeps its outbound target, `$sql .= implode(' AND ', $conds)` keeps the tables named before it, and a host-based path stays host-based.

A host name passed to any other call also stays host-based, for `[php-host-include]` and the tenant config sources: after `$host = $_SERVER['HTTP_HOST'];`, both `$conf = sprintf('sites/%s.php', $host); include $conf;` and `$tenant = normalize_tenant($host); include "config/$tenant.php";` count, as does a host variable taken through `global`, a closure's `use` or an arrow function. The pack keeps only the names of the variables passed to such a call, or to a call passed to it, never the call's text. A call passed only variables that hold no host name still leaves its value unknown.
