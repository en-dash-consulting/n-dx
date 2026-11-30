/**
 * C# functions and calls for the call graph.
 *
 * Like the import resolver (`csharp-imports.ts`), this is a lexer pass, not a
 * compiler: the source is blanked of comments and strings, split into tokens,
 * and walked with a brace stack that knows which `{` opens a namespace, a
 * type, a function body or a plain block.
 *
 *   - **Functions**: methods, constructors (`constructor`, as in JS/TS),
 *     finalizers, operators, properties and indexers (one function for all of
 *     their accessors), and local functions (qualified by the function they
 *     sit in). Expression bodies (`=> …;`) count as bodies. A member is
 *     `isExported` when it is `public` or declared in an interface.
 *   - **Calls**: `Name(…)` and `receiver.Name(…)`, generic arguments
 *     dropped, attributed to the innermost enclosing function, or `<module>`
 *     outside any (top-level statements, field initializers). `new T(…)` is a
 *     constructor call and, as in the JS/TS graph, not a call edge.
 *
 * {@link resolveCSharpCallee} places a call in a file through the C# import
 * edges, whose symbols are the type names `csharp-imports.ts` resolved: a
 * static `Type.Method()` resolves through the type's name, an instance
 * `field.Method()` through the type the file declares the field, parameter or
 * local with, and a call on the file's own types to the file itself.
 */

import type { CallType, FunctionNode } from "../schema/index.js";
import { CSHARP_KEYWORDS, stripCSharpCommentsAndStrings } from "./csharp-imports.js";

export interface CSharpRawCall {
  caller: string;
  callee: string;
  type: CallType;
  line: number;
  column: number;
  /** Short name of the innermost type the call sits in; absent outside any type. */
  ownerType?: string;
}

export interface CSharpCallFacts {
  functions: FunctionNode[];
  calls: CSharpRawCall[];
  /**
   * Declared type of each field, property, parameter and local the file
   * declares with one type only (its last name segment, generic arguments
   * dropped); a name declared with two different types is left out.
   */
  receiverTypes: Map<string, string>;
}

// ── Tokens ──────────────────────────────────────────────────────────────────

interface Token {
  text: string;
  pos: number;
}

const WORD = /@?[\p{L}_][\p{L}\p{N}_]*|[0-9][\p{L}\p{N}_]*(?:\.[0-9][\p{L}\p{N}_]*)?/uy;
const IDENT_START = /^[\p{L}_]/u;
const PAIRS = new Set(["=>", "::", "??", "?."]);

const isIdent = (text: string | undefined): text is string => text !== undefined && IDENT_START.test(text);

/** Tokens of blanked code: identifiers (no `@`), multi-char `=> :: ?? ?.`, single characters. Numbers and preprocessor lines are dropped. */
function tokenize(code: string): Token[] {
  const tokens: Token[] = [];
  let lineStart = true;
  for (let i = 0; i < code.length; ) {
    const c = code[i];
    if (c === "\n") {
      lineStart = true;
      i++;
      continue;
    }
    if (c === " " || c === "\t" || c === "\r" || c === "\f" || c === "\v") {
      i++;
      continue;
    }
    if (c === "#" && lineStart) {
      const eol = code.indexOf("\n", i);
      i = eol === -1 ? code.length : eol;
      continue;
    }
    lineStart = false;
    WORD.lastIndex = i;
    const word = WORD.exec(code);
    if (word) {
      if (!(c >= "0" && c <= "9")) tokens.push({ text: word[0].replace(/^@/, ""), pos: i });
      i += word[0].length;
      continue;
    }
    const pair = code.slice(i, i + 2);
    if (PAIRS.has(pair)) {
      tokens.push({ text: pair, pos: i });
      i += 2;
      continue;
    }
    tokens.push({ text: c, pos: i });
    i++;
  }
  return tokens;
}

// ── Declarations ────────────────────────────────────────────────────────────

