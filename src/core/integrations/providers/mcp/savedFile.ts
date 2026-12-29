import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** One saved file's text; throws, `ENOENT` when there is none. */
export function readSaved(root: string, name: string): string {
  return readFileSync(join(root, name), "utf8");
}

/** Write one file whole, never readable by anyone else even mid-write. */
export function saveWhole(root: string, name: string, value: unknown): void {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const file = join(root, name);
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value)}\n`, { mode: 0o600 });
  renameSync(temp, file);
}

/** A file that is there only while it holds something: written whole, or removed. */
export function saveWhile(holds: boolean, root: string, name: string, value: unknown): void {
  if (holds) saveWhole(root, name, value);
  else rmSync(join(root, name), { force: true });
}
