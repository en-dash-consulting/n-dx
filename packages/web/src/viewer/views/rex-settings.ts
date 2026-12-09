/**
 * Rex settings — the PRD section of the Workflow page.
 *
 * Three settings: when a completed change's amendments reach the product
 * layer (`rex.applyOn`), when a placement is accepted without a human
 * (`rex.placement.autoAccept`), and whether the model writes short titles
 * (`rex.generateShortTitles`). All are saved to `.n-dx.json`, which is the
 * file `rex` itself reads, so what is saved here is what the CLI acts on.
 *
 * The *choices* are not declared here. They arrive in the GET response, which
 * takes them from rex's own accepted-value lists — a viewer-local list would
 * be free to offer a value rex rejects, and the save would then appear to work
 * and change nothing. The labels below are presentation for the values that
 * exist today; a value with no entry renders as itself rather than blank.
 *
 * `useRexSettingsForm` owns the state; `views/workflow.ts` composes the
 * section onto the shared SettingsFrame, which owns Save and the
 * unsaved-changes prompt.
 *
 * Data comes from GET /api/rex/settings and PUT /api/rex/settings.
 */

import { h } from "preact";
import { useState, useEffect, useCallback, useMemo } from "preact/hooks";
import { responseError } from "../utils/response-error.js";

// ── Types ─────────────────────────────────────────────────────────────

/** The GET /api/rex/settings response. Declared here because the viewer may not import the server's types. */
interface RexSettingsResponse {
  applyOn: string;
  applyOnSet: boolean;
  placementAutoAccept: string;
  placementAutoAcceptSet: boolean;
  /** Absent from a server that predates the setting; read as on, its default. */
  generateShortTitles?: boolean;
  generateShortTitlesSet?: boolean;
  /** Absent from a server older than the area scan. */
  areaScan?: string;
  areaScanSet?: boolean;
  choices: { applyOn: string[]; placementAutoAccept: string[]; areaScan?: string[] };
  defaults: { applyOn: string; placementAutoAccept: string; generateShortTitles?: boolean; areaScan?: string };
  /** Rex's complaints about stored values it had to fall back from. */
  warnings: string[];
  /** The file the settings live in, relative to the project root. */
  configFile: string;
}

// ── Presentation for the values that exist today ──────────────────────

interface ChoiceMeta {
  label: string;
  description: string;
}

const APPLY_ON_META: Record<string, ChoiceMeta> = {
  complete: {
    label: "Automatically, when a change is done",
    description: "A change's amendments are applied to the product as soon as its work is complete. Nothing waits for a person.",
  },
  review: {
    label: "After someone applies it",
    description: "A finished change waits in Open changes until someone applies it, one at a time or with Apply all.",
  },
  release: {
    label: "When a release is stamped",
    description: "Finished changes wait, then apply together when a release is stamped.",
  },
};

const AUTO_ACCEPT_META: Record<string, ChoiceMeta> = {
  none: {
    label: "Never",
    description: "Every placement is held for a person to confirm.",
  },
  agree: {
    label: "When models agree",
    description: "A pick is taken when the models that ran agree on it; anything else is held.",
  },
  confident: {
    label: "When confident",
    description: "A pick is taken when the judge is confident enough, even without a second opinion.",
  },
};

/** `rex.generateShortTitles` is a boolean; the chooser offers it as these two values. */
const SHORT_TITLE_CHOICES = ["on", "off"];

const SHORT_TITLES_META: Record<string, ChoiceMeta> = {
  on: {
    label: "On",
    description: "A new or retitled item whose title runs past ten words gets a short title from the model: one small call on the light tier, made after the item is saved. Lists show it in place of the title.",
  },
  off: {
    label: "Off",
    description: "No short titles are written and analysis stops asking for them. Lists show each item's full title unless you give it a short title yourself.",
  },
};

const AREA_SCAN_FALLBACK = "propose";

