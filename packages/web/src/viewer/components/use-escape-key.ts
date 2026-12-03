/**
 * Escape closes the topmost dialog or sheet: while `active`, the layer sits on
 * a stack in activation order, and an Escape keydown anywhere in the window
 * calls only the top layer's `onEscape`. A dialog opened inside a side panel
 * or a full-screen tile therefore closes alone; the next Escape closes the
 * layer under it.
 *
 * A layer keeps its place while it stays active: `onEscape` may change on
 * every render without moving the layer to the top. An Escape that a handler
 * nearer the target already took (`preventDefault`, as a menu does) closes no
 * layer.
 *
 * Document listeners run before this window listener, so a page-level Escape
 * handler that calls `preventDefault` whatever has focus would take Escape
 * from an overlay stacked above its page. Page-level Escape handling (the
 * merge graph's selection) is a layer here instead; only a handler that exists
 * while its own menu or field is open may take Escape first.
 */

import { useEffect, useRef } from "preact/hooks";

type Layer = { current: () => void };

/** Active layers, the last activated on top. */
const layers: Layer[] = [];

function onKey(e: KeyboardEvent): void {
  if (e.key !== "Escape" || e.defaultPrevented) return;
  const top = layers[layers.length - 1];
  if (!top) return;
  e.preventDefault();
  top.current();
}

export function useEscapeKey(active: boolean, onEscape: () => void): void {
  const layer = useRef(onEscape);
  layer.current = onEscape;
  useEffect(() => {
    if (!active) return;
    layers.push(layer);
    if (layers.length === 1) window.addEventListener("keydown", onKey);
    return () => {
      const at = layers.lastIndexOf(layer);
      if (at >= 0) layers.splice(at, 1);
      if (layers.length === 0) window.removeEventListener("keydown", onKey);
    };
  }, [active]);
}
