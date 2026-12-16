/**
 * Draw the n-dx Desktop app icon: Rex (packages/rex/Rex-F.png) as a macOS
 * rounded square. Plain Node, no dependency, no child process.
 *
 *   node scripts/make-icon.mjs   ->  build/icon.png (1024x1024 RGBA), build/icon.svg
 *
 * Output is a pure function of this file, so a rerun rewrites identical files.
 * The PNG's zlib stream is the one part Node's bundled zlib could change between
 * releases; tests therefore compare decoded pixels, and the SVG byte for byte.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

export const COLORS = {
  P: [0x6c, 0x41, 0xf0], // purple
  G: [0x00, 0xe5, 0xb9], // teal
  background: [0x00, 0x17, 0x69], // navy
};

/** Rex, measured from the 300 px original. `.` is background. */
export const REX = [
  ".......PPPPP....",
  ".....PPPPPPPPPPP",
  ".....PPP.PPPPPPP",
  "....PPPPPPPPPPPP",
  "....PPPGPGPPPPPP",
  "....PPGGGGGGGGG.",
  ".....PPGGGGGGG..",
  ".....PPPGPPGPPP.",
  "....PPPPGGGPPPP.",
  "PPPPPPPPPGGGPP..",
  "PPPPPPPPPGGGP...",
  "PPPPPPPGGGGGP...",
  ".PPPPPPPGGGPP...",
  "..PPPPPGGGPPP...",
  "....PPPG.PPGGG..",
];

export const CANVAS = 1024;
export const SHAPE = 824; // macOS icon grid: rounded square on a 1024 canvas
export const RADIUS = 185;
/**
 * Largest whole-number cell that keeps all of Rex inside the rounded corners:
 * at 48 the top-right cell (row 1, column 15) is clipped by the curve.
 */
export const CELL = 46;

const ORIGIN = (CANVAS - SHAPE) / 2;
const COLS = REX[0].length;
const ROWS = REX.length + 1; // the ground line is one more row, no gap
const LEFT = ORIGIN + (SHAPE - COLS * CELL) / 2;
const TOP = ORIGIN + (SHAPE - ROWS * CELL) / 2;
const SUPERSAMPLE = 4;

/** Colour of the unclipped design at a point, in canvas pixels. */
function designColor(x, y) {
  const col = Math.floor((x - LEFT) / CELL);
  const row = Math.floor((y - TOP) / CELL);
  if (row === ROWS - 1) return COLORS.G; // ground runs edge to edge; the shape clips it
  if (row >= 0 && row < REX.length && col >= 0 && col < COLS) {
    const cell = REX[row][col];
    if (cell === "P" || cell === "G") return COLORS[cell];
  }
  return COLORS.background;
}

/** Whether a point lies inside the rounded square. */
function insideShape(x, y) {
  const lo = ORIGIN;
  const hi = ORIGIN + SHAPE;
  if (x < lo || x > hi || y < lo || y > hi) return false;
  const cx = x < lo + RADIUS ? lo + RADIUS : x > hi - RADIUS ? hi - RADIUS : x;
  const cy = y < lo + RADIUS ? lo + RADIUS : y > hi - RADIUS ? hi - RADIUS : y;
  return (x - cx) ** 2 + (y - cy) ** 2 <= RADIUS ** 2;
}

/** @returns {Uint8Array} straight-alpha RGBA, CANVAS x CANVAS */
export function renderPixels() {
  const data = new Uint8Array(CANVAS * CANVAS * 4);
  const steps = SUPERSAMPLE * SUPERSAMPLE;
  for (let y = 0; y < CANVAS; y++) {
    for (let x = 0; x < CANVAS; x++) {
      let covered = 0;
      for (let sy = 0; sy < SUPERSAMPLE; sy++) {
        for (let sx = 0; sx < SUPERSAMPLE; sx++) {
          if (insideShape(x + (sx + 0.5) / SUPERSAMPLE, y + (sy + 0.5) / SUPERSAMPLE)) covered++;
        }
      }
      if (covered === 0) continue;
      // Cell edges are whole pixels, so the colour is constant inside a pixel.
      const [r, g, b] = designColor(x + 0.5, y + 0.5);
      const i = (y * CANVAS + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = Math.round((covered * 255) / steps);
    }
  }
  return data;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, body) {
  const out = Buffer.alloc(12 + body.length);
  out.writeUInt32BE(body.length, 0);
  out.write(type, 4, "ascii");
  body.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
  return out;
}

/** Encode straight-alpha RGBA as an 8-bit PNG (filter 0 on every row). */
export function encodePng(rgba, width = CANVAS, height = CANVAS) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8); // 8-bit, RGBA, deflate, adaptive filtering, no interlace
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const hex = ([r, g, b]) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("")}`;

/** The same icon as vector: one rect per horizontal run, clipped by the rounded square. */
export function renderSvg() {
  const rects = [];
  const rect = (x, y, w, h, fill) =>
    rects.push(`    <rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${hex(fill)}"/>`);
  rect(ORIGIN, ORIGIN, SHAPE, SHAPE, COLORS.background);
  REX.forEach((line, row) => {
    for (const run of line.matchAll(/P+|G+/g)) {
      rect(LEFT + run.index * CELL, TOP + row * CELL, run[0].length * CELL, CELL, COLORS[run[0][0]]);
    }
  });
  rect(ORIGIN, TOP + (ROWS - 1) * CELL, SHAPE, CELL, COLORS.G);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${CANVAS}" height="${CANVAS}" viewBox="0 0 ${CANVAS} ${CANVAS}" shape-rendering="crispEdges">
  <clipPath id="icon-shape"><rect x="${ORIGIN}" y="${ORIGIN}" width="${SHAPE}" height="${SHAPE}" rx="${RADIUS}" ry="${RADIUS}"/></clipPath>
  <g clip-path="url(#icon-shape)">
${rects.join("\n")}
  </g>
</svg>
`;
}

/** Write icon.png and icon.svg into `dir`; returns their paths. */
export function writeIcon(dir) {
  mkdirSync(dir, { recursive: true });
  const png = join(dir, "icon.png");
  const svg = join(dir, "icon.svg");
  writeFileSync(png, encodePng(renderPixels()));
  writeFileSync(svg, renderSvg());
  return { png, svg };
}

const pkg = join(dirname(fileURLToPath(import.meta.url)), "..");
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { png, svg } = writeIcon(join(pkg, "build"));
  console.log(`wrote ${png}\nwrote ${svg}`);
}
