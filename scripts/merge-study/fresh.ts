import { existsSync, mkdirSync, readFileSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { wordsSha } from "@core/decisions/mergeReadings";
import { direction, fixtures, model, splits, voted } from "./cases";
import { freshTarget, group, publicSources, through, type Original, type Source } from "./cohorts";
import {
  agrees,
  cap,
  datasets,
  serialize,
  verifyLabels,
  verifyReadings,
  type Manifest,
} from "./datasets";
import { snapshot } from "./history";
import { voteKey, withTeacher } from "./label";
import { exceptionTexts, vocabularies, type Pools } from "./vocabulary";

const manifestPath = join(fixtures, "e4b-manifest.json");
const sourcesPath = join(fixtures, "e4b-sources.jsonl");

async function collect(dir: string, pools: Pools, candidates: Source[]) {
  const selected: Source[] = [];
  const manifest: Manifest = {
    snapshot,
    through,
    model,
    ...voted,
    tokens: 0,
    readings: {},
    votes: {},
    hashes: {},
  };
  const vocabulary = pools["held-out"];
  const missing = new Set(exceptionTexts(vocabulary));
  // Count the frozen wording session too: two uncached input tokens and 1,693 cache writes.
  const authorInputs = 1695;
  await withTeacher(dir, cap - authorInputs, async ({ read, vote, votes, kept, spent }) => {
    const directions = Object.values(pools).flatMap((v) =>
      Object.values(v)
        .flat()
        .map((text) => direction("reading", text)),
    );
    await read(directions);
    // A discarded draft stays charged in the journal but isn't part of the frozen vocabulary.
    for (const d of directions) {
      const id = wordsSha(d);
      const value = kept.get(id);
      if (value) manifest.readings[id] = value.reading;
    }
    verifyReadings(manifest.readings, pools);
    let unanswered = 0;
    for (const [i, source] of candidates.entries()) {
      const rows = group(source, vocabulary);
      const yes = rows[0]!;
      const text = yes.input.directions.find((d) => yes.expected === `merge:d:${d.id}`)!.text;
      // Leave one slot per exception still missing a positive. A rejected group consumes no slot.
      if (selected.length + missing.size === freshTarget && !missing.has(text)) continue;
      if (rows.some((row) => votes.get(voteKey(row.input))?.some((v) => v !== row.expected)))
        continue;
      const results = await Promise.allSettled(
        rows.map(async (row) => {
          let answers = votes.get(voteKey(row.input)) ?? [];
          while (answers.length < 2 && answers.every((v) => v === row.expected))
            answers = await vote(row.input);
          return answers;
        }),
      );
      const ballots = results.map((r) => {
        if (r.status === "rejected") throw r.reason;
        return r.value;
      });
      // Don't exhaust the replacement pool during a sustained service outage.
      unanswered = ballots.flat().every((v) => v === null) ? unanswered + 1 : 0;
      if (unanswered >= 3) throw Error("No answer on three consecutive changes");
      if (rows.every((r, j) => agrees(r, ballots[j]))) {
        selected.push(source);
        missing.delete(text);
        rows.forEach((r, j) => {
          manifest.votes[r.id] = ballots[j]!;
        });
      }
      console.log(
        JSON.stringify({
          considered: i + 1,
          accepted: selected.length,
          uncovered: missing.size,
          tokens: spent(),
        }),
      );
      if (selected.length === freshTarget) break;
    }
    manifest.tokens = spent() + authorInputs;
  });
  if (selected.length !== freshTarget)
    throw Error(
      `Only ${selected.length} complete changes through ${through}; extend public history before considering a smaller test`,
    );
  return { selected, manifest };
}

export async function fresh(
  command: "e4b-inspect" | "e4b-label" | "e4b-rebuild",
  dir: string,
  original: Original,
  save: (path: string, data: string) => void,
  saveManifest: (path: string, value: Manifest) => void,
) {
  const publish = command === "e4b-label";
  if (publish && (existsSync(manifestPath) || existsSync(sourcesPath)))
    throw Error("Already frozen");
  if (original.snapshot !== snapshot) throw Error("Original snapshot changed");
  const pools = vocabularies();
  const { prior, candidates } = publicSources(original);
  for (const split of splits) {
    const cohort = split === "held-out" ? candidates : prior.filter((s) => s.split === split);
    const positive = new Set(
      cohort.map((source) => {
        const row = group(source, pools[split])[0]!;
        return row.input.directions.find((d) => row.expected === `merge:d:${d.id}`)!.text;
      }),
    );
    const phrases = exceptionTexts(pools[split]);
    if (phrases.some((p) => !positive.has(p))) throw Error(`Insufficient coverage in ${split}`);
    console.log(split, cohort.length, "changes available,", phrases.length, "exceptions");
  }
  if (command === "e4b-inspect") return;
  let sources: Source[];
  let manifest: Manifest;
  if (publish) {
    const lock = join(dir, "e4b-labelling");
    mkdirSync(lock);
    try {
      const result = await collect(dir, pools, candidates);
      sources = [...prior, ...result.selected];
      manifest = result.manifest;
    } finally {
      rmdirSync(lock);
    }
  } else {
    manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const stored = readFileSync(sourcesPath, "utf8").trimEnd().split(/\r?\n/);
    const byCommit = new Map([...prior, ...candidates].map((s) => [s.change.commit, s]));
    sources = stored.map((line) => {
      const source = byCommit.get(JSON.parse(line).change.commit);
      if (!source || JSON.stringify(source) !== line) throw Error("Public source mismatch");
      return source;
    });
  }
  const sets = datasets(sources, pools, original);
  verifyLabels(sets.fresh, manifest, pools);
  const { files, hashes } = serialize(sets);
  if (publish) {
    manifest.hashes = hashes;
    saveManifest(manifestPath, manifest);
    save(sourcesPath, sources.map((s) => JSON.stringify(s) + "\n").join(""));
  } else if (JSON.stringify(hashes) !== JSON.stringify(manifest.hashes))
    throw Error("Dataset hash mismatch");
  for (const [file, data] of files) save(join(dir, file), data);
  for (const [name, rows] of Object.entries(sets)) {
    const yes = rows.filter((r) => r.expected.startsWith("merge:")).length;
    console.log(name, yes, "may merge,", rows.length - yes, "should not,", hashes[name]);
  }
  console.log(Object.keys(manifest.votes).length, "double votes,", manifest.tokens, "input tokens");
}