/** Keywords that may stand right before a member or local function name: types and modifiers. */
const DECLARATION_KEYWORDS: ReadonlySet<string> = new Set([
  "void", "bool", "byte", "char", "decimal", "double", "float", "int", "long", "object",
  "sbyte", "short", "string", "uint", "ulong", "ushort", "dynamic",
  "public", "private", "protected", "internal", "static", "virtual", "override",
  "abstract", "sealed", "async", "extern", "unsafe", "readonly", "partial", "volatile",
]);

/** Contextual words (not in {@link CSHARP_KEYWORDS}) that precede an expression, never a declared name. */
const EXPRESSION_WORDS: ReadonlySet<string> = new Set([
  "from", "select", "let", "orderby", "group", "by", "into", "join", "on", "equals",
  "ascending", "descending", "and", "or", "not",
]);

/** Words a pattern follows, never a call: `is Point(…)`, `case Point(…):`, `not Point(…)`. */
const PATTERN_WORDS: ReadonlySet<string> = new Set(["is", "case", "not", "and", "or"]);

/**
 * Tokens that open a switch-expression arm: `Name(…) =>` after one is a
 * positional pattern. After anything else (`when`, `&&`, `!`) the `=>` ends a
 * guard, and `Name(…)` is a call in it.
 */
const ARM_START: ReadonlySet<string> = new Set(["{", ",", "("]);

/** Tokens that may follow a declared type and name: the name is a field, parameter or local. */
const AFTER_DECLARED_NAME: ReadonlySet<string> = new Set([";", "=", ",", ")", "{", "=>", "in"]);

/** Could `prev` (the token before a name) end a return type or a modifier list? */
function endsTypeOrModifiers(prev: string | undefined): boolean {
  if (prev === ">" || prev === "]" || prev === ")" || prev === "?") return true;
  if (!isIdent(prev)) return false;
  if (CSHARP_KEYWORDS.has(prev)) return DECLARATION_KEYWORDS.has(prev);
  return !EXPRESSION_WORDS.has(prev);
}

type Frame =
  | { kind: "type"; name: string; short: string; isInterface: boolean }
  | { kind: "function"; fn: FunctionNode; expression: boolean }
  | { kind: "block" };

// ── Extraction ──────────────────────────────────────────────────────────────

