/**
 * Calls in one Python file, resolved through its imports and Python's
 * scopes: the machinery the outbound-call rules (`python-clients.ts`) and the
 * test-behaviour rules (`python-test-behaviors.ts`) share. It reads the
 * `python-clients` query (`queries/python-clients/python-clients.scm`)
 * beside the Python queries' `calls`, `definitions` and `imports`.
 *
 * @module lang-python/python-calls
 */

import { innermostEach, type Capture, type PackSourceFile } from "@n-dx/lang-runtime";
import { dotted, readWebFile, type WebCall, type WebFile } from "./python-web.js";

/** The query both rule sets read, and the prefix of its capture names. */
export const PYTHON_CLIENTS_QUERY = "python-clients";
export const PREFIX = "clients";

const IDENTIFIER = /^[A-Za-z_]\w*$/;
/** How deep a receiver's type is followed (calls on calls, constructors of constructors). */
const MAX_DEPTH = 8;

export const spanKey = (c: Capture): string => `${c.start.line}:${c.start.column}-${c.end.line}:${c.end.column}`;

/** Each node once, in document order. */
export function distinct(captures: readonly Capture[], name: string): Capture[] {
  const seen = new Set<string>();
  return captures.filter((c) => {
    if (c.name !== name || seen.has(spanKey(c))) return false;
    seen.add(spanKey(c));
    return true;
  });
}

/** A file's scopes, keyed by span; "" is the module. */
export interface Scopes {
  /** The innermost scope of each node. */
  scopeOf(nodes: readonly Capture[]): string[];
  /** The scope whose binding a name written in `scope` refers to. */
  resolve(scope: string, name: string): string;
  /** Every node that binds `name` in `scope`, `global` and `nonlocal` followed. */
  bindings(scope: string, name: string): readonly Capture[];
  /** True when `node` is a name an import binds. */
  isImport(node: Capture): boolean;
}

type ScopeKind = "function" | "class" | "comprehension";

/**
 * Python's scopes over one file: a function, lambda, class body or
 * comprehension. A name bound anywhere in a scope is local to all of it,
 * unless the scope declares it `global` (the module's) or `nonlocal` (the
 * nearest enclosing function's that binds it). A name a scope does not bind
 * is looked up in the enclosing functions, then the module; a class body is
 * not enclosing. A walrus target binds outside its comprehensions.
 */
function readScopes(file: PackSourceFile, own: readonly Capture[]): Scopes {
  const kinds = new Map<string, ScopeKind>();
  const nodes: Capture[] = [];
  const addScopes = (captures: readonly Capture[], kind: ScopeKind): void => {
    for (const c of captures) {
      if (kinds.has(spanKey(c))) continue;
      kinds.set(spanKey(c), kind);
      nodes.push(c);
    }
  };
  const definitions = file.captures.definitions ?? [];
  addScopes(distinct(definitions, "function.declaration"), "function");
  addScopes(distinct(definitions, "class.declaration"), "class");
  addScopes(distinct(own, `${PREFIX}.lambda`), "function");
  addScopes(distinct(own, `${PREFIX}.comprehension`), "comprehension");
  const scopeOf = (captured: readonly Capture[]): string[] => innermostEach(nodes, captured).map((s) => (s ? spanKey(s) : ""));
  const parents = new Map(innermostEach(nodes, nodes, true).map((p, i) => [spanKey(nodes[i]!), p ? spanKey(p) : ""]));
  const parent = (scope: string): string => parents.get(scope) ?? "";

  // Names each scope binds or declares, in that scope.
  const local = new Map<string, Map<string, Capture[]>>();
  const declared = new Map<string, Map<string, "global" | "nonlocal">>();
  const bindingNodes = distinct(own, `${PREFIX}.binding`);
  scopeOf(bindingNodes).forEach((scope, i) => addTo(local, scope, bindingNodes[i]!));
  const walruses = distinct(own, `${PREFIX}.walrus`);
  scopeOf(walruses).forEach((scope, i) => {
    let at = scope;
    while (kinds.get(at) === "comprehension") at = parent(at);
    addTo(local, at, walruses[i]!);
  });
  for (const declaration of ["global", "nonlocal"] as const) {
    const names = distinct(own, `${PREFIX}.${declaration}`);
    scopeOf(names).forEach((scope, i) => {
      const map = declared.get(scope) ?? new Map<string, "global" | "nonlocal">();
      declared.set(scope, map);
      map.set(names[i]!.text, declaration);
    });
  }

  /** `written`: the name is written in `scope` itself, so a class body there counts. */
  const resolveFrom = (scope: string, name: string, written: boolean): string => {
    for (let key = scope, first = written; key !== ""; key = parent(key), first = false) {
      if (!first && kinds.get(key) === "class") continue;
      const declaration = declared.get(key)?.get(name);
      if (declaration === "global") return "";
      if (declaration === undefined && local.get(key)?.has(name)) return key;
    }
    return "";
  };

  // Each binding under the scope that owns it.
  const owned = new Map<string, Map<string, Capture[]>>();
  for (const [scope, names] of local) {
    for (const [name, bound] of names) {
      const declaration = declared.get(scope)?.get(name);
      const owner = declaration === "global" ? "" : declaration === "nonlocal" ? resolveFrom(parent(scope), name, false) : scope;
      for (const node of bound) addTo(owned, owner, node);
    }
  }

  const imports = new Set(distinct(own, `${PREFIX}.import`).map(spanKey));
  return {
    scopeOf,
    resolve: (scope, name) => resolveFrom(scope, name, true),
    bindings: (scope, name) => owned.get(scope)?.get(name) ?? [],
    isImport: (node) => imports.has(spanKey(node)),
  };
}

