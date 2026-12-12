// Generates the PNG icons without any image library.
import fs from 'node:fs';
import zlib from 'node:zlib';
function crc32(buf) { let c, crc = 0xffffffff; for (let n = 0; n < buf.length; n++) { c = (crc ^ buf[n]) & 0xff; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crc = (crc >>> 8) ^ c; } return (crc ^ 0xffffffff) >>> 0; }
function chunk(type, data) { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); }
function png(size, px) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) { raw[y * (size * 4 + 1)] = 0; for (let x = 0; x < size; x++) { const [r, g, b, a] = px(x / size, y / size); const o = y * (size * 4 + 1) + 1 + x * 4; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a; } }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const inRound = (x, y, x0, y0, x1, y1, r) => { if (x < x0 || x > x1 || y < y0 || y > y1) return false; const cx = Math.min(Math.max(x, x0 + r), x1 - r), cy = Math.min(Math.max(y, y0 + r), y1 - r); return (x - cx) ** 2 + (y - cy) ** 2 <= r * r; };
const draw = (x, y) => {
  // dark rounded tile, white page with folded corner, shield-green lock bar
  if (!inRound(x, y, 0.02, 0.02, 0.98, 0.98, 0.2)) return [0, 0, 0, 0];
  const page = x > 0.26 && x < 0.74 && y > 0.16 && y < 0.84 && !(x > 0.6 && y < 0.16 + (x - 0.6));
  if (page) {
    if (y > 0.36 && y < 0.41 && x > 0.33 && x < 0.67) return [200, 40, 50, 255];
    if (y > 0.48 && y < 0.52 && x > 0.33 && x < 0.62) return [150, 150, 160, 255];
    if (y > 0.6 && y < 0.64 && x > 0.33 && x < 0.66) return [150, 150, 160, 255];
    if (y > 0.72 && y < 0.76 && x > 0.33 && x < 0.55) return [150, 150, 160, 255];
    return [255, 255, 255, 255];
  }
  return [200, 40, 50, 255];
};
for (const s of [16, 32, 48, 128]) fs.writeFileSync(new URL(`../src/icons/icon${s}.png`, import.meta.url), png(s, draw));
