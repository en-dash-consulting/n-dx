; Includes and `use` imports, at any depth. Inline HTML (`text`) is never
; captured. A namespace declaration is a symbol (definitions.scm), not an
; import.
;
; Includes: @import.<form> spans the expression; @import.path is its path
; expression as written. `require_once("x.php")` writes its path in
; parentheses: @import.inner_path is the expression inside them, which
; php-imports.ts reports instead.
;
;   include 'a.php';                         @import.include, @import.path "'a.php'"
;   require_once(dirname(__FILE__) . '/b');  @import.require_once, @import.inner_path
;   include $file;                           @import.path "$file"
(include_expression (_) @import.path) @import.include
(include_once_expression (_) @import.path) @import.include_once
(require_expression (_) @import.path) @import.require
(require_once_expression (_) @import.path) @import.require_once

(include_expression (parenthesized_expression (_) @import.inner_path))
(include_once_expression (parenthesized_expression (_) @import.inner_path))
(require_expression (parenthesized_expression (_) @import.inner_path))
(require_once_expression (parenthesized_expression (_) @import.inner_path))

; What an include's path may be built from (php-includes.ts), function
; names in any letter case as PHP reads them:
;
;   define('ROOT', dirname(__FILE__));       @include.define, @include.define_name, @include.define_value
;   const ROOT = __DIR__;                    @include.const, @include.const_name, @include.const_value
;   set_include_path('lib' . PATH_SEPARATOR . get_include_path());
;                                            @include.set, @include.set_path
;   ini_set('include_path', 'lib');          @include.ini, @include.ini_key, @include.ini_value
((function_call_expression
  function: (name) @_define
  arguments: (arguments
    .
    (argument . [(string) (encapsed_string)] @include.define_name)
    .
    (argument (_) @include.define_value .))) @include.define
  (#match? @_define "^[dD][eE][fF][iI][nN][eE]$"))

; File-level `const` only: a class constant is never a global one.
(program
  (const_declaration
    (const_element . (name) @include.const_name (_) @include.const_value .) @include.const))

((function_call_expression
  function: (name) @_set
  arguments: (arguments . (argument (_) @include.set_path .))) @include.set
  (#match? @_set "^[sS][eE][tT]_[iI][nN][cC][lL][uU][dD][eE]_[pP][aA][tT][hH]$"))

((function_call_expression
  function: (name) @_ini
  arguments: (arguments
    .
    (argument . [(string) (encapsed_string)] @include.ini_key)
    .
    (argument (_) @include.ini_value .))) @include.ini
  (#match? @_ini "^[iI][nN][iI]_[sS][eE][tT]$"))

; A path kept in a variable (`$file = 'lib/' . $class . '.php'; require $file;`):
; each assignment to a plain variable whose right-hand side a path can be
; built from (or SQL text read, src/php-sql.ts: heredoc and nowdoc), with its
; operator when compound. Arrays, closures, `new` and
; other values are not captured, so their text (a 5000-line array) is never
; copied; @include.reassigned, the variable alone, marks every assignment so
; one of those still makes the variable's value unknown.
;
;   $file = 'a/' . $c;                       @include.assign, @include.assigned "$file", @include.assign_value
;   $file .= '.php';                         ... and @include.assign_operator ".="
;   $file = array('a');                      @include.reassigned "$file" only
;   $c = array_merge($d, array(…));          @include.reassigned "$c", and the variables passed (below)
;
; A call is kept only when it is one php-includes.ts evaluates or getenv
; (php-outbound.ts): ASSIGNED_CALLS in php-assignments.ts, which
; tests/unit/php-assignments.test.ts holds this list to. A `.=` from any
; other call still appends to what the variable held, which php-outbound.ts,
; php-sql.ts and php-include-notices.ts read, so it keeps its variable alone,
; never its text (php-assignments.ts gives it a stand-in value):
;
;   $u .= http_build_query($p);              @include.appended_call "$u"
(assignment_expression
  left: (variable_name) @include.assigned
  right: [
    (binary_expression) (string) (encapsed_string) (heredoc) (nowdoc)
    (variable_name) (name) (qualified_name) (parenthesized_expression)
    (class_constant_access_expression) (subscript_expression)
  ] @include.assign_value) @include.assign
((assignment_expression
  left: (variable_name) @include.assigned
  right: (function_call_expression function: [(name) (qualified_name)] @_assign_call) @include.assign_value) @include.assign
  (#match? @_assign_call "^\\\\?([dD][iI][rR][nN][aA][mM][eE]|[gG][eE][tT]_[iI][nN][cC][lL][uU][dD][eE]_[pP][aA][tT][hH]|[sS][tT][rR]_[rR][eE][pP][lL][aA][cC][eE]|[sS][tT][rR][tT][oO][lL][oO][wW][eE][rR]|[sS][tT][rR][tT][oO][uU][pP][pP][eE][rR]|[sS][tT][rR][tT][rR]|[lL][tT][rR][iI][mM]|[rR][tT][rR][iI][mM]|[tT][rR][iI][mM]|[gG][eE][tT][eE][nN][vV])$"))
; Any other call is kept when it reads the request's host name, for
; php-include-notices.ts (`$host = preg_replace('/^www\./', '', $_SERVER['HTTP_HOST']);`):
; nothing evaluates it, and a large array rarely holds the host.
((assignment_expression
  left: (variable_name) @include.assigned
  right: (function_call_expression function: _ @_assign_call) @include.assign_value) @include.assign
  (#not-match? @_assign_call "^\\\\?([dD][iI][rR][nN][aA][mM][eE]|[gG][eE][tT]_[iI][nN][cC][lL][uU][dD][eE]_[pP][aA][tT][hH]|[sS][tT][rR]_[rR][eE][pP][lL][aA][cC][eE]|[sS][tT][rR][tT][oO][lL][oO][wW][eE][rR]|[sS][tT][rR][tT][oO][uU][pP][pP][eE][rR]|[sS][tT][rR][tT][rR]|[lL][tT][rR][iI][mM]|[rR][tT][rR][iI][mM]|[tT][rR][iI][mM]|[gG][eE][tT][eE][nN][vV])$")
  (#match? @include.assign_value "\\$_SERVER\\s*\\[\\s*['\"]?(HTTP_HOST|SERVER_NAME)"))
(augmented_assignment_expression
  left: (variable_name) @include.assigned
  operator: _ @include.assign_operator
  right: [
    (binary_expression) (string) (encapsed_string) (heredoc) (nowdoc)
    (variable_name) (name) (qualified_name) (parenthesized_expression)
    (class_constant_access_expression) (subscript_expression)
  ] @include.assign_value) @include.assign
((augmented_assignment_expression
  left: (variable_name) @include.assigned
  operator: _ @include.assign_operator
  right: (function_call_expression function: [(name) (qualified_name)] @_assign_call) @include.assign_value) @include.assign
  (#match? @_assign_call "^\\\\?([dD][iI][rR][nN][aA][mM][eE]|[gG][eE][tT]_[iI][nN][cC][lL][uU][dD][eE]_[pP][aA][tT][hH]|[sS][tT][rR]_[rR][eE][pP][lL][aA][cC][eE]|[sS][tT][rR][tT][oO][lL][oO][wW][eE][rR]|[sS][tT][rR][tT][oO][uU][pP][pP][eE][rR]|[sS][tT][rR][tT][rR]|[lL][tT][rR][iI][mM]|[rR][tT][rR][iI][mM]|[tT][rR][iI][mM]|[gG][eE][tT][eE][nN][vV])$"))
; The same two for a compound assignment: another call reading the host name
; keeps its text, and a `.=` from any other call its variable alone.
((augmented_assignment_expression
  left: (variable_name) @include.assigned
  operator: _ @include.assign_operator
  right: (function_call_expression function: _ @_assign_call) @include.assign_value) @include.assign
  (#not-match? @_assign_call "^\\\\?([dD][iI][rR][nN][aA][mM][eE]|[gG][eE][tT]_[iI][nN][cC][lL][uU][dD][eE]_[pP][aA][tT][hH]|[sS][tT][rR]_[rR][eE][pP][lL][aA][cC][eE]|[sS][tT][rR][tT][oO][lL][oO][wW][eE][rR]|[sS][tT][rR][tT][oO][uU][pP][pP][eE][rR]|[sS][tT][rR][tT][rR]|[lL][tT][rR][iI][mM]|[rR][tT][rR][iI][mM]|[tT][rR][iI][mM]|[gG][eE][tT][eE][nN][vV])$")
  (#match? @include.assign_value "\\$_SERVER\\s*\\[\\s*['\"]?(HTTP_HOST|SERVER_NAME)"))
((augmented_assignment_expression
  left: (variable_name) @include.appended_call
  operator: ".="
  right: (function_call_expression function: _ @_assign_call) @_assign_value)
  (#not-match? @_assign_call "^\\\\?([dD][iI][rR][nN][aA][mM][eE]|[gG][eE][tT]_[iI][nN][cC][lL][uU][dD][eE]_[pP][aA][tT][hH]|[sS][tT][rR]_[rR][eE][pP][lL][aA][cC][eE]|[sS][tT][rR][tT][oO][lL][oO][wW][eE][rR]|[sS][tT][rR][tT][oO][uU][pP][pP][eE][rR]|[sS][tT][rR][tT][rR]|[lL][tT][rR][iI][mM]|[rR][tT][rR][iI][mM]|[tT][rR][iI][mM]|[gG][eE][tT][eE][nN][vV])$")
  (#not-match? @_assign_value "\\$_SERVER\\s*\\[\\s*['\"]?(HTTP_HOST|SERVER_NAME)"))
; The variables an `=` or `.=` from any other call passes it, for
; php-include-notices.ts: a host name passed on (`$conf = sprintf('sites/%s.php',
; $host);`) stays host-based. Each variable passed as an argument, or as an
; argument of a call passed as one, with the assigned variable; never the
; call's text, so the value stays unknown:
;
;   $c = sprintf('%s.php', $h);              @include.call_assigned "$c", @include.call_argument "$h"
;   $c .= f(g($h));                          @include.call_assigned "$c", @include.call_argument "$h"
((assignment_expression
  left: (variable_name) @include.call_assigned
  right: (function_call_expression
    function: _ @_assign_call
    arguments: (arguments (argument [
      (variable_name) @include.call_argument
      (function_call_expression arguments: (arguments (argument (variable_name) @include.call_argument)))
    ]))))
  (#not-match? @_assign_call "^\\\\?([dD][iI][rR][nN][aA][mM][eE]|[gG][eE][tT]_[iI][nN][cC][lL][uU][dD][eE]_[pP][aA][tT][hH]|[sS][tT][rR]_[rR][eE][pP][lL][aA][cC][eE]|[sS][tT][rR][tT][oO][lL][oO][wW][eE][rR]|[sS][tT][rR][tT][oO][uU][pP][pP][eE][rR]|[sS][tT][rR][tT][rR]|[lL][tT][rR][iI][mM]|[rR][tT][rR][iI][mM]|[tT][rR][iI][mM]|[gG][eE][tT][eE][nN][vV])$"))
((augmented_assignment_expression
  left: (variable_name) @include.call_assigned
  operator: ".="
  right: (function_call_expression
    function: _ @_assign_call
    arguments: (arguments (argument [
      (variable_name) @include.call_argument
      (function_call_expression arguments: (arguments (argument (variable_name) @include.call_argument)))
    ]))))
  (#not-match? @_assign_call "^\\\\?([dD][iI][rR][nN][aA][mM][eE]|[gG][eE][tT]_[iI][nN][cC][lL][uU][dD][eE]_[pP][aA][tT][hH]|[sS][tT][rR]_[rR][eE][pP][lL][aA][cC][eE]|[sS][tT][rR][tT][oO][lL][oO][wW][eE][rR]|[sS][tT][rR][tT][oO][uU][pP][pP][eE][rR]|[sS][tT][rR][tT][rR]|[lL][tT][rR][iI][mM]|[rR][tT][rR][iI][mM]|[tT][rR][iI][mM]|[gG][eE][tT][eE][nN][vV])$"))
(assignment_expression left: (variable_name) @include.reassigned)
(augmented_assignment_expression left: (variable_name) @include.reassigned)

; Variables a scope takes from outside it (php-assignments.ts readScopeLinks):
; each `global` variable, a closure's `use` list and an arrow function's
; parameters (it takes every other variable from the enclosing scope). Never
; a body, so no long text is copied.
;
;   global $host;                            @include.global "$host"
;   function () use ($host) { … }            @include.closure_use "use ($host)"
;   fn($x) => …                              @include.arrow_parameters "($x)"
(global_declaration (variable_name) @include.global)
(anonymous_function (anonymous_function_use_clause) @include.closure_use)
(arrow_function parameters: (formal_parameters) @include.arrow_parameters)

; Autoloaders (php-autoloaders.ts): `spl_autoload_register()` and the
; callback it is given first, and the first parameter of every function,
; method, closure and arrow function, which is the class name when PHP calls
; one as an autoloader (a function named `__autoload`, or a registered one).
;
;   spl_autoload_register(function ($class) { … });  @autoload.register, @autoload.callback, @autoload.parameter "$class"
;   spl_autoload_register(array('Loader', 'load'));  @autoload.register, @autoload.callback
;   function __autoload($name) { … }                 @autoload.parameter "$name"
((function_call_expression
  function: (name) @_register
  arguments: (arguments)) @autoload.register
  (#match? @_register "^[sS][pP][lL]_[aA][uU][tT][oO][lL][oO][aA][dD]_[rR][eE][gG][iI][sS][tT][eE][rR]$"))

((function_call_expression
  function: (name) @_register
  arguments: (arguments . (argument (_) @autoload.callback)))
  (#match? @_register "^[sS][pP][lL]_[aA][uU][tT][oO][lL][oO][aA][dD]_[rR][eE][gG][iI][sS][tT][eE][rR]$"))

(function_definition
  parameters: (formal_parameters . (simple_parameter name: (variable_name) @autoload.parameter)))
(method_declaration
  parameters: (formal_parameters . (simple_parameter name: (variable_name) @autoload.parameter)))
(anonymous_function
  parameters: (formal_parameters . (simple_parameter name: (variable_name) @autoload.parameter)))
(arrow_function
  parameters: (formal_parameters . (simple_parameter name: (variable_name) @autoload.parameter)))

; `use` imports. @use.declaration spans the statement; each @use.clause is
; one imported name, with @use.name its name as written and @use.alias the
; `as` name. A group use (`use A\{B, C as D}`) has @use.prefix, its shared
; prefix. @use.type is the `function` or `const` keyword, on the statement
; (`use function A\f;`, `use const A\{X, Y};`) or on one clause of a group
; (`use A\{B, function f}`). A trait `use` inside a class body is another
; node (use_declaration) and is not captured.
(namespace_use_declaration) @use.declaration

(namespace_use_declaration
  (namespace_use_clause) @use.clause)

(namespace_use_declaration
  (namespace_name) @use.prefix
  body: (namespace_use_group
    (namespace_use_clause) @use.clause))

(namespace_use_clause
  .
  [(name) (qualified_name)] @use.name)

(namespace_use_clause
  alias: (name) @use.alias)

(namespace_use_declaration
  type: _ @use.type)

(namespace_use_clause
  type: _ @use.type)
