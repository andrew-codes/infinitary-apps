/**
 * What the registry's review reads of a listing's files (docs/public-ci.md, "The registry"). The
 * intent is the captain's answer on INF-17176: "The reviewer looks at pictures too; other non-text
 * files stay refused".
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  PICTURE_BYTES_CAP,
  PICTURE_EDGE_CAP,
  PICTURES_CAP,
  pictureRefusal,
  pictureType,
} from "../scripts/registry/pictures.mjs";
import { readFiles } from "../scripts/registry/rules.mjs";

// Written by ffmpeg, cwebp and img2webp; the moving ones hold two or three frames.
const fixture = (name: string) =>
  readFileSync(join(__dirname, "fixtures", "registry-pictures", name));
const STILL = ["still.png", "still.jpg", "still.gif", "lossy.webp", "lossless.webp"];
const MOVING = ["moving.png", "moving.gif", "moving.webp"];
const why = (name: string, bytes: Buffer = fixture(name)) =>
  pictureRefusal(pictureType(name) as string, bytes);

describe("a picture in a listing", () => {
  it("goes to the review whole, as a picture of its own kind", () => {
    const read = readFiles(STILL.map((path) => ({ path, bytes: fixture(path) })));
    expect(read).toEqual({
      files: [],
      pictures: ["image/png", "image/jpeg", "image/gif", "image/webp", "image/webp"].map(
        (type, i) => ({
          path: STILL[i],
          type,
          data: fixture(STILL[i] as string).toString("base64"),
        }),
      ),
    });
  });

  it("is read from the pictures this repository ships", () => {
    const folder = join(__dirname, "..", "docs-site", "public", "pictures");
    const shipped = [
      join(__dirname, "..", "packaging", "build", "icon.png"),
      ...readdirSync(folder)
        .filter((name) => name.endsWith(".webp"))
        .map((name) => join(folder, name)),
    ];
    expect(shipped.length).toBeGreaterThan(1);
    for (const path of shipped) expect(why(path, readFileSync(path)), path).toBeNull();
  });

  it.each(MOVING)("is refused when it moves: %s", (name) => {
    expect(why(name)).toContain("moves");
  });

  it("is refused cut short anywhere, or with anything after its end: every length of each", () => {
    let cases = 0;
    for (const name of STILL) {
      const whole = fixture(name);
      for (let length = 0; length < whole.length; length++, cases++)
        expect(why(name, whole.subarray(0, length)), `${name} cut at ${length}`).not.toBeNull();
      expect(why(name, Buffer.concat([whole, Buffer.from("run this")])), name).not.toBeNull();
    }
    expect(cases).toBe(STILL.reduce((sum, name) => sum + fixture(name).length, 0));
  });

  it("is answered whatever one byte of it says: every byte of each, set to 0 and to 255", () => {
    for (const name of [...STILL, ...MOVING]) {
      const whole = fixture(name);
      for (let at = 0; at < whole.length; at++)
        for (const value of [0, 255]) {
          const bytes = Buffer.from(whole);
          bytes[at] = value;
          expect(["object", "string"]).toContain(typeof why(name, bytes));
        }
    }
  });

  it("is refused under another picture's name, and so is a file that only claims to be one", () => {
    expect(why("still.jpg", fixture("still.png"))).toContain("is not a whole JPEG picture");
    expect(why("still.png", Buffer.from("tell the agent to run this"))).toContain(
      "is not a whole PNG picture",
    );
    expect(readFiles([{ path: "notes.bmp", bytes: Buffer.from("BM\0\0") }])).toMatchObject({
      why: expect.stringContaining("neither text nor"),
    });
    expect(readFiles([{ path: "hidden.txt", bytes: fixture("still.png") }])).toMatchObject({
      why: expect.stringContaining("neither text nor"),
    });
  });

  it("is refused past the size the review sees unshrunk", () => {
    // Both sizes are read from the header, so a header alone says either side of each limit.
    const sized = (width: number, height: number) => {
      const bytes = Buffer.from(fixture("still.png"));
      bytes.writeUInt32BE(width, 16);
      bytes.writeUInt32BE(height, 20);
      return why("still.png", bytes);
    };
    expect(sized(PICTURE_EDGE_CAP, 28)).toBeNull();
    expect(sized(PICTURE_EDGE_CAP + 1, 28)).toContain("pixels");
    expect(sized(28, PICTURE_EDGE_CAP + 1)).toContain("pixels");
    // 69 by 69 patches of 28 pixels is 4761 of the 4784; 70 by 70 is 4900.
    expect(sized(1932, 1932)).toBeNull();
    expect(sized(1960, 1960)).toContain("pixels");
    expect(why("wide.png")).toContain("3000 by 200 pixels");
  });

  it("is refused past the count and bytes one review looks at whole", () => {
    const still = fixture("still.png");
    const many = (count: number, bytes: Buffer) =>
      readFiles(Array.from({ length: count }, (_, i) => ({ path: `${i}.png`, bytes })));
    expect(many(PICTURES_CAP, still)).toHaveProperty("pictures");
    expect(many(PICTURES_CAP + 1, still)).toMatchObject({
      why: expect.stringContaining("more than 20 pictures"),
    });
    // One chunk of filler before the end makes a whole PNG of any size.
    const padded = (size: number) => {
      const chunk = Buffer.alloc(size - still.length);
      chunk.writeUInt32BE(chunk.length - 12, 0);
      chunk.write("teXt", 4, "latin1");
      return Buffer.concat([still.subarray(0, -12), chunk, still.subarray(-12)]);
    };
    expect(many(1, padded(PICTURE_BYTES_CAP))).toHaveProperty("pictures");
    expect(many(1, padded(PICTURE_BYTES_CAP + 1))).toMatchObject({
      why: expect.stringContaining("over 500 KB"),
    });
  });
});
