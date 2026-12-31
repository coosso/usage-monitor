#!/usr/bin/env node
// Draws the app's icons: bars on a dark tile, and the bars alone for the menu
// bar and tray. Then `npx tauri icon src-tauri/icons/app.png` makes the rest.
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync } from "node:zlib";

const SAMPLES = 4; // each way, for smooth edges

function png(size, colourAt) {
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let [r, g, b, a] = [0, 0, 0, 0];
      for (let i = 0; i < SAMPLES ** 2; i += 1) {
        const c = colourAt((x + ((i % SAMPLES) + 0.5) / SAMPLES) / size, (y + (Math.floor(i / SAMPLES) + 0.5) / SAMPLES) / size);
        if (c) { r += c[0]; g += c[1]; b += c[2]; a += 1; }
      }
      const at = y * (size * 4 + 1) + 1 + x * 4;
      if (a) rows.set([r / a, g / a, b / a, (a / SAMPLES ** 2) * 255].map(Math.round), at);
    }
  }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

/** Whether a point is in a rectangle with round corners. */
const inside = (x, y, [left, top, width, height, radius]) => {
  const dx = Math.max(left + radius - x, 0, x - (left + width - radius));
  const dy = Math.max(top + radius - y, 0, y - (top + height - radius));
  return dx * dx + dy * dy <= radius * radius && x >= left && x <= left + width && y >= top && y <= top + height;
};

// Bars as parts of the drawing's square: left, height, colour.
const BARS = [[0, 0.46, [79, 142, 247]], [0.29, 1, [223, 122, 87]], [0.58, 0.68, [45, 180, 137]], [0.87, 0.3, [154, 112, 232]]];
const WIDTH = 0.19;
const barAt = (x, y, [left, top, size]) => BARS.find(([at, height]) => {
  const scale = size / (0.87 + WIDTH);
  return inside(x, y, [left + at * scale, top + size * (1 - height), WIDTH * scale, size * height, WIDTH * scale * 0.32]);
});

const TILE = [0.1, 0.1, 0.8, 0.8, 0.18]; // macOS wants a margin around the tile
const app = png(1024, (x, y) => {
  if (!inside(x, y, TILE)) return null;
  const bar = barAt(x, y, [0.27, 0.28, 0.46]);
  const shade = 1 - (y - 0.1) * 0.55;
  return bar ? bar[2] : [46 * shade, 53 * shade, 66 * shade];
});
const bars = (colourOf) => png(44, (x, y) => { const bar = barAt(x, y, [0.12, 0.14, 0.76]); return bar && colourOf(bar); });

const out = (name) => fileURLToPath(new URL(`../src-tauri/icons/${name}`, import.meta.url));
await Promise.all([writeFile(out("app.png"), app), writeFile(out("tray-template.png"), bars(() => [0, 0, 0])), writeFile(out("tray.png"), bars((bar) => bar[2]))]);
