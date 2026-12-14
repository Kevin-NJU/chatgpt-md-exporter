import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';

function uint(value) {
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value >>> 0);
  return bytes;
}

function chunk(type, bytes) {
  const body = Buffer.concat([Buffer.from(type), bytes]);
  let crc = -1;
  for (const byte of body) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return Buffer.concat([uint(bytes.length), body, uint(~crc)]);
}

const dir = new URL('../icons/', import.meta.url);
mkdirSync(dir, { recursive: true });
for (const size of [16, 48, 128]) {
  const stride = size * 4 + 1;
  const pixels = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let alpha = 0, white = 0;
      for (let i = 0; i < 64; i++) {
        const u = Math.abs((x + (i % 8 + .5) / 8) * 16 / size - 8);
        const v = (y + (Math.floor(i / 8) + .5) / 8) * 16 / size;
        if (Math.hypot(Math.max(u - 4, 0), Math.max(Math.abs(v - 8) - 4, 0)) > 4) continue;
        alpha++;
        if ((u < 1 && v >= 3 && v < 9) ||
            (u < 4 && Math.abs(v + u - 9.5) < 1.3) ||
            (u < 5 && v >= 11.5 && v < 13.2)) white++;
      }
      const t = white / (alpha || 1);
      const bg = [9, 60 + 65 * y / size, 67 + 52 * y / size];
      pixels.set([...bg.map(c => Math.round(c + (255 - c) * t)), Math.round(alpha * 255 / 64)],
        y * stride + x * 4 + 1);
    }
  }
  const header = Buffer.concat([uint(size), uint(size), Buffer.from([8, 6, 0, 0, 0])]);
  writeFileSync(new URL('icon' + size + '.png', dir), Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))
  ]));
}
