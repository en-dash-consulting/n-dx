import { describe, it, expect } from "vitest";
import { csharpMembersByFile, extractCSharpCalls, resolveCSharpCallee } from "../../../src/analyzers/csharp-callgraph.js";

const names = (src: string) => extractCSharpCalls(src, "A.cs").functions.map((f) => f.qualifiedName);
const edges = (src: string) => extractCSharpCalls(src, "A.cs").calls.map((c) => `${c.caller} -> ${c.callee}`);

const WIDGET = `using System;
namespace App.Core
{
    [Serializable]
    public sealed class Widget<T> : Base, IDisposable where T : class
    {
        private static readonly ILogger Log = LogManager.GetLogger(typeof(Widget<T>));
        private readonly Repo _repo;
        public delegate void Changed(object sender);
        public event EventHandler Updated { add { Hook(value); } remove { Unhook(value); } }
        public int Count => _repo.Count();
        public string Name { get { return Load("name"); } set { Store(value); } }
        public int this[int i] => Lookup(i);
        public Widget(Repo repo) : base(Make(repo)) { _repo = repo; }
        static Widget() { Init(); }
        ~Widget() { Dispose(); }
        public static Widget<T> operator +(Widget<T> a, Widget<T> b) => Combine(a, b);
        public abstract void Run();
        void IDisposable.Dispose() { Free(); }
        public async Task<int?> FetchAsync<TKey>(TKey key, CancellationToken ct = default) where TKey : notnull
        {
            // Ignored(); "Ignored()"
            var other = new Helper(1) { Value = Compute() };
            int Local(int x) => Square(x);
            var r = await _repo?.GetAsync<int>(key)!.ConfigureAwait(false);
            if (Check(r)) { Local(1); }
            return items.Where(x => Pred(x)).Select(Map).First();
        }
        public string Kind(object o) => o switch { Point(0, 0) => "origin", _ => Describe(o) };
        IEnumerator<T> IEnumerable<T>.GetEnumerator() { return Inner(); }
        bool IEquatable<Widget<T>>.Equals(Widget<T> other) { return Cmp(other); }
        int IFoo<int>.Value => Peek();
        public Customer? Current => LoadCurrent();
        [Display(Name = "title")] public string? Title { get { return Fetch(); } }
        private readonly Func<int, int> _pick = flag ? x => Pick(x) : y => y;
        private readonly Func<int, Task> _run = async x => Go(x);
    }
}
`;

describe("extractCSharpCalls — functions", () => {
  it("finds every kind of member, named after its type", () => {
    expect(names(WIDGET)).toEqual([
      "Widget.Updated",
      "Widget.Count",
      "Widget.Name",
      "Widget.this[]",
      "Widget.constructor",
      "Widget.constructor",
      "Widget.~Widget",
      "Widget.operator +",
      "Widget.Run",
      "Widget.Dispose",
      "Widget.FetchAsync",
      "Widget.FetchAsync.Local",
      "Widget.Kind",
      "Widget.GetEnumerator",
      "Widget.Equals",
      "Widget.Value",
      "Widget.Current",
      "Widget.Title",
    ]);
  });

  it("reports the name's position and whether the member is public", () => {
    const fns = extractCSharpCalls(WIDGET, "A.cs").functions;
    expect(fns.find((f) => f.name === "FetchAsync")).toMatchObject({ file: "A.cs", line: 20, column: 32, isExported: true });
    expect(fns.find((f) => f.name === "Dispose")!.isExported).toBe(false);
    expect(fns.find((f) => f.name === "Local")!.isExported).toBe(false);
  });

  it("treats interface members as public and qualifies nested types", () => {
    const src = `namespace App;
public interface IStore { void Save(); int Load(string key); }
public class Outer { public class Inner { public void Go() { Step(); } } void Step() { } }
public record Point(int X, int Y) { public double Length() => Math.Sqrt(X * X + Y * Y); }
`;
    expect(extractCSharpCalls(src, "A.cs").functions.map((f) => `${f.qualifiedName} ${f.isExported}`)).toEqual([
      "IStore.Save true",
      "IStore.Load true",
      "Outer.Inner.Go true",
      "Outer.Step false",
      "Point.Length true",
    ]);
    expect(edges(src)).toEqual(["Outer.Inner.Go -> Step", "Point.Length -> Math.Sqrt"]);
  });
});

