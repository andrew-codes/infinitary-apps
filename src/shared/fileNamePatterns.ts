import { z } from "zod";

/**
 * Patterns of file names a runbook names in `files` and `when.changes`
 * (docs/runbooks.md, "Reach by file names"). A pattern matches at any depth,
 * so `*.css` finds `web/site.css` and `guides/*.md` finds `site/guides/start.md`.
 * `*` and `?` stay inside one name; `**` as a whole name stands for any number of folders.
 */
export const fileNamePatternSchema = z
  .string()
  .min(1)
  .max(200)
  .refine(
    (pattern) =>
      !pattern.includes("\\") &&
      pattern.split("/").every((part) => part !== "" && part !== "." && part !== ".."),
    // i18n-exempt: a runbook author's reason, which the listing check prints
    "Name files by patterns such as *.css or res/**/*.xml, with no leading or doubled slash.",
  );

/** Folders whose files say nothing about what a project is for: samples, tests and other people's code. */
const ASIDE = new Set([
  "docs",
  "tests",
  "testdata",
  "fixtures",
  "vendor",
  "third_party",
  "node_modules",
  ".github",
]);

/** A project this small may not have made its first screen yet, so it counts as holding any file. */
const NEW_PROJECT_FILES = 10;

/**
 * Whether `items` fit `pattern`, where `star` stands for any run of items.
 * It only ever goes back to the last star, so a hostile pattern from an added
 * runbook costs at most the product of the two lengths, where a regular
 * expression could hang the core.
 */
function fits<T>(
  items: ArrayLike<T>,
  pattern: ArrayLike<T>,
  star: T,
  one: (item: T, part: T) => boolean,
): boolean {
  let at = 0;
  let part = 0;
  let lastStar = -1;
  let resume = 0;
  while (at < items.length) {
    if (part < pattern.length && pattern[part] === star) {
      lastStar = part++;
      resume = at;
    } else if (part < pattern.length && one(items[at] as T, pattern[part] as T)) {
      at++;
      part++;
    } else if (lastStar >= 0) {
      part = lastStar + 1;
      at = ++resume;
    } else return false;
  }
  while (part < pattern.length && pattern[part] === star) part++;
  return part === pattern.length;
}

const nameFits = (name: string, pattern: string) =>
  fits(name, pattern, "*", (char, part) => part === "?" || char === part);

/** A test of whether a path, written with `/`, matches any of the patterns. */
export function fileNameMatcher(patterns: readonly string[]): (path: string) => boolean {
  const read = patterns.map((pattern) => {
    const parts = pattern.split("/");
    const name = parts.at(-1) ?? "";
    return {
      parts: ["**", ...parts],
      // Most paths fail on their ending alone, which keeps a listing of tens of thousands quick.
      ending: name.slice(Math.max(name.lastIndexOf("*"), name.lastIndexOf("?")) + 1),
    };
  });
  return (path) =>
    read.some(
      ({ parts, ending }) => path.endsWith(ending) && fits(path.split("/"), parts, "**", nameFits),
    );
}

/**
 * Whether a runbook naming `patterns` reaches a project that tracks `files`:
 * one that holds a match outside the folders set aside, or a new one.
 */
export function projectHoldsFile(files: readonly string[], patterns: readonly string[]): boolean {
  // An empty list matches nothing, as an empty selector does.
  if (patterns.length === 0) return false;
  if (files.length <= NEW_PROJECT_FILES) return true;
  const matches = fileNameMatcher(patterns);
  return files.some(
    (path) =>
      matches(path) &&
      !path
        .split("/")
        .slice(0, -1)
        .some((folder) => ASIDE.has(folder)),
  );
}
