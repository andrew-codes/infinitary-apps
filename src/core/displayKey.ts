/**
 * The key to a display of the app's own on Linux (src/main/ownDisplay.ts,
 * docs/helper.md, "No screen needed"): the file a work folder keeps, and the
 * app data folder of a run with no window, which lets whoever reads it look
 * at what that display draws, a task browser's signed-in pages among them.
 * The one-time move and a removal each name it by these
 * names (docs/files.md, "What is refused").
 */

export const DISPLAY_KEY_FILE = "display.auth";

/** The length of an MIT-MAGIC-COOKIE-1, in bytes. */
export const DISPLAY_KEY_BYTES = 16;

const PART = /^display\.auth\.\d+\.part$/;

/**
 * Where a start writes its key whole before linking it into place at `key`.
 * A start that ends before removing it leaves it there under its process id,
 * which no later start removes: once linked, it is the very key the display
 * reads.
 */
export function displayKeyPart(key: string, pid: number): string {
  return `${key}.${pid}.part`;
}

/** Whether a file of this name beside a display key is a start's part of one (`displayKeyPart`). */
export function isDisplayKeyPart(name: string): boolean {
  return PART.test(name);
}

/**
 * One X authority entry that matches any display on this computer
 * (FamilyWild, no address, no display number), holding a fresh
 * MIT-MAGIC-COOKIE-1: the format Xvfb's `-auth` and every X client read.
 */
export function xauthority(cookie: Buffer): Buffer {
  const field = (value: Buffer) => {
    const length = Buffer.alloc(2);
    length.writeUInt16BE(value.length);
    return Buffer.concat([length, value]);
  };
  const family = Buffer.alloc(2);
  family.writeUInt16BE(0xffff);
  return Buffer.concat([
    family,
    field(Buffer.alloc(0)),
    field(Buffer.alloc(0)),
    field(Buffer.from("MIT-MAGIC-COOKIE-1")),
    field(cookie),
  ]);
}