describe("extractCSharpCalls — calls", () => {
  it("attributes each call to its innermost function", () => {
    expect(edges(WIDGET)).toEqual([
      "<module> -> LogManager.GetLogger",
      "Widget.Updated -> Hook",
      "Widget.Updated -> Unhook",
      "Widget.Count -> _repo.Count",
      "Widget.Name -> Load",
      "Widget.Name -> Store",
      "Widget.this[] -> Lookup",
      "Widget.constructor -> Make",
      "Widget.constructor -> Init",
      "Widget.~Widget -> Dispose",
      "Widget.operator + -> Combine",
      "Widget.Dispose -> Free",
      "Widget.FetchAsync -> Compute",
      "Widget.FetchAsync.Local -> Square",
      "Widget.FetchAsync -> _repo.GetAsync",
      "Widget.FetchAsync -> ConfigureAwait",
      "Widget.FetchAsync -> Check",
      "Widget.FetchAsync -> Local",
      "Widget.FetchAsync -> items.Where",
      "Widget.FetchAsync -> Pred",
      "Widget.FetchAsync -> Select",
      "Widget.FetchAsync -> First",
      "Widget.Kind -> Describe",
      "Widget.GetEnumerator -> Inner",
      "Widget.Equals -> Cmp",
      "Widget.Value -> Peek",
      "Widget.Current -> LoadCurrent",
      "Widget.Title -> Fetch",
      "<module> -> Pick",
      "<module> -> Go",
    ]);
  });

  it("skips constructor calls, comments, strings, keywords, attributes and patterns", () => {
    const calls = edges(WIDGET).join("\n");
    for (const absent of ["Helper", "Ignored", "typeof", "Serializable", "Point", "Changed", "Base"]) {
      expect(calls).not.toContain(absent);
    }
  });

  it("types calls like the JS/TS graph and reports their position", () => {
    const src = `class A {\n  void M() {\n    Run();\n    svc.Run();\n    App.Util.Run();\n    Make().Run();\n    Cache<int>.Clear();\n  }\n}`;
    expect(extractCSharpCalls(src, "A.cs").calls.map((c) => `${c.line}:${c.column} ${c.callee} ${c.type}`)).toEqual([
      "3:4 Run direct",
      "4:8 svc.Run method",
      "5:13 App.Util.Run property-chain",
      "6:4 Make direct",
      "6:11 Run method",
      "7:15 Cache.Clear method",
    ]);
  });

  it("tells positional patterns from calls in guards", () => {
    const src = `class A {
  int K(object o) {
    var k = o switch { string s when Check(s) => 1, int n when n > 0 && Valid(n) => 2, Point(var x, _) => 3, _ => 0 };
    if (o is Point(1, 2)) Act();
    if (o is not Point(0, 0) and Shape(var w)) Act();
    switch (o) { case Point(var a, var b): Go(); break; case int i when Ok(i): break; }
    return k;
  }
}`;
    expect(edges(src)).toEqual(["A.K -> Check", "A.K -> Valid", "A.K -> Act", "A.K -> Act", "A.K -> Go", "A.K -> Ok"]);
  });

  it("maps top-level statements and their local functions", () => {
    const src = `using App;\nvar app = Builder.Create(args);\nvoid Configure(int x) { Setup(x); }\nConfigure(1);\n`;
    expect(names(src)).toEqual(["Configure"]);
    expect(edges(src)).toEqual(["<module> -> Builder.Create", "Configure -> Setup", "<module> -> Configure"]);
  });
});

describe("extractCSharpCalls — receiver types", () => {
  it("records fields, properties, parameters and locals with one declared type", () => {
    const src = `class A {
  private readonly IUserService _users;
  public Mailer Mail { get; }
  void M(IClock clock, Order? order, Item item) {
    var repo = new App.Data.Repo();
    foreach (Line line in order.Lines) { }
    string text = "";
  }
  void N(Other item) { }
}`;
    expect(Object.fromEntries(extractCSharpCalls(src, "A.cs").receiverTypes)).toEqual({
      _users: "IUserService",
      Mail: "Mailer",
      clock: "IClock",
      order: "Order",
      repo: "Repo",
      line: "Line",
    });
  });

  it("records receivers declared with a generic type under the type's name", () => {
    const src = `class A {
  private readonly IRepository<Order> _orders;
  private Cache<string, List<Item>>? _cache;
  public Task<int> Load(IQueue<Job> queue) { _orders.Save(); return queue.Next(); }
  bool Less(int a, int b) => a < b;
}`;
    const facts = extractCSharpCalls(src, "A.cs");
    expect(Object.fromEntries(facts.receiverTypes)).toEqual({ _orders: "IRepository", _cache: "Cache", queue: "IQueue" });
    const imported = new Map([["IRepository", ["Data/IRepository.cs"]], ["IQueue", ["Jobs/IQueue.cs"]]]);
    expect(facts.calls.map((c) => resolveCSharpCallee(c, "A.cs", facts, imported))).toEqual(["Data/IRepository.cs", "Jobs/IQueue.cs"]);
  });
});

