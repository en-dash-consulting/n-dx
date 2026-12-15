/**
 * Shell renderer preload: exposes `window.ndxDesktop` and nothing else.
 *
 * Sandboxed preloads may only `require("electron")`, so the channel names are
 * restated here; tests/unit/preload-parity.test.ts holds them to `IPC` in
 * src/shared/ipc.ts. No generic send or invoke is exposed, and nothing here
 * ever carries the token.
 */

import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

import type { ShellApi, ShellCommand, ShellState } from "../shared/ipc.js";

const GET_STATE = "ndx-desktop:get-state";
const COMMAND = "ndx-desktop:command";
const STATE = "ndx-desktop:state";

const api: ShellApi = {
  getState: () => ipcRenderer.invoke(GET_STATE) as Promise<ShellState>,
  send: (command: ShellCommand) => ipcRenderer.send(COMMAND, command),
  onState: (listener: (state: ShellState) => void) => {
    const handler = (_event: IpcRendererEvent, state: ShellState) => listener(state);
    ipcRenderer.on(STATE, handler);
    return () => {
      ipcRenderer.removeListener(STATE, handler);
    };
  },
};

contextBridge.exposeInMainWorld("ndxDesktop", api);