/** Functions, calls and receiver types of one C# file. */
export function extractCSharpCalls(src: string, filePath: string): CSharpCallFacts {
  const code = stripCSharpCommentsAndStrings(src);
  const toks = tokenize(code);
  const at = (k: number): string | undefined => (k >= 0 && k < toks.length ? toks[k].text : undefined);

  const lineStarts = [0];
  for (let k = 0; k < code.length; k++) if (code[k] === "\n") lineStarts.push(k + 1);
  const position = (pos: number) => {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= pos) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, column: pos - lineStarts[lo] };
  };

  // Index of the token closing each `(` and `[`, and opening each `)` and
  // `]`, matched in one pass.
  const closer = new Map<number, number>();
  const opener = new Map<number, number>();
  const opened: Record<string, number[]> = { "(": [], "[": [] };
  for (let k = 0; k < toks.length; k++) {
    const t = toks[k].text;
    if (t === "(" || t === "[") opened[t].push(k);
    else if (t === ")" || t === "]") {
      const from = opened[t === ")" ? "(" : "["].pop();
      if (from !== undefined) {
        closer.set(from, k);
        opener.set(k, from);
      }
    }
  }
  /** Index of the token closing the bracket opened at `k`, or -1. */
  const closing = (k: number): number => closer.get(k) ?? -1;

  /** Can `t` sit inside a generic argument list? */
  const inGenerics = (t: string): boolean =>
    isIdent(t) || t === "," || t === "." || t === "?" || t === "[" || t === "]" || t === "(" || t === ")" || t === "::" || t === "*";

  /** Index after a generic argument list opened at `k`, or -1 when `<` is a comparison. */
  const afterGenerics = (k: number): number => {
    let depth = 0;
    for (let m = k; m < toks.length && m < k + 128; m++) {
      const t = toks[m].text;
      if (t === "<") depth++;
      else if (t === ">") {
        if (--depth === 0) return m + 1;
      } else if (!inGenerics(t)) {
        return -1;
      }
    }
    return -1;
  };

  /** Index of the `<` opening a generic argument list closed at `k`, or -1 when none does. */
  const genericsOpening = (k: number): number => {
    let depth = 0;
    for (let m = k; m >= 0 && m > k - 128; m--) {
      const t = toks[m].text;
      if (t === ">") depth++;
      else if (t === "<") {
        if (--depth === 0) return isIdent(at(m - 1)) ? m : -1;
      } else if (!inGenerics(t)) {
        return -1;
      }
    }
    return -1;
  };

  /**
   * The name at `i` with its receiver chain (`a.b.Name`, `a?.Name`,
   * `a!.Name`, `Outer<T>.Name`, generic arguments dropped); for a member, an
   * explicit interface implementation (`IDisposable.Dispose`,
   * `IEnumerable<T>.GetEnumerator`). `start` is the chain's first token;
   * `partial` when the chain starts at something other than a name
   * (`Make().Run`, `items[0].Run`).
   */
  const chainAt = (i: number) => {
    const parts = [toks[i].text];
    let start = i;
    let partial = false;
    for (;;) {
      const dot = at(start - 1);
      if (dot !== "." && dot !== "?." && dot !== "::") break;
      let r = start - 2;
      if (at(r) === "!") r--;
      if (at(r) === ">") {
        const lt = genericsOpening(r);
        if (lt !== -1) r = lt - 1;
      }
      const head = at(r);
      if (!isIdent(head)) {
        partial = true;
        break;
      }
      parts.unshift(head);
      start = r;
    }
    return { parts, start, partial };
  };

  /**
   * Is there an `=` between the statement start and token `k`? Then the name
   * at `k` sits in an initializer (`Func<int, int> f = flag ? x => …`), not
   * in a member's declaration. Attribute and parameter brackets are stepped
   * over, so `[Display(Name = "…")]` does not count.
   */
  const assignedBefore = (k: number): boolean => {
    for (let m = k - 1; m >= 0; m--) {
      const t = toks[m].text;
      if (t === ";" || t === "{" || t === "}") return false;
      if (t === "=") return true;
      if (t === ")" || t === "]") m = opener.get(m) ?? m;
    }
    return false;
  };

  const functions: FunctionNode[] = [];
  const calls: CSharpRawCall[] = [];
  const declared = new Map<string, string | null>();
  const stack: Frame[] = [];
  let pendingType: Frame | null = null;
  // A declared function whose body (`{` or `=>`) has not started yet, and the
  // parentheses opened since (a constructor initializer's, a `new()` constraint's).
  let pendingFn: FunctionNode | null = null;
  let pendingParens = 0;

  const top = () => stack[stack.length - 1];
  const enclosingType = () => {
    for (let k = stack.length - 1; k >= 0; k--) {
      const f = stack[k];
      if (f.kind === "type") return f;
    }
    return undefined;
  };
  /** The innermost function the current token sits in, inside its type. */
  const enclosingFunction = (): FunctionNode | undefined => {
    if (pendingFn) return pendingFn;
    for (let k = stack.length - 1; k >= 0; k--) {
      const f = stack[k];
      if (f.kind === "function") return f.fn;
      if (f.kind === "type") return undefined;
    }
    return undefined;
  };

  const declareReceiver = (name: string, type: string) => {
    const seen = declared.get(name);
    if (seen === undefined) declared.set(name, type);
    else if (seen !== type) declared.set(name, null);
  };
  /**
   * `Type name` (or `Type? name`, `Type<Arg> name`) at token `k`, followed by
   * `;`, `=`, `,`, `)`, … declares a field, property, parameter or local of
   * that type.
   */
  const noteDeclaredName = (k: number) => {
    const type = at(k);
    if (!isIdent(type) || CSHARP_KEYWORDS.has(type) || EXPRESSION_WORDS.has(type)) return;
    let afterType = k + 1;
    if (at(afterType) === "<") {
      afterType = afterGenerics(afterType);
      if (afterType === -1) return;
    }
    const nameAt = at(afterType) === "?" ? afterType + 1 : afterType;
    const name = at(nameAt);
    if (isIdent(name) && !CSHARP_KEYWORDS.has(name) && AFTER_DECLARED_NAME.has(at(nameAt + 1) ?? "")) {
      declareReceiver(name, type);
    }
  };

  /** Record a member (`member`) or local function named `name` at token `nameIdx`, or undefined for a delegate type. */
  const declare = (name: string, nameIdx: number, member: boolean): FunctionNode | undefined => {
    const type = enclosingType();
    let isExported = false;
    if (member) {
      for (let k = nameIdx - 1; k >= 0; k--) {
        const t = at(k);
        if (t === ";" || t === "{" || t === "}") break;
        if (t === "delegate") return undefined;
        if (t === "public") isExported = true;
      }
      if (type?.kind === "type" && type.isInterface) isExported = true;
    }
    const outer = member ? undefined : enclosingFunction();
    const context = member ? type?.name : outer?.qualifiedName;
    const { line, column } = position(toks[nameIdx].pos);
    const fn: FunctionNode = {
      file: filePath,
      name,
      line,
      column,
      qualifiedName: context ? `${context}.${name}` : name,
      isExported,
    };
    functions.push(fn);
    return fn;
  };

  const startBody = (fn: FunctionNode | undefined) => {
    pendingFn = fn ?? null;
    pendingParens = 0;
  };

  for (let i = 0; i < toks.length; i++) {
    const t = toks[i].text;

    if (t === "{") {
      if (pendingType) {
        stack.push(pendingType);
        pendingType = null;
      } else if (pendingFn && pendingParens === 0) {
        stack.push({ kind: "function", fn: pendingFn, expression: false });
        pendingFn = null;
      } else {
        stack.push({ kind: "block" });
      }
      continue;
    }
    if (t === "}") {
      // An expression body the `}` cuts short (malformed code) ends with it.
      for (let f = top(); f?.kind === "function" && f.expression; f = top()) stack.pop();
      stack.pop();
      continue;
    }
    if (t === ";") {
      pendingType = null;
      if (pendingFn && pendingParens === 0) pendingFn = null; // a declaration without a body
      const f = top();
      if (f?.kind === "function" && f.expression) stack.pop();
      continue;
    }
    if (t === "=>" && pendingFn && pendingParens === 0) {
      stack.push({ kind: "function", fn: pendingFn, expression: true });
      pendingFn = null;
      continue;
    }
    if (pendingFn) {
      if (t === "(") pendingParens++;
      else if (t === ")") pendingParens--;
    }

    if (t === "namespace") {
      let m = i + 1;
      while (m < toks.length && at(m) !== "{" && at(m) !== ";") m++;
      i = m - 1;
      continue;
    }
    if (t === "class" || t === "struct" || t === "interface" || t === "enum" || t === "record") {
      let k = i + 1;
      if (t === "record" && (at(k) === "class" || at(k) === "struct")) k++;
      const name = at(k);
      if (isIdent(name) && !CSHARP_KEYWORDS.has(name)) {
        const outer = enclosingType();
        pendingType = {
          kind: "type",
          name: outer ? `${outer.name}.${name}` : name,
          short: name,
          isInterface: t === "interface",
        };
        // The header (type parameters, primary constructor, bases,
        // constraints) declares nothing the call graph keeps.
        let m = k + 1;
        while (m < toks.length && at(m) !== "{" && at(m) !== ";") m++;
        i = m - 1;
        continue;
      }
    }

    const member = top()?.kind === "type" && !pendingFn;

    if (member) {
      if (t === "[") {
        const close = closing(i); // attributes, array brackets
        if (close !== -1) i = close;
        continue;
      }
      if (t === "this" && at(i + 1) === "[") {
        const close = closing(i + 1);
        if (close !== -1 && (at(close + 1) === "{" || at(close + 1) === "=>")) {
          startBody(declare("this[]", i, true));
          i = close;
        }
        continue;
      }
      if (t === "operator") {
        let open = i + 1;
        while (open < toks.length && open < i + 8 && at(open) !== "(") open++;
        const close = at(open) === "(" ? closing(open) : -1;
        if (close !== -1) {
          const symbol = toks.slice(i + 1, open).map((x) => x.text).join(isIdent(at(i + 1)) ? " " : "");
          startBody(declare(`operator ${symbol}`.trimEnd(), i, true));
          i = close;
        }
        continue;
      }
    }

    // `var name = new Type(…)`: the local's type is the constructed one.
    if (t === "var" && isIdent(at(i + 1)) && at(i + 2) === "=" && at(i + 3) === "new" && isIdent(at(i + 4))) {
      let k = i + 4;
      while ((at(k + 1) === "." || at(k + 1) === "::") && isIdent(at(k + 2))) k += 2;
      declareReceiver(at(i + 1)!, at(k)!);
      continue;
    }

    if (!isIdent(t) || CSHARP_KEYWORDS.has(t)) continue;

    let open = i + 1;
    if (at(open) === "<") {
      const after = afterGenerics(open);
      if (after !== -1 && at(after) === "(") open = after;
    }
    const next = at(open);

    if (next === "(") {
      const close = closing(open);
      const follow = close === -1 ? undefined : at(close + 1);

      const { parts, start, partial } = chainAt(i);
      const prev = at(start - 1);

      const isDeclaration =
        follow !== undefined &&
        !partial &&
        (member
          ? (follow === "{" || follow === "=>" || follow === "where" || follow === ":" || follow === ";") &&
            (prev === undefined || prev === "{" || prev === "}" || prev === ";" || prev === "~" ||
              (endsTypeOrModifiers(prev) && !(prev === "?" && follow === ":")))
          : (follow === "{" || follow === "=>" || follow === "where") && parts.length === 1 && endsTypeOrModifiers(prev) && prev !== "?");

      if (isDeclaration) {
        const type = enclosingType();
        const name = member && type?.kind === "type" && t === type.short && parts.length === 1
          ? (prev === "~" ? `~${t}` : "constructor")
          : t;
        const fn = declare(name, i, member);
        if (fn) startBody(fn);
        for (let k = open + 1; k < close; k++) noteDeclaredName(k);
        i = close; // the parameter list
        continue;
      }
      // A constructor call; a positional pattern.
      if (prev === "new" || PATTERN_WORDS.has(prev ?? "") || (follow === "=>" && (prev === undefined || ARM_START.has(prev)))) continue;

      const { line, column } = position(toks[i].pos);
      const owner = enclosingType();
      calls.push({
        caller: enclosingFunction()?.qualifiedName ?? "<module>",
        callee: parts.join("."),
        type: parts.length === 1 ? (partial ? "method" : "direct") : parts.length === 2 ? "method" : "property-chain",
        line,
        column,
        ...(owner?.kind === "type" ? { ownerType: owner.short } : {}),
      });
      continue;
    }

    // `Type Name {` / `Type Name =>` in a type body: a property or event, its
    // type maybe nullable (`Customer? Name`), maybe an explicit interface
    // implementation (`int IFoo<int>.Value`).
    if (member && (next === "{" || next === "=>")) {
      const { start, partial } = chainAt(i);
      if (!partial && endsTypeOrModifiers(at(start - 1)) && !assignedBefore(start)) {
        startBody(declare(t, i, true));
        continue;
      }
    }

    noteDeclaredName(i);
  }

  const receiverTypes = new Map<string, string>();
  for (const [name, type] of declared) if (type !== null) receiverTypes.set(name, type);
  return { functions, calls, receiverTypes };
}

