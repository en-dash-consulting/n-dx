/**
 * The update items of the n-dx Desktop app menu. Pure and Electron-free, so
 * tests can read the menu; `desktop.ts` hands the items to `Menu`.
 */

import { INSTALL_MODES, type InstallMode, type UpdateStatus } from "../shared/quiet-update.js";

/** A menu item `Menu.buildFromTemplate` accepts. */
export interface UpdateMenuItem {
  label: string;
  type?: "checkbox" | "radio";
  checked?: boolean;
  enabled?: boolean;
  click?: (item: { checked: boolean }) => void;
  submenu?: UpdateMenuItem[];
}

export interface UpdateMenuInput {
  status: UpdateStatus | null;
  checking: boolean;
  /** Whether this copy reads a feed at all. */
  available: boolean;
  /** Whether an accepted update installs through Squirrel; only then does the install mode do anything. */
  installsWithSquirrel: boolean;
  autoChecks: boolean;
  installMode: InstallMode;
  updateNow(): void;
  check(): void;
  notNow(): void;
  setAutoChecks(on: boolean): void;
  setInstallMode(mode: InstallMode): void;
}

const INSTALL_MODE_LABELS: Record<InstallMode, string> = { auto: "Automatically When Agents Are Quiet", ask: "Ask Me First" };

export function updateMenuItems(input: UpdateMenuInput): UpdateMenuItem[] {
  const { status } = input;
  const items: UpdateMenuItem[] = [];
  if (status?.canUpdateNow) items.push({ label: `Install Update ${status.version}…`, click: () => input.updateNow() });
  items.push({
    // While one is in progress, this says what it waits for.
    label: status ? `Update to ${status.version}…` : "Check for Updates…",
    enabled: !input.checking,
    click: () => input.check(),
  });
  if (status?.canPutOff) items.push({ label: "Not Now — Update Tomorrow", click: () => input.notNow() });
  items.push({
    label: "Check for Updates Automatically",
    type: "checkbox",
    checked: input.autoChecks,
    enabled: input.available,
    click: (item) => input.setAutoChecks(item.checked),
  });
  // The browser path (an ad-hoc Mac build, Windows) leaves installing to the user, so there is no choice to offer.
  if (input.installsWithSquirrel) {
    items.push({
      label: "Install Updates",
      submenu: INSTALL_MODES.map((mode) => ({
        label: INSTALL_MODE_LABELS[mode],
        type: "radio" as const,
        checked: input.installMode === mode,
        click: () => input.setInstallMode(mode),
      })),
    });
  }
  return items;
}
