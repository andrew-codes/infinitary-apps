import { execFileSync } from "node:child_process";
import { hostEnv } from "@core/hostEnv";
import { isTestPath, testCounts, testDeclarations } from "@core/workspace/changeTestCounts";
import type { ChangeFileStat } from "@shared/changeFileStat";

export const snapshot = "3da51d58965d4b5fb225811fb1c37e76658b2561";
export const cutoff = "2026-12-16";
export type Change = {
  commit: string;
  date: string;
  title: string;
  files: ChangeFileStat[];
  named: number[];
};

function git(args: string[], input?: string) {
  return execFileSync("git", args, { env: hostEnv(), input, maxBuffer: 128 * 1024 * 1024 });
}

// Read both versions in batches. A blob's size is in bytes, not JS string units.
function blobs(ids: string[]) {
  const result = new Map<string, string>();
  if (!ids.length) return result;
  const data = git(["cat-file", "--batch"], ids.join("\n") + "\n");
  let at = 0;
  for (const id of ids) {
    const end = data.indexOf(10, at);
    const [oid, type, size] = data.toString("ascii", at, end).split(" ");
    if (oid !== id || type !== "blob" || !size) throw Error(`Missing test blob ${id}`);
    at = end + 1;
    if (Number(size) <= 2 * 1024 * 1024)
      result.set(id, data.toString("utf8", at, at + Number(size)));
    at += Number(size) + 1;
  }
  return result;
}

export function* history(
  ref = snapshot,
  limit: number | "after-snapshot" = 4200,
): Generator<Change> {
  if (!/^[a-f0-9]{40}$/.test(ref)) throw Error("Expected a full commit id");
  const later = limit === "after-snapshot";
  // A later merge can bring in an old side branch. Require both reachability and a later date.
  const since = later ? Number(git(["show", "-s", "--format=%ct", snapshot])) : 0;
  const log = git([
    "log",
    ...(later ? [`^${snapshot}`, "--reverse", "--topo-order"] : [`-${limit}`]),
    "--no-merges",
    "--no-renames",
    "--no-ext-diff",
    "--no-textconv",
    "--raw",
    "--numstat",
    "-z",
    "--no-abbrev",
    "--format=%x00%H%x00%ct%x00%s",
    ref,
  ]).toString();
  const records = log.slice(1).split(/\0\0(?=[a-f0-9]{40}\0[0-9]+\0)/);
  for (let start = 0; start < records.length; start += 40) {
    const batch = records
      .slice(start, start + 40)
      .map((record) => {
        const [commit, seconds, title, ...fields] = record.split("\0");
        if (!commit || !title || !seconds) throw Error("Incomplete git history");
        if (Number(seconds) <= since) return undefined;
        if (fields.at(-1) === "") fields.pop();
        const rawEnd = (fields.length / 3) * 2;
        if (!Number.isInteger(rawEnd)) throw Error(`Invalid raw and numstat pairs for ${commit}`);
        const files = [];
        for (let i = 0; fields[i]?.trimStart().startsWith(":"); i += 2) {
          const [, , before, after, status] = fields[i]!.split(" ");
          const path = fields[i + 1]!;
          const [added, deleted, ...name] = fields[rawEnd + i / 2]!.split("\t");
          if (
            name.join("\t") !== path ||
            !before ||
            !after ||
            !added ||
            !deleted ||
            !(status === "A" || status === "M" || status === "D" || status === "T")
          )
            throw Error(`Unexpected stat for ${commit}`);
          const stat: ChangeFileStat = {
            path,
            status,
            added: added === "-" ? null : Number(added),
            deleted: deleted === "-" ? null : Number(deleted),
          };
          files.push({ before, after, stat });
        }
        return {
          commit,
          date: new Date(Number(seconds) * 1000).toISOString().slice(0, 10),
          title,
          files,
        };
      })
      .filter((c) => c !== undefined)
      .filter((c) => c.files.length > 0 && c.files.length <= 32);
    const ids = batch.flatMap((c) =>
      c.files.flatMap(({ stat, before, after }) => (isTestPath(stat.path) ? [before, after] : [])),
    );
    const texts = blobs([...new Set(ids.filter((id) => !/^0+$/.test(id)))]);
    for (const c of batch) {
      const named: number[] = [];
      const files = c.files.map(({ stat, before, after }, i) => {
        const old = texts.get(before) ?? null,
          next = texts.get(after) ?? null;
        if (
          stat.added === null ||
          (old === null && stat.status !== "A") ||
          (next === null && stat.status !== "D")
        )
          return stat;
        const tests = testCounts(stat.path, old, next);
        if (!tests) return stat;
        if (
          old &&
          next &&
          stat.status === "M" &&
          stat.added &&
          stat.deleted &&
          !tests.removed &&
          !tests.skipped
        ) {
          const declarations = testDeclarations(stat.path, old);
          if (declarations.tests.size > declarations.skipped.size) named.push(i);
        }
        return { ...stat, tests };
      });
      yield { ...c, files, named };
    }
  }
}
