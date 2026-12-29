import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { wordsSha } from "@core/decisions/mergeReadings";
import { hostEnv } from "@core/hostEnv";
import { isDevObserveEnabled } from "@core/observe/gate";
import {
  candidates,
  checkPair,
  fixtures,
  flips,
  model,
  sha,
  splits,
  targets,
  majority,
  type Pair,
  voted,
} from "./cases";
import { cutoff, snapshot } from "./history";
import { journal, keyOf, label } from "./label";
import { detectPackaged } from "../export-corpus";

const manifestPath = join(fixtures, "study-manifest.json");
function external(path: string) {
  const dir = realpathSync(path);
  if ((dir + sep).startsWith(realpathSync(".") + sep))
    throw Error("Use a directory outside the working copy");
  return dir;
}
function save(path: string, data: string) {
  writeFileSync(path, data, { flag: "wx", mode: 0o600 });
}
function rows(pair: Pair) {
  const { commit, split } = pair;
  return [pair.base, pair.twin].map((input, i) => ({
    id: sha(`${commit}:${i}`).slice(0, 16),
    commit,
    split,
    input,
    expected: i ? pair.opposite : pair.expected,
  }));
}
function freeze(dir: string, pairs: Pair[]) {
  const { votes, spent, kept } = journal(dir);
  const active = new Set(pairs.flatMap((p) => p.base.directions.map(wordsSha)));
  const manifest = {
    snapshot,
    cutoff,
    model,
    ...voted,
    tokens: spent(),
    readings: Object.fromEntries(
      [...kept].filter(([id]) => active.has(id)).map(([id, r]) => [id, r.reading]),
    ),
    splits: splits.map((split) => {
      const selected = pairs
        .filter((p) => p.split === split && majority(votes.get(keyOf(p)) ?? []) === p.expected)
        .slice(0, targets[split]);
      if (selected.length !== targets[split]) throw Error(`Missing ${split} labels`);
      const data = serialize(selected);
      return {
        split,
        hash: sha(data),
        pairs: selected.map((p) => ({
          commit: p.commit,
          flip: p.flip,
          votes: votes.get(keyOf(p))!,
        })),
      };
    }),
  };
  saveManifest(manifestPath, manifest);
  return manifest;
}
function saveManifest(path: string, manifest: unknown) {
  const formatted = execFileSync(
    process.execPath,
    ["node_modules/@biomejs/biome/bin/biome", "format", `--stdin-file-path=${path}`],
    { env: hostEnv(), input: JSON.stringify(manifest, null, 2), encoding: "utf8" },
  );
  save(path, formatted);
}
function serialize(selected: Pair[]) {
  return selected
    .flatMap(rows)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((r) => JSON.stringify(r) + "\n")
    .join("");
}
function build(dir: string, pairs: Pair[], manifest: ReturnType<typeof freeze>, publish: boolean) {
  const byId = new Map(pairs.map((p) => [p.commit, p]));
  const commits = new Set<string>();
  const seenWords = new Set<string>();
  if (
    manifest.snapshot !== snapshot ||
    manifest.cutoff !== cutoff ||
    manifest.splits.length !== splits.length
  )
    throw Error("Invalid study manifest");
  for (const [i, part] of manifest.splits.entries()) {
    if (part.split !== splits[i] || part.pairs.length !== targets[part.split])
      throw Error("Unexpected split");
    const selected = part.pairs.map((row) => {
      const p = byId.get(row.commit);
      if (!p || p.flip !== row.flip || p.split !== part.split || majority(row.votes) !== p.expected)
        throw Error(`Changed pair ${row.commit}`);
      if (commits.has(p.commit) || p.date >= cutoff !== (p.split === "held-out"))
        throw Error(`Invalid split ${p.commit}`);
      commits.add(p.commit);
      for (const d of p.base.directions) {
        if (p.split !== "held-out") seenWords.add(d.text);
        else if (seenWords.has(d.text)) throw Error("Reused held-out direction");
      }
      return p;
    });
    const data = serialize(selected);
    if (sha(data) !== part.hash) throw Error(`Rebuild mismatch: ${part.split}`);
    if (part.split === "held-out") {
      const path = join(fixtures, "study-test.jsonl");
      if (publish) save(path, data);
      if (readFileSync(path, "utf8") !== data) throw Error("Frozen cases differ");
    } else save(join(dir, part.split + ".jsonl"), data);
    console.log(part.split, selected.length * 2, part.hash);
  }
}
export async function main([command, path]: string[]) {
  if (
    !isDevObserveEnabled({
      isPackaged: detectPackaged({ moduleUrl: import.meta.url, env: process.env }),
      env: process.env,
    })
  )
    throw Error("Development only");
  if (command === "e4b-label" || command === "e4b-rebuild" || command === "e4b-inspect") {
    if (!path && command !== "e4b-inspect")
      throw Error("Name an existing output directory outside git");
    const { fresh } = await import("./fresh");
    await fresh(
      command,
      path ? external(path) : "",
      JSON.parse(readFileSync(manifestPath, "utf8")),
      save,
      saveManifest,
    );
    return;
  }
  const pairs = candidates();
  pairs.forEach(checkPair);
  for (const split of splits)
    console.log(
      split,
      Object.fromEntries(
        flips.map((f) => [f, pairs.filter((p) => p.split === split && p.flip === f).length]),
      ),
    );
  if (command === "inspect") return;
  if (!path) throw Error("Name an existing output directory outside git");
  const dir = external(path);
  if (command === "label") {
    if (existsSync(manifestPath)) throw Error("Labels already frozen");
    const gate = JSON.parse(readFileSync(join(dir, "teacher-recheck.json"), "utf8")).metrics;
    if (
      gate.model !== model ||
      gate.cases !== 99 ||
      gate.failed !== 0 ||
      gate.wrongMerges !== 0 ||
      !(gate.f1 >= 0.94)
    )
      throw Error("Teacher not qualified");
    await label(dir, pairs);
    return;
  }
  if (command === "freeze" || command === "rebuild") {
    build(
      dir,
      pairs,
      command === "freeze" ? freeze(dir, pairs) : JSON.parse(readFileSync(manifestPath, "utf8")),
      command === "freeze",
    );
    return;
  }
  throw Error("Use inspect, label, freeze, rebuild, e4b-inspect, e4b-label or e4b-rebuild");
}
