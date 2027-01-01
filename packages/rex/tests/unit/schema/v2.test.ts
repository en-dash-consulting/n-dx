import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve as resolvePath } from "node:path";
import {
  SCHEMA_VERSION_V2,
  isV2Schema,
  NODE_TYPES,
  PRODUCT_NODE_TYPES,
  CHANGE_NODE_TYPES,
  layerOf,
  isNodeType,
  isDisplayId,
  isWorkRef,
  CriterionSchema,
  AmendmentSchema,
  AuthoredAmendmentSchema,
  WorkRefSchema,
  NodeIntentSchema,
  ItemStateSchema,
  RETIRED_STATE_FIELDS,
  StateFileSchema,
  RootHeaderSchema,
  AreaIntentSchema,
  CapabilityIntentSchema,
  ConstraintIntentSchema,
  ChangeIntentSchema,
  TaskIntentSchema,
  SubtaskIntentSchema,
  CheckResultSchema,
  type TaskIntent,
} from "../../../src/schema/v2.js";
import { RUN_SETTING_KEYS, type PRDItem } from "../../../src/schema/v1.js";
import { PRDItemSchema, validateRunSettings } from "../../../src/schema/validate.js";

const ID = "0b5f0c9e-1111-4222-8333-444455556666";

describe("schema stamp", () => {
  it("is rex/v2 and accepts only the v2 major", () => {
    expect(SCHEMA_VERSION_V2).toBe("rex/v2");
    expect(isV2Schema("rex/v2")).toBe(true);
    expect(isV2Schema("rex/v2.1")).toBe(true);
    expect(isV2Schema("rex/v1")).toBe(false);
    expect(isV2Schema("rex/v20")).toBe(false);
    expect(isV2Schema(undefined)).toBe(false);
  });
});

describe("node types", () => {
  it("is the closed set, split by layer", () => {
    expect([...NODE_TYPES]).toEqual(["area", "capability", "constraint", "change", "task", "subtask"]);
    expect([...PRODUCT_NODE_TYPES]).toEqual(["area", "capability", "constraint"]);
    expect([...CHANGE_NODE_TYPES]).toEqual(["change", "task", "subtask"]);
    for (const type of PRODUCT_NODE_TYPES) expect(layerOf(type)).toBe("product");
    for (const type of CHANGE_NODE_TYPES) expect(layerOf(type)).toBe("changes");
    expect(isNodeType("epic")).toBe(false);
    expect(isNodeType("spike")).toBe(false);
  });

  it("refuses an item that names a level but no type", () => {
    const r = NodeIntentSchema.safeParse({ id: ID, level: "task", title: "T", slug: "t" });
    expect(r.success).toBe(false);
  });

  it("refuses spike as a type; spike is a flag on a change", () => {
    expect(NodeIntentSchema.safeParse({ id: ID, type: "spike", title: "S", slug: "s" }).success).toBe(false);
    const r = NodeIntentSchema.safeParse({ id: ID, type: "change", title: "S", slug: "s", spike: true });
    expect(r.success).toBe(true);
  });
});

describe("display ids", () => {
  it("accepts change and product forms", () => {
    for (const ok of ["CH-1", "CH-142", "A4", "A4.3", "CH-142.2"]) expect(isDisplayId(ok)).toBe(true);
  });
  it("rejects malformed forms", () => {
    for (const bad of ["ch-1", "CH-", "A", "4.3", "A4.", "CH-1a", ""]) expect(isDisplayId(bad)).toBe(false);
  });
  it("is validated on every node, with aliases", () => {
    const base = { id: ID, type: "change", title: "C", slug: "c" };
    expect(NodeIntentSchema.safeParse({ ...base, displayId: "CH-7", aliases: ["CH-3", ID] }).success).toBe(true);
    expect(NodeIntentSchema.safeParse({ ...base, displayId: "change 7" }).success).toBe(false);
  });
});

describe("work refs (prs, issues)", () => {
  it("accepts full URLs and tracker keys", () => {
    for (const ok of [
      "https://github.com/en-dash-consulting/n-dx/pull/525",
      "https://bitbucket.org/acme/web/pull-requests/12",
      "https://acme.atlassian.net/browse/WM-2054",
      "WM-2054",
      "ABC2-7",
    ]) {
      expect(isWorkRef(ok), ok).toBe(true);
      expect(WorkRefSchema.safeParse(ok).success).toBe(true);
    }
  });

  it("rejects unexpanded short forms", () => {
    for (const bad of ["en-dash-consulting/n-dx#525", "acme/web#12", "#525", "525", "wm-2054", "ftp://x/y", ""]) {
      expect(isWorkRef(bad), bad).toBe(false);
    }
  });

  it("is enforced on change state", () => {
    expect(ItemStateSchema.safeParse({ prs: ["owner/repo#4"] }).success).toBe(false);
    expect(ItemStateSchema.safeParse({ issues: ["#4"] }).success).toBe(false);
    expect(ItemStateSchema.safeParse({ prs: ["https://github.com/o/r/pull/4"], issues: ["WM-1"] }).success).toBe(true);
  });
});

