import { existsSync, lstatSync, readdirSync } from "node:fs";
import { extname, join } from "node:path";

/**
 * The text files a saved conversation is kept in, `.output` the Claude
 * client's from a background command; anything else (a picture) has no words
 * to find.
 */
const TEXT_FILES = new Set([".jsonl", ".json", ".txt", ".md", ".log", ".output"]);

/** A folder's entries by name, none when it cannot be read. */
export function namesIn(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** Every text file under a folder, never following a link. */
export function textFilesUnder(dir: string): string[] {
  const files: string[] = [];
  const walk = (at: string) => {
    for (const name of namesIn(at)) {
      const path = join(at, name);
      let kind: ReturnType<typeof lstatSync>;
      try {
        kind = lstatSync(path);
      } catch {
        continue;
      }
      if (kind.isDirectory()) walk(path);
      else if (kind.isFile() && TEXT_FILES.has(extname(name))) files.push(path);
    }
  };
  if (existsSync(dir)) walk(dir);
  return files;
}