describe("resolveCSharpCallee", () => {
  const src = `class Processor {
  private readonly IInventory _inventory;
  void Run() { Step(); this.Step(); _inventory.Reserve(); Pricing.Tax(); Formatter.Pad(); base.Run(); unknown.Go(); }
  void Step() { }
}
class Formatter { public static string Pad() => ""; }`;
  const facts = extractCSharpCalls(src, "Processor.cs");
  const imported = new Map([["IInventory", ["Stock/IInventory.cs"]], ["Pricing", ["Billing/Pricing.cs"]]]);
  const resolve = (callee: string) => resolveCSharpCallee({ callee }, "Processor.cs", facts, imported);

  it("resolves own methods, imported types, declared receivers and same-file types", () => {
    expect(resolve("Step")).toBe("Processor.cs");
    expect(resolve("this.Step")).toBe("Processor.cs");
    expect(resolve("_inventory.Reserve")).toBe("Stock/IInventory.cs");
    expect(resolve("Pricing.Tax")).toBe("Billing/Pricing.cs");
    expect(resolve("Formatter.Pad")).toBe("Processor.cs");
  });

  it("leaves base calls and unknown receivers unresolved", () => {
    expect(resolve("base.Run")).toBeNull();
    expect(resolve("unknown.Go")).toBeNull();
    expect(resolve("Missing")).toBeNull();
  });

  it("leaves a call on a call's result or an element unresolved", () => {
    // The file declares ToString and Dispose, but the receivers are unknown.
    const money = extractCSharpCalls(`class Money {
  public override string ToString() => "";
  public void Dispose() { }
  string Describe() => Load().ToString() + items[0].ToString();
  void Use() { GetConn().Dispose(); ToString(); }
}`, "Money.cs");
    expect(money.calls.map((c) => `${c.callee} ${resolveCSharpCallee(c, "Money.cs", money, undefined)}`)).toEqual([
      "Load null",
      "ToString null",
      "ToString null",
      "GetConn null",
      "Dispose null",
      "ToString Money.cs",
    ]);
  });

  it("picks the part of a partial type that declares the member", () => {
    const caller = extractCSharpCalls(`partial class Pricing {\n  static int Tax() => 1;\n  void M() { Pricing.Tax(); Pricing.Rate(); Pricing.Round(); Pricing.Gone(); }\n}`, "Billing/Pricing.cs");
    const parts = ["Billing/Pricing.Rates.cs", "Billing/Pricing.Rounding.cs"];
    const membersByFile = csharpMembersByFile([
      { file: "Billing/Pricing.Rates.cs", name: "Rate", qualifiedName: "Pricing.Rate", line: 1, column: 0, isExported: true },
      { file: "Billing/Pricing.Rounding.cs", name: "Round", qualifiedName: "Pricing.Round", line: 1, column: 0, isExported: true },
    ]);
    const at = (callee: string) =>
      resolveCSharpCallee({ callee }, "Billing/Pricing.cs", caller, new Map([["Pricing", parts]]), membersByFile);
    // Its own part first, even though the import edges name only the others.
    expect(at("Pricing.Tax")).toBe("Billing/Pricing.cs");
    expect(at("Pricing.Rate")).toBe("Billing/Pricing.Rates.cs");
    expect(at("Pricing.Round")).toBe("Billing/Pricing.Rounding.cs");
    // No part declares it (an inherited member): not guessed.
    expect(at("Pricing.Gone")).toBeNull();
  });

  it("places a bare or this. call in the part of its own partial type that declares the member", () => {
    const caller = extractCSharpCalls(`partial class Pricing {\n  void M() { Rate(); this.Round(); Gone(); }\n}\nRate();`, "Billing/Pricing.cs");
    expect(caller.calls.map((c) => c.ownerType)).toEqual(["Pricing", "Pricing", "Pricing", undefined]);
    const membersByFile = csharpMembersByFile([
      { file: "Billing/Pricing.Rates.cs", name: "Rate", qualifiedName: "Pricing.Rate", line: 1, column: 0, isExported: true },
      { file: "Billing/Pricing.Rounding.cs", name: "Round", qualifiedName: "Pricing.Round", line: 1, column: 0, isExported: true },
    ]);
    const imported = new Map([["Pricing", ["Billing/Pricing.Rates.cs", "Billing/Pricing.Rounding.cs"]]]);
    expect(caller.calls.map((c) => resolveCSharpCallee(c, "Billing/Pricing.cs", caller, imported, membersByFile))).toEqual([
      "Billing/Pricing.Rates.cs",
      "Billing/Pricing.Rounding.cs",
      null, // no part declares it (an inherited member): not guessed
      null, // a top-level statement belongs to no type
    ]);
  });

  it("reads a file's functions once, not once per call", () => {
    // A large generated file holds thousands of functions and calls; scanning
    // the functions for every call took seconds on a 20,000-line file.
    const methods = Array.from({ length: 300 }, (_, k) => `  void M${k}() { M${(k + 1) % 300}(); this.M${k}(); Self.M${k}(); }`);
    const big = extractCSharpCalls(`class Self {\n${methods.join("\n")}\n}`, "Self.cs");
    let reads = 0;
    const counted = {
      ...big,
      functions: new Proxy(big.functions, {
        get(target, key, receiver) {
          if (typeof key === "string" && /^\d+$/.test(key)) reads++;
          return Reflect.get(target, key, receiver);
        },
      }),
    };
    const targets = counted.calls.map((c) => resolveCSharpCallee(c, "Self.cs", counted, undefined));
    expect(targets.every((t) => t === "Self.cs")).toBe(true);
    expect(counted.calls).toHaveLength(900);
    expect(reads).toBeLessThanOrEqual(big.functions.length);
  });
});
