import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { applyDockIcon, dockIconPath } from "../../src/main/dock-icon.js";
import { CANVAS, CELL, COLORS, REX, encodePng, renderPixels, renderSvg } from "../../scripts/make-icon.mjs";

const build = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "build");

/** Decode a PNG this script writes: 8-bit RGBA, filter 0 on every row. */
function decode(png: Buffer) {
  expect(png.subarray(1, 4).toString("ascii")).toBe("PNG");
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  expect([...png.subarray(24, 29)]).toEqual([8, 6, 0, 0, 0]);
  const idatAt = png.indexOf("IDAT");
  const raw = inflateSync(png.subarray(idatAt + 4, idatAt + 4 + png.readUInt32BE(idatAt - 4)));
  const stride = width * 4;
  const rgba = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    expect(raw[y * (stride + 1)]).toBe(0);
    raw.copy(rgba, y * stride, y * (stride + 1) + 1, (y + 1) * (stride + 1));
  }
  return { width, height, rgba };
}

const pixel = (rgba: Uint8Array, x: number, y: number) => [...rgba.subarray((y * CANVAS + x) * 4, (y * CANVAS + x) * 4 + 4)];

// Rex's top-left cell sits at (LEFT, TOP) = (144, 144) on the 46 px grid.
const LEFT = (CANVAS - REX[0].length * CELL) / 2;
const TOP = (CANVAS - (REX.length + 1) * CELL) / 2;
const centreOf = (col: number, row: number) => [LEFT + col * CELL + CELL / 2, TOP + row * CELL + CELL / 2];
const colour = (rgb: number[]) => [...rgb, 255];

describe("app icon", () => {
  const committed = decode(readFileSync(join(build, "icon.png")));

  it("is 1024 x 1024 with transparent corners and canvas margin", () => {
    expect([committed.width, committed.height]).toEqual([1024, 1024]);
    for (const [x, y] of [[0, 0], [1023, 0], [0, 1023], [1023, 1023], [110, 110], [50, 512]]) {
      expect(pixel(committed.rgba, x, y)[3]).toBe(0);
    }
    expect(pixel(committed.rgba, 512, 101)[3]).toBe(255); // the rounded square's flat top edge
  });

  it("paints Rex, the belly, the ground line and the background", () => {
    const at = (col: number, row: number) => pixel(committed.rgba, ...(centreOf(col, row) as [number, number]));
    expect(at(8, 0)).toEqual(colour(COLORS.P)); // head
    expect(at(8, 5)).toEqual(colour(COLORS.G)); // jaw
    expect(at(10, 11)).toEqual(colour(COLORS.G)); // belly
    expect(at(2, 10)).toEqual(colour(COLORS.P)); // tail
    expect(at(8, 2)).toEqual(colour(COLORS.background)); // eye gap in the head
    expect(at(0, 0)).toEqual(colour(COLORS.background));
    expect(at(0, 15)).toEqual(colour(COLORS.G)); // ground, edge of the grid
    expect(pixel(committed.rgba, 512, TOP + 15 * CELL + 5)).toEqual(colour(COLORS.G));
    expect(pixel(committed.rgba, 512, TOP + 16 * CELL + 5)).toEqual(colour(COLORS.background)); // below the ground
  });

  it("clips the ground line to the rounded square", () => {
    const y = TOP + 15 * CELL + CELL / 2;
    expect(pixel(committed.rgba, 101, y)[3]).toBe(0);
    expect(pixel(committed.rgba, 922, y)[3]).toBe(0);
    expect(pixel(committed.rgba, 200, y)).toEqual(colour(COLORS.G));
  });

  // Renders and decodes 1024 x 1024 pixels: ~1 s under --coverage, past 5 s on a loaded machine.
  it("matches what the script generates", { timeout: 30_000 }, () => {
    // A Windows checkout without eol rules may hold CRLF; the generator writes LF.
    expect(readFileSync(join(build, "icon.svg"), "utf8").replace(/\r\n/g, "\n")).toBe(renderSvg());
    // Pixels, not bytes: the deflate stream is zlib's and may differ between Node releases.
    expect(Buffer.from(committed.rgba).equals(Buffer.from(renderPixels()))).toBe(true);
    expect(decode(encodePng(renderPixels())).rgba.equals(committed.rgba)).toBe(true);
  });

  it("stays readable at 32 and 16 px", () => {
    // Box-downsample and look for Rex's purple body and teal jaw as distinct, dominant colours.
    for (const size of [32, 16]) {
      const f = CANVAS / size;
      const sample = (col: number, row: number) => {
        const [cx, cy] = centreOf(col, row);
        const x0 = Math.floor(cx / f) * f;
        const y0 = Math.floor(cy / f) * f;
        let r = 0, g = 0, b = 0;
        for (let y = y0; y < y0 + f; y++) for (let x = x0; x < x0 + f; x++) {
          const p = pixel(committed.rgba, x, y);
          r += p[0]; g += p[1]; b += p[2];
        }
        return [r, g, b].map((v) => v / (f * f));
      };
      const distance = (a: number[], b: number[]) => Math.hypot(...a.map((v, i) => v - b[i]));
      const body = sample(1, 10);
      const jaw = sample(9, 5);
      expect(distance(body, COLORS.P)).toBeLessThan(40);
      expect(distance(jaw, COLORS.G)).toBeLessThan(40);
      expect(distance(body, jaw)).toBeGreaterThan(150);
    }
  });
});

describe("applyDockIcon", () => {
  const dist = "/repo/packages/desktop/dist";

  it("sets the PNG next to dist/ on macOS", () => {
    const setIcon = vi.fn();
    expect(applyDockIcon({ dock: { setIcon } }, dist, "darwin", () => true)).toBe(true);
    expect(setIcon).toHaveBeenCalledWith(dockIconPath(dist));
    expect(dockIconPath(dist)).toBe(join("/repo/packages/desktop", "build", "icon.png"));
  });

  it("skips quietly when the file is missing, off macOS, or without a Dock", () => {
    const setIcon = vi.fn();
    expect(applyDockIcon({ dock: { setIcon } }, dist, "darwin", () => false)).toBe(false);
    expect(applyDockIcon({ dock: { setIcon } }, dist, "linux", () => true)).toBe(false);
    expect(applyDockIcon({}, dist, "darwin", () => true)).toBe(false);
    expect(setIcon).not.toHaveBeenCalled();
  });
});