// ── Resolution ──────────────────────────────────────────────────────────────

/** What a file's functions declare: bare names, and `Type.name` for each member. */
interface Declared {
  names: Set<string>;
  members: Set<string>;
}

/**
 * Built once per file and reused for every call in it: scanning the
 * functions for each call is quadratic, and a large generated file holds
 * thousands of both.
 */
const declaredByFacts = new WeakMap<CSharpCallFacts, Declared>();

/** `Type.name` of a member function: the last two segments of its qualified name. */
function memberKey(fn: FunctionNode): string | undefined {
  const segments = fn.qualifiedName.split(".");
  return segments.length >= 2 ? segments.slice(-2).join(".") : undefined;
}

function declaredIn(facts: CSharpCallFacts): Declared {
  let declared = declaredByFacts.get(facts);
  if (!declared) {
    declared = { names: new Set(), members: new Set() };
    for (const f of facts.functions) {
      declared.names.add(f.name);
      const key = memberKey(f);
      if (key) declared.members.add(key);
    }
    declaredByFacts.set(facts, declared);
  }
  return declared;
}

/**
 * `Type.name` of every member each C# file declares, for telling apart the
 * files one type name maps to (see {@link resolveCSharpCallee}).
 */
export function csharpMembersByFile(functions: readonly FunctionNode[]): Map<string, Set<string>> {
  const byFile = new Map<string, Set<string>>();
  for (const fn of functions) {
    const key = memberKey(fn);
    if (!key) continue;
    let members = byFile.get(fn.file);
    if (!members) byFile.set(fn.file, (members = new Set()));
    members.add(key);
  }
  return byFile;
}

