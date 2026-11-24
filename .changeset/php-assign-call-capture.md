---
"@n-dx/lang-php": patch
---

With the PHP pack, `ndx analyze` no longer copies a large array or closure passed to a call in an assignment (`$config = array_merge($defaults, array(…));`).

The pack now keeps the text of an assignment from a call only for the calls its include evaluator computes (`dirname`, `str_replace`, `strtr`, `strtolower`, `strtoupper`, `trim`, `ltrim`, `rtrim`, `get_include_path`) and `getenv`; any other call leaves the variable's value unknown, as an array or closure already did. Include, autoloader and outbound results are unchanged for those calls. A host name passed through another call before an include (`$host = preg_replace('/^www\./', '', $_SERVER['HTTP_HOST'])`) is no longer followed into `[php-host-include]`.
