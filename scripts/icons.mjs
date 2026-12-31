// Draws the flat app icon (a ring and a bar: the letter a) and writes the PNGs.
import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
const BG = [19, 19, 19];
const FG = [185, 167, 255];
const inside = (x, y) => {
  const d = Math.hypot(x - 0.47, y - 0.5);
  return (d < 0.2 && d > 0.125) || (x > 0.595 && x < 0.67 && y > 0.3 && y < 0.7);
};
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
};
for (const [name, n] of [['icon-192', 192], ['icon-512', 512], ['apple-touch-icon', 180]]) {
  const raw = Buffer.alloc(n * (n * 3 + 1));
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let hit = 0;
    for (let i = 0; i < 16; i++) hit += inside((x + (i % 4) / 4 + 0.125) / n, (y + (i >> 2) / 4 + 0.125) / n) ? 1 / 16 : 0;
    for (let c = 0; c < 3; c++) raw[y * (n * 3 + 1) + 1 + x * 3 + c] = Math.round(BG[c] + (FG[c] - BG[c]) * hit);
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(n, 0); head.writeUInt32BE(n, 4); head[8] = 8; head[9] = 2;
  writeFileSync(new URL(`../public/${name}.png`, import.meta.url), Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]));
}
