/**
 * The View menu. Pure and Electron-free, so tests can read it; `desktop.ts`
 * hands the items to `Menu`. With the new look off it is the dashboard's menu
 * and the one setting.
 */

import { WORKSPACE_SECTIONS, WORKSPACE_SECTION_LABELS, type WorkspaceSection } from "../shared/ipc.js";

/** A menu item `Menu.buildFromTemplate` accepts. */
export interface ViewMenuItem {
  label?: string;
  type?: "separator" | "checkbox";
  accelerator?: string;
  checked?: boolean;
  enabled?: boolean;
  click?: (item: { checked: boolean }) => void;
  submenu?: ViewMenuItem[];
}

/** What the menu depends on; it is built again when one of these changes. */
export interface ViewMenuFacts {
  newLook: boolean;
  /** The new pages fill the window, so the shell's sidebar is not there to toggle. */
  pageFills: boolean;
  /** A project is selected on a connected hub. */
  hasProject: boolean;
  /** "Notifications" is on. */
  notifications: boolean;
}

export interface ViewMenuActions {
  toggleSidebar(): void;
  back(): void;
  forward(): void;
  reload(): void;
  developerTools(): void;
  setNewLook(on: boolean): void;
  openDashboard(): void;
  openNewPages(): void;
  openSection(section: WorkspaceSection): void;
  setNotifications(on: boolean): void;
}

export function viewMenuItems({ newLook, pageFills, hasProject, notifications }: ViewMenuFacts, act: ViewMenuActions): ViewMenuItem[] {
  // The shell's sidebar holds the monitor, and the new pages cover it.
  const newLookItems: ViewMenuItem[] = [
    { label: "Open the new pages", enabled: hasProject, click: () => act.openNewPages() },
    { label: "Open the dashboard", enabled: hasProject, click: () => act.openDashboard() },
    { label: "Monitor", submenu: WORKSPACE_SECTIONS.map((section) => ({ label: WORKSPACE_SECTION_LABELS[section], click: () => act.openSection(section) })) },
    { label: "Notifications", type: "checkbox", checked: notifications, click: (item) => act.setNotifications(item.checked) },
  ];
  return [
    { label: "Toggle Sidebar", accelerator: "CmdOrCtrl+\\", ...(pageFills && { enabled: false }), click: () => act.toggleSidebar() },
    { type: "separator" },
    { label: "Back", accelerator: "CmdOrCtrl+[", click: () => act.back() },
    { label: "Forward", accelerator: "CmdOrCtrl+]", click: () => act.forward() },
    { label: newLook ? "Reload Page" : "Reload Dashboard", accelerator: "CmdOrCtrl+R", click: () => act.reload() },
    { type: "separator" },
    { label: "New look (preview)", type: "checkbox", checked: newLook, click: (item) => act.setNewLook(item.checked) },
    ...(newLook ? newLookItems : []),
    { type: "separator" },
    { label: "Developer Tools", accelerator: "Alt+CmdOrCtrl+I", click: () => act.developerTools() },
  ];
}
