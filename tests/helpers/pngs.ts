import { crc32, deflateSync } from "node:zlib";

const chunk = (kind: string, data: Buffer) => {
  const body = Buffer.concat([Buffer.from(kind, "latin1"), data]);
  const whole = Buffer.alloc(body.length + 8);
  whole.writeUInt32BE(data.length, 0);
  body.copy(whole, 4);
  whole.writeUInt32BE(crc32(body), body.length + 4);
  return whole;
};

type PngParts = {
  shade?: number;
  parts?: [string, string][];
  pixels?: (rows: Buffer) => Buffer;
};

/** A whole PNG any viewer opens: gray stripes, another set for each `shade`. `parts` go in before the picture's data. */
export function pngOf(
  width: number,
  height: number,
  { shade = 0, parts = [], pixels = deflateSync }: PngParts = {},
) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  const rows = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++)
    rows.fill((shade + (y >> 3) * 16) & 255, y * (width + 1) + 1, (y + 1) * (width + 1));
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    ...parts.map(([kind, data]) => chunk(kind, Buffer.from(data, "latin1"))),
    chunk("IDAT", pixels(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** A whole PNG of exactly `size` bytes, 640 by 460, its pixels kept unpacked. */
export function pngOfBytes(size: number) {
  // An empty stored block takes 5 bytes, and an empty data part 12.
  const holding = (blocks: number, emptyParts: number) =>
    pngOf(640, 460, {
      parts: Array.from({ length: emptyParts }, () => ["IDAT", ""]),
      pixels(rows) {
        const plain = deflateSync(rows, { level: 0 });
        const empty = Buffer.from("000000ffff".repeat(blocks), "hex");
        return Buffer.concat([plain.subarray(0, 2), empty, plain.subarray(2)]);
      },
    });
  const short = size - holding(0, 0).length;
  const blocks = [...Array(12).keys()].find((n) => (short - 5 * n) % 12 === 0) as number;
  return holding(blocks, (short - 5 * blocks) / 12);
}