const AREA_SCAN_META: Record<string, ChoiceMeta> = {
  propose: {
    label: "Propose for review",
    description: "The scan lists the areas it found. You untick any you do not want, and only the rest are added.",
  },
  write: {
    label: "Add at once",
    description: "The scan adds every area it found to the product map without asking. Areas the map already has are still skipped.",
  },
};

const shortTitleChoice = (enabled: boolean | undefined): string => (enabled === false ? "off" : "on");

/** The label for a value, or the value itself when it is newer than this table. */
function metaFor(table: Record<string, ChoiceMeta>, value: string): ChoiceMeta {
  return table[value] ?? { label: value, description: "" };
}

// ── Field ─────────────────────────────────────────────────────────────

function ChoiceField({ fieldKey, title, description, meta, choices, saved, isSet, defaultValue, editValue, onchange, onReset }: {
  /** The config key, shown so the form and a hand-edited file speak the same names. */
  fieldKey: string;
  title: string;
  description: string;
  meta: Record<string, ChoiceMeta>;
  choices: string[];
  saved: string;
  /** Whether the value is written in the config, or is just the default. */
  isSet: boolean;
  defaultValue: string;
  editValue: string;
  onchange: (value: string) => void;
  onReset: () => void;
}) {
  const dirty = editValue !== saved;
  const selected = metaFor(meta, editValue);

  return h("div", { class: `ct-field${isSet ? " ct-field-modified" : ""}${dirty ? " ct-field-dirty" : ""}`, "data-field": fieldKey },
    h("div", { class: "ct-field-header" },
      h("div", { class: "ct-field-label-row" },
        h("span", { class: "ct-field-name" }, title),
        isSet ? h("span", { class: "ct-badge-modified" }, "modified") : null,
        dirty ? h("span", { class: "ct-badge-unsaved" }, "unsaved") : null,
      ),
      h("div", { class: "ct-field-actions" },
        h("span", { class: "ct-field-key" }, fieldKey),
        dirty
          ? h("button", {
              type: "button",
              class: "ct-reset-btn",
              onClick: onReset,
              title: "Revert to current saved value",
            }, "Revert")
          : null,
      ),
    ),
    h("p", { class: "ct-field-desc", title: description }, description),
    h("div", { class: "ct-control-row" },
      h("select", {
        class: "ct-select",
        value: editValue,
        onChange: (e: Event) => onchange((e.target as HTMLSelectElement).value),
        "aria-label": title,
      },
        choices.map((choice) =>
          h("option", { key: choice, value: choice },
            metaFor(meta, choice).label + (choice === defaultValue ? " (default)" : ""),
          ),
        ),
      ),
    ),
    selected.description
      ? h("div", { class: dirty ? "ct-field-preview" : "ct-field-impact" },
          dirty ? h("span", { class: "ct-field-preview-label" }, "Preview: ") : null,
          selected.description,
        )
      : null,
  );
}

// ── Form state ────────────────────────────────────────────────────────

/** State and actions of the rex-settings form. The Workflow page owns it. */
export interface RexSettingsForm {
  data: RexSettingsResponse | null;
  loading: boolean;
  loadError: string | null;
  /** Why the last save failed. Cleared by the next save or a discard. */
  saveError: string | null;
  /** Raw edits, or null when untouched. */
  applyOnEdit: string | null;
  autoAcceptEdit: string | null;
  /** "on" or "off", or null when untouched. */
  shortTitlesEdit: string | null;
  areaScanEdit: string | null;
  /** True while any value differs from what is saved. */
  dirty: boolean;
  onApplyOnChange: (value: string) => void;
  onApplyOnReset: () => void;
  onAutoAcceptChange: (value: string) => void;
  onAutoAcceptReset: () => void;
  onShortTitlesChange: (value: string) => void;
  onShortTitlesReset: () => void;
  onAreaScanChange: (value: string) => void;
  onAreaScanReset: () => void;
  /**
   * PUT the changed values. Resolves true once saved (or when nothing is
   * dirty); false leaves the edits in place with `saveError` set.
   */
  save: () => Promise<boolean>;
  /** Drop every edit. */
  discard: () => void;
  /** Re-read from the server. */
  reload: () => Promise<void>;
}

