/**
 * Workflow — the settings page for how agent runs behave: work settings, PRD
 * settings, CLI timeouts and templates, on one shared SettingsFrame.
 *
 * Exactly one frame for the whole page: the leave guard holds a single
 * module-level registration, and unmounting any frame clears it, so a frame
 * per section would let one section disarm another's guard.
 *
 * The page is dirty when any form has unsaved edits. Save writes each dirty
 * part to its own endpoint (PUT /api/hench/config, PUT /api/rex/settings,
 * PUT /api/cli/timeouts); a part that saves becomes clean, and a part whose
 * write fails stays dirty with its error shown in its section. Templates are
 * immediate actions outside that model, disabled while the page is dirty;
 * applying one reloads the work settings so the form shows what was written.
 *
 * The agent prompt section is the exception to the one-Save model: it keeps
 * its own Save and Discard (it is also placed on the Work page, which has no
 * frame), so its edits neither dirty this page nor save with it.
 *
 * Provider and model are not edited here — Robot Wrangler owns them, and the
 * work-settings section links there in their place.
 */

import { h } from "preact";
import { useCallback, useState } from "preact/hooks";
import { PixelIcon, SettingsFrame } from "../components/index.js";
import { useCliName, useFeatureToggle } from "../hooks/index.js";
import { servedDefault } from "../deployed-mode.js";
import type { NavigateTo } from "../types.js";
import { HenchConfigSection, useHenchConfigForm } from "./hench-config.js";
import { CliTimeoutsSection, useCliTimeoutsForm } from "./cli-timeout.js";
import { HenchTemplatesSection } from "./hench-templates.js";
import { SidecarSettingsSection, useSidecarSettingsForm } from "./sidecar-settings.js";
import { RexSettingsSection, useRexSettingsForm } from "./rex-settings.js";
import { AgentPromptSection } from "./agent-prompt.js";

export function WorkflowView({ navigateTo }: { navigateTo: NavigateTo }) {
  const cliName = useCliName();
  const work = useHenchConfigForm();
  const prd = useRexSettingsForm();
  const timeouts = useCliTimeoutsForm();
  const sidecarOn = useFeatureToggle("web.sidecar", servedDefault());
  const sidecar = useSidecarSettingsForm();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dirty = work.dirty || prd.dirty || timeouts.dirty || (sidecarOn && sidecar.dirty);
  const saveWork = work.save;
  const savePrd = prd.save;
  const saveTimeouts = timeouts.save;
  const saveSidecar = sidecar.save;
  const discardSidecar = sidecar.discard;
  const discardWork = work.discard;
  const discardPrd = prd.discard;
  const discardTimeouts = timeouts.discard;

  const handleSave = useCallback(async () => {
    setSaving(true);
    setError(null);
    try {
      // Each `save` is a no-op that resolves true when its part is clean, so
      // only the dirty parts are written. PRD settings and CLI timeouts both
      // write `.n-dx.json`, so they are sequenced — two read-modify-writes of
      // one file in flight together would lose whichever landed first.
      const [workSaved, timeoutsSaved] = await Promise.all([saveWork(), saveTimeouts()]);
      const prdSaved = await savePrd();
      const sidecarSaved = sidecarOn ? await saveSidecar() : true;
      const failed = [
        workSaved ? null : "work settings",
        prdSaved ? null : "PRD settings",
        timeoutsSaved ? null : "CLI timeouts",
        sidecarSaved ? null : "Sidecar settings",
      ].filter((part): part is string => part !== null);
      if (failed.length > 0) {
        setError(`Not saved: ${failed.join(" and ")} — see the error in that section.`);
      }
    } finally {
      setSaving(false);
    }
  }, [saveWork, savePrd, saveTimeouts, saveSidecar, sidecarOn]);

  const handleDiscard = useCallback(() => {
    discardWork();
    discardPrd();
    discardTimeouts();
    discardSidecar();
    setError(null);
  }, [discardWork, discardPrd, discardTimeouts, discardSidecar]);

  const robotWranglerLink = h("p", { class: "workflow-wrangler-link" },
    "Provider and model are set on ",
    h("button", {
      type: "button",
      class: "link-btn",
      onClick: () => navigateTo("robot-wrangler"),
    }, "Robot Wrangler"),
    ".",
  );

  return h(SettingsFrame, {
    dirty,
    saving,
    error,
    onSave: handleSave,
    onDiscard: handleDiscard,
  },
    h("div", { class: "workflow-container" },
      h("div", { class: "workflow-header" },
        h("div", { class: "workflow-header-brand" },
          h(PixelIcon, { name: "workflow", variant: "tile", size: 40, class: "workflow-header-tile" }),
          h("h1", { class: "workflow-header-title" }, "Workflow"),
        ),
        h("p", { class: "workflow-header-subtitle" },
          "How ",
          h("code", null, `${cliName} work`),
          " runs, how finished work reaches the product map, how long each command may take, " +
          "and the templates that set them at once.",
        ),
      ),

      h("section", { class: "workflow-section", "aria-labelledby": "workflow-work-title" },
        h("h2", { id: "workflow-work-title", class: "workflow-section-title" }, "Work settings"),
        h(HenchConfigSection, { form: work, robotWranglerLink }),
      ),

      h("section", { class: "workflow-section", "aria-labelledby": "workflow-agent-prompt-title" },
        h("h2", { id: "workflow-agent-prompt-title", class: "workflow-section-title" }, "Agent prompt"),
        h(AgentPromptSection, { compact: false }),
      ),

      h("section", { class: "workflow-section", "aria-labelledby": "workflow-prd-title" },
        h("h2", { id: "workflow-prd-title", class: "workflow-section-title" }, "PRD settings"),
        h(RexSettingsSection, { form: prd }),
      ),

      h("section", { class: "workflow-section", "aria-labelledby": "workflow-timeouts-title" },
        h("h2", { id: "workflow-timeouts-title", class: "workflow-section-title" }, "CLI timeouts"),
        h(CliTimeoutsSection, { form: timeouts }),
      ),

      sidecarOn
        ? h("section", { class: "workflow-section", "aria-labelledby": "workflow-sidecar-title" },
          h("h2", { id: "workflow-sidecar-title", class: "workflow-section-title" }, "Sidecar"),
          h(SidecarSettingsSection, { form: sidecar }),
        )
        : null,

      h("section", { class: "workflow-section", "aria-labelledby": "workflow-templates-title" },
        h("h2", { id: "workflow-templates-title", class: "workflow-section-title" }, "Templates"),
        h(HenchTemplatesSection, { blocked: dirty, onApplied: work.reload }),
      ),
    ),
  );
}
