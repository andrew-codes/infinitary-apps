import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Every entry under `dir`, `.git` included, with its kind, bytes, mode and
 * time: a write anywhere in the folder - a file, an object git freshened, an
 * index refreshed - changes it. Bringing a folder over from another computer
 * never writes into it (docs/fleet.md, "A folder on another computer").
 */
export function folderDigest(dir: string): Record<string, string> {
  const entries: Record<string, string> = {};
  const walk = (at: string) => {
    for (const name of readdirSync(at)) {
      const full = join(at, name);
      const stat = lstatSync(full);
      const key = relative(dir, full);
      if (stat.isDirectory()) {
        entries[key] = `dir ${stat.mtimeMs}`;
        walk(full);
      } else {
        const bytes = stat.isFile() ? readFileSync(full) : Buffer.from("");
        entries[key] =
          `${stat.isSymbolicLink() ? "link" : "file"} ${stat.size} ${stat.mtimeMs} ${stat.mode} ` +
          createHash("sha256").update(bytes).digest("hex");
      }
    }
  };
  walk(dir);
  return entries;
}