export function useRexSettingsForm(): RexSettingsForm {
  const [data, setData] = useState<RexSettingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [applyOnEdit, setApplyOnEdit] = useState<string | null>(null);
  const [autoAcceptEdit, setAutoAcceptEdit] = useState<string | null>(null);
  const [shortTitlesEdit, setShortTitlesEdit] = useState<string | null>(null);
  const [areaScanEdit, setAreaScanEdit] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      const res = await fetch("/api/rex/settings");
      if (!res.ok) {
        setLoadError(await responseError(res, "Failed to load", "Failed to load rex settings"));
        return;
      }
      const body = await res.json() as RexSettingsResponse;
      // The chooser is built from `choices`; a body without them would render
      // an empty select that silently saves nothing. Treat it as a failed load
      // and say so, rather than drawing a control that cannot work.
      if (!Array.isArray(body?.choices?.applyOn) || !Array.isArray(body?.choices?.placementAutoAccept)) {
        setLoadError("The server did not say which values these settings accept");
        return;
      }
      setData(body);
      setLoadError(null);
      setApplyOnEdit(null);
      setAutoAcceptEdit(null);
      setShortTitlesEdit(null);
      setAreaScanEdit(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Failed to load rex settings");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  const pendingBody = useMemo(() => {
    const body: { applyOn?: string; placementAutoAccept?: string; generateShortTitles?: boolean; areaScan?: string } = {};
    if (!data) return body;
    if (applyOnEdit !== null && applyOnEdit !== data.applyOn) body.applyOn = applyOnEdit;
    if (autoAcceptEdit !== null && autoAcceptEdit !== data.placementAutoAccept) {
      body.placementAutoAccept = autoAcceptEdit;
    }
    if (shortTitlesEdit !== null && shortTitlesEdit !== shortTitleChoice(data.generateShortTitles)) {
      body.generateShortTitles = shortTitlesEdit === "on";
    }
    if (areaScanEdit !== null && areaScanEdit !== (data.areaScan ?? AREA_SCAN_FALLBACK)) body.areaScan = areaScanEdit;
    return body;
  }, [data, applyOnEdit, autoAcceptEdit, shortTitlesEdit, areaScanEdit]);

  const dirty = Object.keys(pendingBody).length > 0;

  const save = useCallback(async (): Promise<boolean> => {
    if (!dirty) return true;
    setSaveError(null);
    try {
      const res = await fetch("/api/rex/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pendingBody),
      });
      if (!res.ok) {
        setSaveError(await responseError(res, "Save failed"));
        return false;
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Save failed");
      return false;
    }
    await reload();
    return true;
  }, [dirty, pendingBody, reload]);

  const discard = useCallback(() => {
    setApplyOnEdit(null);
    setAutoAcceptEdit(null);
    setShortTitlesEdit(null);
    setAreaScanEdit(null);
    setSaveError(null);
  }, []);

  return {
    data,
    loading,
    loadError,
    saveError,
    applyOnEdit,
    autoAcceptEdit,
    shortTitlesEdit,
    areaScanEdit,
    dirty,
    onApplyOnChange: setApplyOnEdit,
    onApplyOnReset: () => setApplyOnEdit(null),
    onAutoAcceptChange: setAutoAcceptEdit,
    onAutoAcceptReset: () => setAutoAcceptEdit(null),
    onShortTitlesChange: setShortTitlesEdit,
    onShortTitlesReset: () => setShortTitlesEdit(null),
    onAreaScanChange: setAreaScanEdit,
    onAreaScanReset: () => setAreaScanEdit(null),
    save,
    discard,
    reload,
  };
}

// ── Section ───────────────────────────────────────────────────────────

