/**
 * Below 560px the Live tab is pinned to the right edge of the top-nav tab
 * strip and the stage tabs scroll beneath it (shell.css). `revealScrollDelta`
 * is how far the strip scrolls so a focused or current stage tab is not
 * hidden under Live.
 */
import { describe, it, expect } from "vitest";
import { revealScrollDelta } from "../../../src/viewer/components/top-nav.js";

// The strip spans 110–250px; the pinned Live tab covers 190–250px.
const STRIP = { left: 110, right: 250 };
const LIVE = { left: 190, right: 250 };

describe("revealScrollDelta", () => {
  it("scrolls a tab out from under the pinned Live tab", () => {
    // Plan at 188–236: inside the strip, but under Live.
    expect(revealScrollDelta({ left: 188, right: 236 }, STRIP, LIVE)).toBe(46);
  });

  it("scrolls a tab past the strip's end until it clears Live", () => {
    expect(revealScrollDelta({ left: 236, right: 293 }, STRIP, LIVE)).toBe(103);
  });

  it("leaves a tab that is already clear of Live", () => {
    expect(revealScrollDelta({ left: 111, right: 188 }, STRIP, LIVE)).toBe(0);
  });

  it("scrolls back to a tab scrolled off the strip's start", () => {
    expect(revealScrollDelta({ left: 60, right: 100 }, STRIP, LIVE)).toBe(-50);
  });

  it("keeps a tab too wide for the room left of Live at its start", () => {
    expect(revealScrollDelta({ left: 150, right: 250 }, STRIP, LIVE)).toBe(40);
  });

  it("bounds by the strip when Live is not inside it", () => {
    expect(revealScrollDelta({ left: 200, right: 240 }, STRIP, { left: 300, right: 360 })).toBe(0);
    expect(revealScrollDelta({ left: 230, right: 270 }, STRIP, null)).toBe(20);
  });
});
