import { readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

/**
 * A list kept as one file per entry, so two changes that each add an entry
 * never edit the same lines: every `.ts` file in `folder` with its default
 * export, in the order of the file names.
 */
export async function entries<T>(folder: string): Promise<[name: string, entry: T][]> {
  const files = readdirSync(folder)
    .filter((file) => file.endsWith(".ts"))
    .sort();
  // A folder that reads as empty would leave every check over the list passing.
  if (files.length === 0) throw new Error(`no entries in ${folder}`);
  return Promise.all(
    files.map(async (file) => {
      const { default: entry } = (await import(pathToFileURL(join(folder, file)).href)) as { default?: T };
      if (entry === undefined) throw new Error(`${join(folder, file)} has no default export`);
      return [file.slice(0, -".ts".length), entry] as [string, T];
    }),
  );
}