/**
 * The file a call lands in, or null when it cannot be told. `importedSymbols`
 * maps each type name this file's C# import edges carry to every file that
 * declares it (more than one for a `partial` type, or for one short name in
 * two namespaces). `membersByFile` ({@link csharpMembersByFile}) tells those
 * apart by the member each declares.
 *
 *   - `Name()` and `this.Name()`: this file, when it declares a function
 *     `Name`; else, for a call inside a `partial` type, the other part
 *     declaring `Type.Name` (`call.ownerType`).
 *   - A call on a call's result or an element (`Make().Run()`,
 *     `items[0].Run()`, typed `method` with a one-part callee): null, since
 *     the receiver's type is not known.
 *   - `Type.Name()`: this file when it declares `Type.Name`, else the file
 *     declaring `Type` — of several, the one declaring `Type.Name`.
 *   - `receiver.Name()`: the same, through the receiver's declared type.
 *
 * A receiver's type is known only from this file's declarations, so a call
 * through an inherited member or another file's property stays unresolved,
 * as does a type several files declare when none of them declares the member.
 */
export function resolveCSharpCallee(
  call: { callee: string; type?: CallType; ownerType?: string },
  filePath: string,
  facts: CSharpCallFacts,
  importedSymbols: ReadonlyMap<string, readonly string[]> | undefined,
  membersByFile?: ReadonlyMap<string, ReadonlySet<string>>,
): string | null {
  const parts = call.callee.split(".");
  const name = parts[parts.length - 1];
  const declared = declaredIn(facts);
  const declaresHere = (type?: string) =>
    type === undefined ? declared.names.has(name) : declared.members.has(`${type}.${name}`);

  if (parts.length === 1 && call.type === "method") return null;
  /** Of the files declaring `type`, the one declaring `type.name`. */
  const partDeclaring = (type: string, declaring: readonly string[]) => {
    const member = `${type}.${name}`;
    return declaring.find((file) => membersByFile?.get(file)?.has(member));
  };

  if (parts.length === 1 || (parts.length === 2 && parts[0] === "this")) {
    if (declaresHere()) return filePath;
    // Another part of the caller's own partial type. Only a part that
    // declares the member counts: an inherited one is not guessed.
    const owner = call.ownerType;
    return owner === undefined ? null : (partDeclaring(owner, importedSymbols?.get(owner) ?? []) ?? null);
  }
  const receiver = parts[parts.length - 2];
  if (receiver === "base") return null;
  for (const type of [receiver, facts.receiverTypes.get(receiver)]) {
    if (type === undefined) continue;
    // This file's own part of a partial type comes first.
    if (declaresHere(type)) return filePath;
    const declaring = importedSymbols?.get(type) ?? [];
    if (declaring.length === 1) return declaring[0];
    const hit = partDeclaring(type, declaring);
    if (hit) return hit;
  }
  return null;
}