describe("criteria and amendments", () => {
  it("criteria carry ids", () => {
    expect(CriterionSchema.safeParse({ id: "c1", text: "When x, the system shall y" }).success).toBe(true);
    expect(CriterionSchema.safeParse({ text: "no id" }).success).toBe(false);
  });

  it("accepts a criterion-level delta", () => {
    const r = AmendmentSchema.safeParse({
      target: ID,
      delta: "modified",
      summary: "Tighten the retry rule",
      criteria: { add: [{ id: "c4", text: "new" }], replace: [{ id: "c2", text: "changed" }], remove: ["c3"] },
    });
    expect(r.success).toBe(true);
  });

  it("accepts an added capability with proposed text under a parent", () => {
    const r = AmendmentSchema.safeParse({
      target: "A4.9",
      delta: "added",
      summary: "New capability",
      proposed: "The system exports a narrative report.",
      under: "A4",
      title: "Export a narrative report",
      type: "capability",
    });
    expect(r.success).toBe(true);
  });

  it("types an authored added node as a capability or a constraint, nothing else", () => {
    const added = { target: "A4.9", delta: "added", summary: "New rule", under: "A4", title: "No card numbers in logs" };
    expect(AuthoredAmendmentSchema.safeParse({ ...added, type: "constraint" }).success).toBe(true);
    expect(AuthoredAmendmentSchema.safeParse({ ...added, type: "area" }).success).toBe(false);
    expect(AuthoredAmendmentSchema.safeParse({ ...added, type: "change" }).success).toBe(false);
  });

  it("stores an added area, which only apply's generated home writes, and nothing beyond it", () => {
    const area = { target: "a1", delta: "added", summary: "generated", title: "Search", type: "area" };
    expect(AmendmentSchema.safeParse(area).success).toBe(true);
    expect(AmendmentSchema.safeParse({ ...area, type: "change" }).success).toBe(false);
    // Passthrough survives the authored schema's narrower type.
    expect(AuthoredAmendmentSchema.safeParse({ ...area, type: "capability", requirements: [] }).data).toHaveProperty("requirements");
  });

  it("records the target's spec hash the amendment was drafted against", () => {
    const r = AmendmentSchema.safeParse({ target: ID, delta: "modified", summary: "s", base: "a".repeat(64) });
    expect(r.success && r.data.base).toBe("a".repeat(64));
    expect(AmendmentSchema.safeParse({ target: ID, delta: "modified", summary: "s", base: 1 }).success).toBe(false);
  });

  it("rejects an unknown delta", () => {
    expect(AmendmentSchema.safeParse({ target: ID, delta: "renamed", summary: "x" }).success).toBe(false);
  });
});