/** Adds a binding node under its scope and name. */
function addTo(map: Map<string, Map<string, Capture[]>>, scope: string, node: Capture): void {
  const names = map.get(scope) ?? new Map<string, Capture[]>();
  map.set(scope, names);
  const list = names.get(node.text);
  if (list) list.push(node);
  else names.set(node.text, [node]);
}

/** What a call or bound name is: the type names a rule set gives its constructors' results. */
export interface ClientTypes {
  /** The type a call of the constructor qualified as `name` makes; undefined when it makes none. */
  constructed(name: string, call: WebCall): string | undefined;
  /** The type `method` returns on a receiver of type `receiver` (a pika connection's `channel()`). */
  returned?(receiver: string, method: string): string | undefined;
}

/** One file's calls, resolved through its imports and Python's scopes; the outbound and test-behaviour rules share it. */
export interface ResolvedCalls {
  readonly web: WebFile;
  readonly scopes: Scopes;
  /** The innermost scope of each of `web.calls`, in the same order. */
  readonly callScopes: readonly string[];
  /** The qualified name `text` is written for in `scope`, through the file's imports; undefined when a scope binds its first name otherwise. */
  qualify(text: string, scope: string): string | undefined;
  /** The type a node is in `scope` under {@link ClientTypes}: a bound name or a constructor call. */
  typeOf(node: Capture, scope: string): string | undefined;
}

/**
 * The resolution the outbound and test-behaviour rules read with, for `types`: each
 * name through the file's imports (aliases included) unless the scope Python
 * resolves it to binds it otherwise, and each receiver bound only to one
 * type's constructor in that scope. Its captures must include the
 * `python-clients` query's.
 */
export function resolvePythonCalls(file: PackSourceFile, types: ClientTypes): ResolvedCalls {
  const own = file.captures[PYTHON_CLIENTS_QUERY] ?? [];
  const web = readWebFile({ path: file.path, captures: { ...file.captures, [PREFIX]: own } }, PREFIX);

  const scopes = readScopes(file, own);
  // The qualified name `text` is written for in `scope`, through the file's imports. A name a
  // function binds other than by import is that function's own, not the module (a parameter,
  // `os = make()`); the module scope keeps `try: import x / except: x = None`.
  const qualify = (text: string, scope: string): string | undefined => {
    const segments = dotted(text).split(".");
    if (!segments.every((s) => IDENTIFIER.test(s))) return undefined;
    const first = segments[0]!;
    const owner = scopes.resolve(scope, first);
    if (owner !== "" && !scopes.bindings(owner, first).every(scopes.isImport)) return undefined;
    const binding = web.bindings.get(first);
    if (!binding) return undefined;
    const base = binding.name === undefined ? binding.module : `${binding.module}.${binding.name}`;
    return [base, ...segments.slice(1)].join(".");
  };
  // Binding nodes assigned a constructor's call, with the scope the call is in.
  const valueScopes = scopes.scopeOf(web.assignments.map((a) => a.value));
  const clientAt = new Map(web.assignments.map((a, i) => [spanKey(a.targetNode), { value: a.value, scope: valueScopes[i]! }]));
  // The client a scope's name is: every binding of it there is to the same client's constructor.
  // Memoised; the entry is unknown while it is being read, so a cycle (`c = c.channel()`) ends.
  const clients = new Map<string, string | undefined>();
  const clientOf = (scope: string, name: string): string | undefined => {
    const key = `${scope}\u0000${name}`;
    if (clients.has(key)) return clients.get(key);
    clients.set(key, undefined);
    let type: string | undefined;
    for (const node of scopes.bindings(scope, name)) {
      const assignment = clientAt.get(spanKey(node));
      const call = assignment && web.callAt(assignment.value);
      const found = call && typeOfCall(call, assignment.scope, 0);
      if (found === undefined || (type !== undefined && found !== type)) {
        type = undefined;
        break;
      }
      type = found;
    }
    clients.set(key, type);
    return type;
  };
  const typeOfCall = (call: WebCall, scope: string, depth: number): string | undefined => {
    if (call.receiverNode !== undefined) {
      const receiver = typeOf(call.receiverNode, scope, depth + 1);
      if (receiver !== undefined) return types.returned?.(receiver, call.callee);
    }
    const name = qualify(call.receiver === undefined ? call.callee : `${call.receiver}.${call.callee}`, scope);
    return name === undefined ? undefined : types.constructed(name, call);
  };
  const typeOf = (node: Capture, scope: string, depth = 0): string | undefined => {
    if (depth > MAX_DEPTH) return undefined;
    if (node.nodeType === "identifier") return clientOf(scopes.resolve(scope, node.text), node.text);
    const call = node.nodeType === "call" ? web.callAt(node) : undefined;
    return call && typeOfCall(call, scope, depth);
  };

  return { web, scopes, callScopes: scopes.scopeOf(web.calls.map((c) => c.invocation)), qualify, typeOf: (node, scope) => typeOf(node, scope) };
}