export function RexSettingsSection({ form }: { form: RexSettingsForm }) {
  const { data } = form;

  if (form.loading) {
    return h("div", { class: "ct-container" }, h("div", { class: "loading" }, "Loading PRD settings..."));
  }

  if (!data) {
    return h("div", { class: "ct-container" },
      h("div", { class: "ct-error-state" }, form.loadError ?? "Failed to load PRD settings"),
    );
  }

  return h("div", { class: "ct-container rex-settings" },
    h("p", { class: "ct-header-subtitle" },
      "When a finished change reaches the product map, when a change is filed without being asked, and whether long titles get a short one. " +
      "Saved to ",
      h("code", null, data.configFile),
      " — the same file ",
      h("code", null, "rex"),
      " reads.",
    ),

    form.saveError ? h("div", { class: "ct-error-banner" }, form.saveError) : null,

    // Rex read the config and had to fall back; say so here, where it can be fixed.
    data.warnings.length > 0
      ? h("div", { class: "ct-info-box rex-settings-warnings", role: "status" },
          h("p", null, `Ignored in ${data.configFile}, running on the default instead:`),
          h("ul", null, data.warnings.map((w) => h("li", { key: w }, w))),
        )
      : null,

    h("div", { class: "ct-field-list" },
      h(ChoiceField, {
        fieldKey: "rex.applyOn",
        title: "Apply amendments",
        description: "A change amends the product map. This is the moment those amendments are written to it. Changes already waiting when you switch to automatic stay until you use Apply all on Open changes.",
        meta: APPLY_ON_META,
        choices: data.choices.applyOn,
        saved: data.applyOn,
        isSet: data.applyOnSet,
        defaultValue: data.defaults.applyOn,
        editValue: form.applyOnEdit ?? data.applyOn,
        onchange: form.onApplyOnChange,
        onReset: form.onApplyOnReset,
      }),
      h(ChoiceField, {
        fieldKey: "rex.placement.autoAccept",
        title: "Accept placements",
        description: "A new change has to be filed somewhere on the map. This is when that pick is taken without a person.",
        meta: AUTO_ACCEPT_META,
        choices: data.choices.placementAutoAccept,
        saved: data.placementAutoAccept,
        isSet: data.placementAutoAcceptSet,
        defaultValue: data.defaults.placementAutoAccept,
        editValue: form.autoAcceptEdit ?? data.placementAutoAccept,
        onchange: form.onAutoAcceptChange,
        onReset: form.onAutoAcceptReset,
      }),
      h(ChoiceField, {
        fieldKey: "rex.generateShortTitles",
        title: "Short titles",
        description: "Lists show an item by a short title of ten words or fewer when it has one. This decides whether the model writes that short title for you.",
        meta: SHORT_TITLES_META,
        choices: SHORT_TITLE_CHOICES,
        saved: shortTitleChoice(data.generateShortTitles),
        isSet: data.generateShortTitlesSet === true,
        defaultValue: shortTitleChoice(data.defaults.generateShortTitles),
        editValue: form.shortTitlesEdit ?? shortTitleChoice(data.generateShortTitles),
        onchange: form.onShortTitlesChange,
        onReset: form.onShortTitlesReset,
      }),
      h(ChoiceField, {
        fieldKey: "rex.areaScan",
        title: "Scan code for areas",
        description: "Plan › Product areas can scan the code and suggest areas for the product map. This decides whether you review them first.",
        meta: AREA_SCAN_META,
        choices: data.choices.areaScan ?? Object.keys(AREA_SCAN_META),
        saved: data.areaScan ?? AREA_SCAN_FALLBACK,
        isSet: data.areaScanSet === true,
        defaultValue: data.defaults.areaScan ?? AREA_SCAN_FALLBACK,
        editValue: form.areaScanEdit ?? data.areaScan ?? AREA_SCAN_FALLBACK,
        onchange: form.onAreaScanChange,
        onReset: form.onAreaScanReset,
      }),
    ),
  );
}