describe("per-type intent", () => {
  it("area summary is an optional string", () => {
    const area = { id: ID, type: "area", title: "Store", slug: "store" };
    expect(AreaIntentSchema.safeParse({ ...area, summary: "Where PRD state lives." }).success).toBe(true);
    expect(AreaIntentSchema.safeParse(area).success).toBe(true);
    expect(AreaIntentSchema.safeParse({ ...area, summary: 3 }).success).toBe(false);
  });

  it("parses each node type", () => {
    const common = { id: ID, title: "Node", slug: "node" };
    expect(AreaIntentSchema.safeParse({ ...common, type: "area", stewards: ["ryan.k@endash.us", "@acme/web"] }).success).toBe(true);
    expect(
      CapabilityIntentSchema.safeParse({
        ...common,
        type: "capability",
        statement: "The system does x.",
        criteria: [{ id: "c1", text: "y" }],
        requirements: [],
        dependsOn: [ID],
      }).success,
    ).toBe(true);
    expect(ConstraintIntentSchema.safeParse({ ...common, type: "constraint", statement: "s", appliesTo: "all" }).success).toBe(true);
    expect(ConstraintIntentSchema.safeParse({ ...common, type: "constraint", appliesTo: [ID] }).success).toBe(true);
    expect(ConstraintIntentSchema.safeParse({ ...common, type: "constraint", appliesTo: "some" }).success).toBe(false);
    expect(
      ChangeIntentSchema.safeParse({
        ...common,
        type: "change",
        intent: "Why",
        amends: [{ target: ID, delta: "removed", summary: "gone" }],
        touches: [ID],
        plannedRelease: "1.0.0",
        spike: false,
        fix: true,
        priority: "high",
      }).success,
    ).toBe(true);
    expect(ChangeIntentSchema.safeParse({ ...common, type: "change", fix: "yes" }).success).toBe(false);
    expect(TaskIntentSchema.safeParse({ ...common, type: "task", priority: "low", acceptanceCriteria: ["a"] }).success).toBe(true);
    expect(SubtaskIntentSchema.safeParse({ ...common, type: "subtask" }).success).toBe(true);
  });

  it("types loe as engineer-weeks, accepting the string form frontmatter yields", () => {
    const task = { id: ID, type: "task", title: "T", slug: "t" };
    expect(TaskIntentSchema.parse({ ...task, loe: 1.5 }).loe).toBe(1.5);
    expect(TaskIntentSchema.parse({ ...task, loe: "2" }).loe).toBe(2);
    expect(ChangeIntentSchema.parse({ ...task, type: "change", loe: 0.5 }).loe).toBe(0.5);
    for (const bad of ["lots", "", 0, -1]) {
      expect(TaskIntentSchema.safeParse({ ...task, loe: bad }).success, String(bad)).toBe(false);
    }
  });

  it("declares loeRationale and loeConfidence beside loe on change and task", () => {
    for (const type of ["change", "task"]) {
      const base = { id: ID, type, title: "T", slug: "t", loe: 1 };
      const ok = NodeIntentSchema.parse({ ...base, loeRationale: "Bounded scope.", loeConfidence: "medium" }) as Record<string, unknown>;
      expect(ok.loeRationale).toBe("Bounded scope.");
      expect(ok.loeConfidence).toBe("medium");
      expect(NodeIntentSchema.safeParse({ ...base, loeConfidence: "certain" }).success, type).toBe(false);
      expect(NodeIntentSchema.safeParse({ ...base, loeRationale: 3 }).success, type).toBe(false);
    }
  });

  it("declares acceptanceCriteria on a change as an optional string list, as on a task", () => {
    const change = { id: ID, type: "change", title: "C", slug: "c" };
    expect(ChangeIntentSchema.parse(change).acceptanceCriteria).toBeUndefined();
    expect(ChangeIntentSchema.parse({ ...change, acceptanceCriteria: ["Wallets pay"] }).acceptanceCriteria).toEqual(["Wallets pay"]);
    expect(ChangeIntentSchema.shape.acceptanceCriteria).toBeDefined();
    for (const bad of ["Wallets pay", [{ id: "c1", text: "Wallets pay" }]]) {
      expect(ChangeIntentSchema.safeParse({ ...change, acceptanceCriteria: bad }).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("records an optional discoveredFrom item and run on a change", () => {
    const change = { id: ID, type: "change", title: "C", slug: "c" };
    expect(ChangeIntentSchema.parse(change).discoveredFrom).toBeUndefined();
    const both = ChangeIntentSchema.parse({ ...change, discoveredFrom: { item: ID, run: "run-42" } });
    expect(both.discoveredFrom).toEqual({ item: ID, run: "run-42" });
    expect(ChangeIntentSchema.safeParse({ ...change, discoveredFrom: { item: ID } }).success).toBe(true);
    expect(ChangeIntentSchema.safeParse({ ...change, discoveredFrom: { run: "run-42" } }).success).toBe(true);
    // A newer writer's provenance key without item or run must survive an older reader.
    const newer = ChangeIntentSchema.parse({ ...change, discoveredFrom: { session: "s1" } });
    expect(newer.discoveredFrom).toEqual({ session: "s1" });
    for (const bad of [ID, { item: 3 }, { run: "" }, { item: "" }]) {
      expect(ChangeIntentSchema.safeParse({ ...change, discoveredFrom: bad }).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("declares run on change and task with RUN_SETTING_KEYS as its known keys", () => {
    for (const schema of [ChangeIntentSchema, TaskIntentSchema]) {
      expect(Object.keys(schema.shape.run.unwrap().shape)).toEqual([...RUN_SETTING_KEYS]);
    }
  });

  it("keeps run loose: a malformed or newer-version block round-trips unchanged", () => {
    const malformed = { tier: "gigantic", maxTurns: -4, models: { acme: "" }, futureKey: { nested: true } };
    for (const type of ["change", "task"]) {
      const node = { id: ID, type, title: "T", slug: "t", run: malformed };
      const parsed = NodeIntentSchema.parse(node) as Record<string, unknown>;
      expect(parsed.run, type).toEqual(malformed);
      // The strict check stays at writers.
      expect(validateRunSettings(parsed.run).ok).toBe(false);
    }
  });

  it("refuses a run that is not an object", () => {
    for (const bad of ["heavy", [{ tier: "heavy" }], 3]) {
      expect(TaskIntentSchema.safeParse({ id: ID, type: "task", title: "T", slug: "t", run: bad }).success, JSON.stringify(bad)).toBe(false);
    }
  });

  it("maps a v1 task's run block to a v2 task unchanged", () => {
    const v1Task = {
      id: ID,
      title: "T",
      status: "pending",
      level: "task",
      run: { tier: "heavy", models: { claude: "claude-opus-5-5" }, review: true, maxTurns: 40, contextNotes: "Keep it small." },
    } satisfies PRDItem;
    expect(PRDItemSchema.safeParse(v1Task).success).toBe(true);
    const v2Task: TaskIntent = { id: v1Task.id, type: "task", title: v1Task.title, slug: "t", run: v1Task.run };
    expect(TaskIntentSchema.parse(v2Task).run).toEqual(v1Task.run);
  });

  it("dispatches on type in the union", () => {
    const r = NodeIntentSchema.safeParse({ id: ID, type: "constraint", title: "C", slug: "c", appliesTo: "nope" });
    expect(r.success).toBe(false);
  });

  it("reserves hypotheses without a shape", () => {
    for (const hypotheses of [[{ any: 1 }], { h1: "x" }, "free text"]) {
      expect(NodeIntentSchema.safeParse({ id: ID, type: "capability", title: "C", slug: "c", hypotheses }).success).toBe(true);
    }
  });

  it("reserves effort without a shape on change and task", () => {
    const planned = { tier: "strong", loe: 1, confidence: "high", reasons: ["r"], source: "recommender", at: "2026-10-07T00:00:00.000Z" };
    for (const type of ["change", "task"]) {
      for (const effort of [planned, "free text", 3]) {
        expect(NodeIntentSchema.safeParse({ id: ID, type, title: "T", slug: "t", effort }).success, type).toBe(true);
      }
    }
  });
});

describe("state", () => {
  it("parses the full state field set", () => {
    const r = ItemStateSchema.safeParse({
      status: "completed",
      startedAt: "2026-10-06T00:00:00.000Z",
      completedAt: "2026-10-06T01:00:00.000Z",
      endedAt: "2026-10-06T01:00:00.000Z",
      activeIntervals: [{ start: "2026-10-06T00:00:00.000Z", end: "2026-10-06T01:00:00.000Z" }],
      failureReason: "x",
      resolutionType: "code-change",
      resolutionDetail: "y",
      metAt: "sha256:abc",
      revisedAt: "2026-10-06T01:00:00.000Z",
      reviewedHash: "b".repeat(64),
      checks: [{ requirementId: "r1", result: "pass", at: "2026-10-06T01:00:00.000Z", commit: "e3d7052fe" }],
      appliedAt: "2026-10-06T01:00:00.000Z",
      appliedAmendsHash: "c".repeat(64),
      shippedIn: "1.0.0",
      prs: ["https://github.com/o/r/pull/1"],
      issues: ["WM-1"],
      links: [{ anything: "goes" }],
      assignee: "Ryan Keith <ryan.k@endash.us>",
      ready: true,
      needsPlacement: false,
      lastModified: "2026-10-06T01:00:00.000Z",
      lastModifiedBy: "Ryan Keith <ryan.k@endash.us>",
    });
    expect(r.success).toBe(true);
  });

  it("declares no commits field: commits are computed from N-DX-Item trailers", () => {
    expect(ItemStateSchema.shape).not.toHaveProperty("commits");
    expect(RETIRED_STATE_FIELDS).toHaveProperty("commits");
    // An old entry that still carries commits passes through untouched.
    const commits = [{ hash: "a".repeat(40), author: "R", authorEmail: "r@x", timestamp: "2026-10-06T01:00:00.000Z" }];
    const r = ItemStateSchema.safeParse({ status: "completed", commits });
    expect(r.success && r.data.commits).toEqual(commits);
  });

  it("records the commit a check ran against", () => {
    const check = { requirementId: "r1", result: "fail", at: "2026-10-06T01:00:00.000Z" };
    expect(CheckResultSchema.parse({ ...check, commit: "e3d7052fe" }).commit).toBe("e3d7052fe");
    expect(CheckResultSchema.safeParse(check).success).toBe(true);
    expect(CheckResultSchema.safeParse({ ...check, commit: 7 }).success).toBe(false);
  });

  it("loads a retired key and keeps its value unconverted", () => {
    expect(Object.keys(RETIRED_STATE_FIELDS).sort()).toEqual(["appliedIn", "commits", "specReviewed"]);
    const state = ItemStateSchema.parse({ status: "completed", appliedIn: "e3d7052fe", specReviewed: true });
    expect(state).toEqual({ status: "completed", appliedIn: "e3d7052fe", specReviewed: true });
    expect(state.appliedAt).toBeUndefined();
    expect(state.reviewedHash).toBeUndefined();
    for (const key of Object.keys(RETIRED_STATE_FIELDS)) expect(ItemStateSchema.shape).not.toHaveProperty(key);
  });

  it("allows an empty entry (absent status reads as pending)", () => {
    expect(ItemStateSchema.safeParse({}).success).toBe(true);
  });

  it("rejects an unknown status and an unknown check result", () => {
    expect(ItemStateSchema.safeParse({ status: "done" }).success).toBe(false);
    expect(ItemStateSchema.safeParse({ checks: [{ requirementId: "r", result: "maybe", at: "t" }] }).success).toBe(false);
  });

  it("accepts delivery with a branch name and rejects a missing, empty or non-string branch", () => {
    expect(ItemStateSchema.safeParse({ delivery: { branch: "feat/pay" } }).success).toBe(true);
    for (const delivery of [{}, { branch: "" }, { branch: 3 }, { branch: null }, "feat/pay", []]) {
      expect(ItemStateSchema.safeParse({ delivery }).success, JSON.stringify(delivery)).toBe(false);
    }
  });

  it("keys a state file by item id under the v2 stamp", () => {
    expect(StateFileSchema.safeParse({ schema: "rex/v2", items: { [ID]: { status: "pending" } } }).success).toBe(true);
    expect(StateFileSchema.safeParse({ schema: "rex/v1", items: {} }).success).toBe(false);
  });
});

describe("root header", () => {
  it("carries title, stamp, project requirements and stewards", () => {
    const r = RootHeaderSchema.safeParse({ title: "n-dx", schema: "rex/v2", requirements: [], stewards: ["ryan.k@endash.us"] });
    expect(r.success).toBe(true);
    expect(RootHeaderSchema.safeParse({ title: "n-dx", schema: "rex/v1" }).success).toBe(false);
  });
});

describe("passthrough", () => {
  it("preserves unknown keys on intent, nested amendments, state, state file and root header", () => {
    const intent = NodeIntentSchema.parse({
      id: ID,
      type: "change",
      title: "C",
      slug: "c",
      futureField: 1,
      amends: [{ target: ID, delta: "modified", summary: "s", extra: true, criteria: { add: [], more: 2 } }],
    }) as Record<string, unknown>;
    expect(intent.futureField).toBe(1);
    const amend = (intent.amends as Array<Record<string, unknown>>)[0];
    expect(amend.extra).toBe(true);
    expect((amend.criteria as Record<string, unknown>).more).toBe(2);

    const state = ItemStateSchema.parse({ status: "pending", bridgeId: "x" }) as Record<string, unknown>;
    expect(state.bridgeId).toBe("x");

    const file = StateFileSchema.parse({ schema: "rex/v2", items: {}, note: "n" }) as Record<string, unknown>;
    expect(file.note).toBe("n");

    const root = RootHeaderSchema.parse({ title: "t", schema: "rex/v2", x: 1 }) as Record<string, unknown>;
    expect(root.x).toBe(1);
  });
});

describe("field coverage (design intent/state tables)", () => {
  const COMMON_INTENT = ["id", "type", "title", "slug", "displayId", "aliases", "tags", "source", "blockedBy", "body", "hypotheses"];
  const cases: Array<[string, { shape: Record<string, unknown> }, string[]]> = [
    ["area", AreaIntentSchema, ["summary", "stewards"]],
    ["capability", CapabilityIntentSchema, ["statement", "criteria", "requirements", "dependsOn"]],
    ["constraint", ConstraintIntentSchema, ["statement", "requirements", "appliesTo"]],
    ["change", ChangeIntentSchema, ["intent", "amends", "touches", "plannedRelease", "spike", "fix", "priority", "loe", "loeRationale", "loeConfidence", "effort", "requirements", "discoveredFrom", "run"]],
    ["task", TaskIntentSchema, ["description", "acceptanceCriteria", "requirements", "priority", "loe", "loeRationale", "loeConfidence", "effort", "run"]],
    ["subtask", SubtaskIntentSchema, ["description", "acceptanceCriteria"]],
  ];
  for (const [type, schema, fields] of cases) {
    it(`${type} intent declares every field`, () => {
      for (const f of [...COMMON_INTENT, ...fields]) expect(schema.shape, `${type}.${f}`).toHaveProperty(f);
    });
  }

  it("state declares every field", () => {
    const STATE = [
      "status", "startedAt", "completedAt", "endedAt", "activeIntervals",
      "failureReason", "resolutionType", "resolutionDetail",
      "metAt", "revisedAt", "reviewedHash", "checks",
      "appliedAt", "appliedAmendsHash", "shippedIn", "prs", "issues", "delivery", "links",
      "assignee", "ready", "needsPlacement", "createdAt",
      "lastModified", "lastModifiedBy",
    ];
    for (const f of STATE) expect(ItemStateSchema.shape, f).toHaveProperty(f);
  });

  it("the schema doc's state table names every state field", () => {
    // The PRD schema is a soft-frozen surface: a state field the doc does not name is an undocumented contract change.
    const doc = readFileSync(join(import.meta.dirname, "../../../../../docs/architecture/prd-folder-tree-schema.md"), "utf8");
    const table = doc.slice(doc.indexOf("| State | Fields |"), doc.indexOf("The work statuses are"));
    for (const f of Object.keys(ItemStateSchema.shape)) expect(table, f).toContain(`\`${f}\``);
  });
});

describe("isolation", () => {
  it("no runtime module imports the v2 modules yet", () => {
    const srcRoot = join(import.meta.dirname, "../../../src");
    // The v2 modules (schema, rules, state writer, state merge, bundle v2,
    // dual-read loader, tree writer, store transaction, apply engine, apply
    // policy, product-edit handler, computed edges, product status, change
    // landing, placement and its policy, change selection, change completion,
    // agent brief, migration plan and its specs, migration apply, code owners and `rex codeowners`,
    // release stamp and `rex release`, change-layer store, layer projection,
    // change add and place, the generated home apply gives an unplaced change,
    // next-task selection) may import each other; nothing else may
    // import them until the v2 store
    // wires them in. The exceptions are the `rex merge-state` git driver,
    // which imports state-merge (branches merge state.yaml before any rex
    // command reads it),
    // and `rex export` / `rex import-bundle`, which import prd-bundle-v2 to
    // dispatch on the tree layout and the bundle envelope, so a v2 tree can be
    // carried, and the MCP tools that dispatch on the tree layout (add_item,
    // get_item, get_prd_status) or serve the v2 tree alone (get_product,
    // get_capability, place_change, apply_change, and the product report and
    // change placement they read through), and `rex health`, which runs the
    // v2 tree rules on a v2 tree (cli/commands/health.ts, core/health.ts), and
    // the v2 CLI verbs: `rex product`, `rex change`, and `rex add` on a v2 tree
    // (cli/commands/product.ts, change.ts, add-change.ts and their v2-cli.ts),
    // and `rex remove` on a v2 tree, which removes a change or task inside the
    // PRD transaction (cli/commands/remove-change.ts),
    // and the layer-aware restructuring behind `rex reshape`, `rex reorganize`
    // and `rex prune`: the change-layer store, the layer projection, and the
    // product-layer reshape draft (cli/commands/reshape-product.ts), and
    // `rex tree-diff`, which loads either layout (core/tree-source.ts) and
    // diffs the product layer (core/map-diff.ts), and the layout-aware store
    // resolution: the v1 store's refusal of a v2 tree (store/file-adapter.ts),
    // `rex migrate-slugs`, which reads only the layout so it can refuse a v2
    // tree, where slugs are frozen (cli/commands/migrate-slugs.ts),
    // `rex init`, which writes an empty v2 tree for a new project and never
    // scaffolds prd_tree/ beside product/ (cli/commands/init.ts), and the CLI error hints, which never send a
    // project with a PRD in either layout to `n-dx init` (cli/errors.ts), and
    // the MCP tools that follow the change-layer types on a v2 tree: edit_item,
    // move_item, merge_items and claim_task, with the type-based parent rule
    // and merge rules they use (core/move.ts, core/merge.ts, which the
    // reorganize executor merges changes through: core/reorganize-executor.ts),
    // and the legacy prd.json migration, which never migrates beside a v2 tree
    // (store/ensure-legacy-prd-migrated.ts), and the snapshot restore, which
    // refuses a v2 tree (core/backup-snapshots.ts), and v2 selection behind
    // get_next_task and `rex next`, in get_next_task's v1 shape
    // (core/change-next-task.ts), and v2 completion and apply-on-complete
    // behind update_task_status and `rex update --status`
    // (cli/v2-completion.ts), and the v1 deprecation notice, which reads the
    // product folder name (cli/legacy-layout-notice.ts), and the v2 post-merge
    // scan behind `rex validate --post-merge`, which reads raw state.yaml rows
    // and node files so it can see a merge residue the store would reject
    // (core/post-merge-validate-v2.ts), and the callers that a name-matching
    // check never saw: the analyzers and `rex recommend`,
    // which tag code-health work with placement's CODE_HEALTH_TAG
    // (analyze/propose.ts, analyze/scanners.ts, cli/commands/recommend.ts),
    // the placement reason pass (analyze/place-reason.ts), the migration's
    // placement passes and seams (migrations/v1-to-v2/placement-pass.ts,
    // jev-review-pass.ts, seams.ts) and `rex migrate plan`, which reads the
    // placement settings (cli/commands/migrate-plan.ts), and the claim tools,
    // which skip a task whose change is claimed (cli/mcp-tools/claims.ts),
    // and the callers of the v2 modules a hand-kept module list left out:
    // `rex migrate-apply`, which applies a reviewed plan and refuses beside a
    // v2 tree (cli/commands/migrate-apply.ts), the migration registry, which
    // lists the v1-to-v2 migration (migrations/registry.ts), the spec draft
    // reason pass, which takes the spec pass's question types
    // (analyze/spec-draft-reason.ts), the stats and analytics roll-ups, which
    // count a change as an epic through the layer projection's type
    // (core/stats.ts, core/analytics.ts), and the store entry, which resolves
    // a v2 tree to the change-layer store (store/index.ts), and the change
    // attachments, which live in a v2 change's folder that only the reader can
    // locate (core/change-attachments.ts), and the prioritized flag, which
    // reads an item's change-layer type to know a change (core/prioritized.ts); the merge-state
    // driver, export / import-bundle, next and get_next_task, and prune,
    // reorganize and reshape are the exceptions named above. Every module in
    // migrations/v1-to-v2/ counts as a v2 module.
    // `public.ts` re-exports the reader, the node and tree types, the index
    // and the derived product computations: consumers of the product layer
    // (the dashboard's Product and Changes views, the Graview projection) read
    // them through the public surface rather than a dist/* path.
    const v2Files = new Set(
      [
        "public.ts",
        "schema/v2.ts",
        "schema/v2-rules.ts",
        "store/state-writer.ts",
        "store/state-merge.ts",
        "store/prd-bundle-v2.ts",
        "store/prd-model-reader.ts",
        "store/prd-model-writer.ts",
        "store/prd-model-transaction.ts",
        "core/apply-amendments.ts",
        "core/apply-change.ts",
        "core/apply-policy.ts",
        "core/product-edit.ts",
        "core/product-edges.ts",
        "core/product-status.ts",
        "core/change-landing.ts",
        "core/placement.ts",
        "core/placement-policy.ts",
        "core/change-selection.ts",
        "core/change-completion.ts",
        "core/change-add.ts",
        "core/change-place.ts",
        "core/generated-home.ts",
        "core/product-report.ts",
        "cli/mcp-tools/add-item.ts",
        "cli/mcp-tools/get-item.ts",
        "cli/mcp-tools/get-prd-status.ts",
        "cli/mcp-tools/get-product.ts",
        "cli/mcp-tools/get-capability.ts",
        "cli/mcp-tools/place-change.ts",
        "cli/mcp-tools/apply-change.ts",
        "core/change-brief.ts",
        "codeowners/plan.ts",
        "cli/commands/codeowners.ts",
        "cli/commands/health.ts",
        "core/health.ts",
        "cli/commands/product.ts",
        "cli/commands/change.ts",
        "cli/commands/add-change.ts",
        // The analyze accept mapping adds proposed changes and their tasks to the tree.
        "recommend/changes-from-proposals.ts",
        "cli/commands/remove-change.ts",
        "cli/commands/v2-cli.ts",
        "store/change-layer-store.ts",
        "core/layer-projection.ts",
        "core/product-reshape.ts",
        "cli/commands/reshape-product.ts",
        "core/tree-source.ts",
        "core/map-diff.ts",
        "core/release-stamp.ts",
        "cli/commands/release.ts",
        "core/work-set.ts",
        "migrations/v1-to-v2/migration-plan.ts",
        "migrations/v1-to-v2/capability-spec.ts",
        "migrations/v1-to-v2/migration-plan-data.ts",
        "migrations/v1-to-v2/spec-pass.ts",
        "migrations/v1-to-v2/apply.ts",
        "store/file-adapter.ts",
        "cli/commands/init.ts",
        "cli/commands/migrate-slugs.ts",
        "cli/errors.ts",
        "cli/mcp-tools/edit-item.ts",
        "cli/mcp-tools/move-item.ts",
        "cli/mcp-tools/merge-items.ts",
        "cli/mcp-tools/claim-task.ts",
        "core/move.ts",
        "core/merge.ts",
        "core/reorganize-executor.ts",
        "store/ensure-legacy-prd-migrated.ts",
        "core/backup-snapshots.ts",
        "core/change-next-task.ts",
        "cli/v2-completion.ts",
        "cli/legacy-layout-notice.ts",
        "core/post-merge-validate-v2.ts",
        "analyze/place-draft.ts",
        "analyze/propose.ts",
        "analyze/scanners.ts",
        "analyze/place-reason.ts",
        "cli/commands/recommend.ts",
        "cli/commands/migrate-plan.ts",
        "migrations/v1-to-v2/placement-pass.ts",
        "migrations/v1-to-v2/jev-review-pass.ts",
        "migrations/v1-to-v2/seams.ts",
        "cli/mcp-tools/claims.ts",
        "cli/commands/migrate-apply.ts",
        "migrations/registry.ts",
        "analyze/spec-draft-reason.ts",
        "core/stats.ts",
        "core/analytics.ts",
        "store/index.ts",
        "cli/commands/merge-state.ts",
        "cli/commands/export.ts",
        "cli/commands/import-bundle.ts",
        "cli/commands/next.ts",
        "cli/mcp-tools/get-next-task.ts",
        "cli/commands/branch.ts",
        "cli/mcp-tools/assign-to-branch.ts",
        "cli/commands/prune.ts",
        "cli/commands/reorganize.ts",
        "cli/commands/reshape.ts",
        "core/change-inbox.ts",
        "core/change-attachments.ts",
        "core/prioritized.ts",
        "core/product-areas.ts",
        ...readdirSync(join(srcRoot, "migrations/v1-to-v2"))
          .filter((f) => f.endsWith(".ts"))
          .map((f) => `migrations/v1-to-v2/${f}`),
      ].map(
        (f) => join(srcRoot, f),
      ),
    );
    // The v2 modules themselves; the rest of v2Files are the callers wired to
    // them. Every import of one of these, static, side-effect or dynamic,
    // counts, resolved by path rather than matched by name.
    const v2Modules = new Set(
      [
        "schema/v2.ts",
        "schema/v2-rules.ts",
        "store/state-writer.ts",
        "store/prd-model-reader.ts",
        "store/prd-model-writer.ts",
        "store/prd-model-transaction.ts",
        "core/apply-amendments.ts",
        "core/apply-change.ts",
        "core/apply-policy.ts",
        "core/product-edit.ts",
        "core/product-edges.ts",
        "core/product-status.ts",
        "core/change-landing.ts",
        "core/placement.ts",
        "core/placement-policy.ts",
        "core/change-selection.ts",
        "core/change-completion.ts",
        "core/change-brief.ts",
        "codeowners/plan.ts",
        "store/state-merge.ts",
        "store/prd-bundle-v2.ts",
        "store/change-layer-store.ts",
        "core/change-next-task.ts",
        "core/release-stamp.ts",
        "core/layer-projection.ts",
        "core/change-add.ts",
        "core/change-place.ts",
        "core/generated-home.ts",
        ...readdirSync(join(srcRoot, "migrations/v1-to-v2"))
          .filter((f) => f.endsWith(".ts"))
          .map((f) => `migrations/v1-to-v2/${f}`),
      ].map((f) => join(srcRoot, f)),
    );
    for (const module of v2Modules) expect(v2Files.has(module), relative(srcRoot, module)).toBe(true);
    const offenders: string[] = [];
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, entry.name);
        if (entry.isDirectory()) walk(p);
        else if (entry.name.endsWith(".ts") && !v2Files.has(p)) {
          if (v2ImportsIn(p, readFileSync(p, "utf8"), v2Modules).length > 0) {
            offenders.push(relative(srcRoot, p));
          }
        }
      }
    };
    walk(srcRoot);
    expect(offenders).toEqual([]);
  });
});

/**
 * The relative module specifiers in `source` (static `from`, side-effect
 * `import "…"` and dynamic `import("…")`) that resolve, from `file`, to a
 * module in `targets`. Derived from the set itself, so it cannot drift from it.
 */
function v2ImportsIn(file: string, source: string, targets: ReadonlySet<string>): string[] {
  const specifier = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)["'](\.{1,2}\/[^"']+)["']/g;
  const hits: string[] = [];
  for (const [, spec] of source.matchAll(specifier)) {
    const path = resolvePath(dirname(file), spec);
    const candidates = [path.replace(/\.js$/, ".ts"), `${path}.ts`, join(path, "index.ts")];
    if (candidates.some((c) => targets.has(c))) hits.push(spec);
  }
  return hits;
}

describe("the v2 isolation check", () => {
  const srcRoot = join(import.meta.dirname, "../../../src");
  const targets = new Set(["core/apply-amendments.ts", "store/prd-model-transaction.ts", "schema/v2.ts"].map((f) => join(srcRoot, f)));
  const from = join(srcRoot, "core/some-v1-module.ts");

  it("reports a static import of any module in the set, core modules included", () => {
    expect(v2ImportsIn(from, `import { applyAmendments } from "./apply-amendments.js";`, targets)).toEqual(["./apply-amendments.js"]);
    expect(v2ImportsIn(from, `import type { V2Node } from "../schema/v2.js";`, targets)).toEqual(["../schema/v2.js"]);
    expect(v2ImportsIn(from, `export { applyAmendments } from "./apply-amendments.js";`, targets)).toHaveLength(1);
    expect(v2ImportsIn(from, `import "./apply-amendments.js";`, targets)).toHaveLength(1);
  });

  it("reports a dynamic import() of a module in the set", () => {
    expect(v2ImportsIn(from, `const tx = await import("../store/prd-model-transaction.js");`, targets)).toEqual([
      "../store/prd-model-transaction.js",
    ]);
  });

  it("ignores modules outside the set and package imports", () => {
    expect(v2ImportsIn(from, `import { x } from "./tree.js";\nimport { z } from "zod";\nawait import("./move.js");`, targets)).toEqual([]);
  });
});
