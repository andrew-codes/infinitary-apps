import { readFileSync } from "node:fs";
import { fixtures, sha, splits, type Split, type Vocabulary } from "./cases";
import { exceptions } from "./cohorts";
import { other, pool } from "./directions";

export type Pools = Record<Split, Vocabulary>;
export const exceptionTexts = (v: Vocabulary) => exceptions.flatMap((kind) => v[kind]);
const original = (part: 0 | 1) => [
  ...Object.values(pool).flatMap((v) => v[part]),
  ...other.map((v) => v[part]),
];

function words(text: string) {
  return new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu));
}

// Check containment in both directions, not Jaccard: padding a copied sentence cannot hide it.
export function checkPools(pools: Pools) {
  const sizes = { training: 24, development: 10, "held-out": 20 };
  const frozen = new Set<string>(original(1));
  const earlier = new Map<string, Set<string>>();
  for (const split of splits) {
    const v = pools[split];
    if (
      exceptions.some((k) => v[k].length !== sizes[split]) ||
      v.other.length !== other.length ||
      v.review.length !== 2 ||
      v.automation.length !== 2
    )
      throw Error(`Wrong vocabulary size in ${split}`);
    const texts = Object.values(v).flat();
    if (new Set(texts).size !== texts.length) throw Error(`Repeated wording in ${split}`);
    for (const text of texts) {
      const tokens = words(text);
      if (frozen.has(text) || !tokens.size) throw Error(`Frozen or empty direction: ${text}`);
      for (const [previous, seen] of earlier) {
        let common = 0;
        for (const token of tokens) if (seen.has(token)) common++;
        if (common * 5 >= 4 * Math.min(tokens.size, seen.size))
          throw Error(`Wording overlap: ${text} / ${previous}`);
      }
    }
    for (const text of texts) earlier.set(text, words(text));
  }
  if (original(0).some((text) => !Object.values(pools.training).flat().includes(text)))
    throw Error("Missing original training wording");
}

export function vocabularies(): Pools {
  const fresh = readFileSync(`${fixtures}/e4b-fresh.json`, "utf8").replaceAll("\r\n", "\n");
  if (sha(fresh) !== readFileSync(`${fixtures}/e4b-fresh.sha256`, "utf8").trim())
    throw Error("Fresh wording changed after the freeze");
  const additions = JSON.parse(readFileSync(`${fixtures}/e4b-training.json`, "utf8"));
  const training: Vocabulary = {
    tests: [...pool.tests[0], ...additions.tests],
    file: [...pool.file[0], ...additions.file],
    care: [...pool.care[0], ...additions.care],
    risk: [...pool.risk[0], ...additions.risk],
    automation: pool.automation[0],
    review: pool.review[0],
    other: other.map((row) => row[0]),
  };
  const pools: Pools = {
    training,
    development: JSON.parse(readFileSync(`${fixtures}/e4b-development.json`, "utf8")),
    "held-out": JSON.parse(fresh),
  };
  checkPools(pools);
  return pools;
}
