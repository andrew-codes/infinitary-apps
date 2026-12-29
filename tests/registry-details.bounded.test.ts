/**
 * Two rules of details.json over every case up to a bound (docs/public-ci.md, "The registry"). The
 * intent is the approved discovery plan's part "list-facts" (INF-19745, built as INF-19767): what it
 * says is inside "the check job works out from the files", and "a maintainer can take down a picture
 * alone".
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { DETAILS_PATH, readDetails } from "../scripts/registry/details.mjs";
import { type ItemFacts, itemFacts } from "../scripts/registry/inside.mjs";
import { indexText, listingPath, listingText } from "../scripts/registry/rules.mjs";
import { settleDetails, settlePull } from "../scripts/registry/settle.mjs";
import { skillFolders } from "../src/core/session/projectResources";
import type { Listing } from "../src/shared/listings";
import { manyListings } from "./helpers/manyListings";
import { FakeRegistry } from "./helpers/registryGitHub";
import { scratchDir } from "./helpers/scratchDirs";

/** Each file a runbook may hold here, and the folder a manifest must name for it to be a card part. */
const FILES: [string, ("skills" | "parts" | "skill a" | "skill b")?][] = [
  ["skills/a/SKILL.md"],
  ["skills/a/parts/quiz.html", "skill a"],
  ["skills/a/notes.md"],
  ["skills/b/SKILL.md"],
  ["skills/b/deep/board.HTML", "skill b"],
  ["skills/.hidden/SKILL.md"],
  ["skills/c/inner/SKILL.md"],
  ["skills/d/SKILL.md/notes.md"],
  ["skills/index.html"],
  ["parts/table.html", "parts"],
];

it("counts the skills the app would serve and their HTML parts, for every set of files", () => {
  const root = scratchDir("registry-inside");
  let cases = 0;
  for (let set = 0; set < 2 ** FILES.length; set++) {
    const held = FILES.filter((_, i) => set & (2 ** i));
    const dir = join(root, String(set));
    mkdirSync(join(dir, "skills"), { recursive: true });
    for (const [path] of held) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), "x");
    }
    const served = skillFolders([join(dir, "skills")]).map(({ name }) => name);
    for (const skills of [undefined, "skills", "./skills/"])
      for (const parts of [undefined, "parts"]) {
        const manifest = Buffer.from(JSON.stringify({ skills, parts, panels: ["a", "b"] }));
        const files = [
          { path: "runbook.json", bytes: manifest },
          ...held.map(([path]) => ({ path, bytes: Buffer.from("x") })),
        ];
        const named = held.filter(([, by]) =>
          by === "parts" ? parts : by && skills && served.includes(by.slice("skill ".length)),
        );
        expect(itemFacts({ id: "x", kind: "runbook", commit: "c", files }), String(set)).toEqual({
          id: "x",
          commit: "c",
          skills: skills ? served.length : 0,
          cardParts: named.length,
          panels: 2,
        });
        cases++;
      }
  }
  expect(cases).toBe(6_144);
});

const STEPS = ["list", "down", "read", "read late"] as const;

/** Every order of up to `most` steps. */
function* orders(most: number, before: (typeof STEPS)[number][] = []): Generator<typeof before> {
  if (before.length > 0) yield before;
  if (before.length < most) for (const step of STEPS) yield* orders(most, [...before, step]);
}

it("never names a picture taken down, nor a version that is not the newest, in every order of five steps", async () => {
  const [shape, other] = manyListings(4).filter(({ kind }) => kind === "panel") as [
    Listing,
    Listing,
  ];
  const id = shape.id;
  const octocat = { id: 583231, login: shape.author };
  // The same dark picture in every version; the light one changes and comes back.
  const SHOWN = [["dark", "day"], ["dark", "noon"], ["dark", "day"], ["dark", "dusk"], ["dark"]];
  const commit = (v: number) => String(v).repeat(40);
  const facts = (v: number): ItemFacts => ({
    id,
    commit: commit(v),
    skills: 0,
    cardParts: 0,
    panels: 1,
    pictures: (SHOWN[v] as string[]).map((sha256) => ({
      path: `${sha256}.png`,
      sha256,
      bytes: 1,
      width: 640,
      height: 1,
    })),
  });
  const upTo = (v: number): Listing => ({
    ...shape,
    versions: Array.from({ length: v + 1 }, (_, i) => ({
      version: `1.${i}.0`,
      commit: commit(i),
      listedOn: "2026-12-26",
    })),
  });
  const beside = { ...facts(0), id: other.id, commit: other.versions.at(-1)?.commit as string };
  let cases = 0;
  for (const order of orders(5)) {
    const hub = new FakeRegistry();
    const text = (content: string) => ({ content, mode: "100644" });
    hub.refs.registry = hub.commit([], {
      "index.json": text(indexText([other])),
      [listingPath(other.id)]: text(listingText(other)),
      [DETAILS_PATH]: text(JSON.stringify({ version: 1, items: [beside] })),
    });
    const gh = hub.client();
    let newest = -1;
    const down = new Set<string>();
    let shown: string[] = [];
    for (const step of order) {
      if (step === "list") {
        newest++;
        const listing = upTo(newest);
        const pull = hub.open(newest + 1, octocat, { [listingPath(id)]: listingText(listing) });
        const checked = {
          action: "review",
          head: pull.head.sha,
          author: octocat.id,
          listing,
          item: facts(newest),
        };
        const review = { result: "pass", reason: "" };
        expect(await settlePull({ gh, number: newest + 1, checked, review })).toBe("merged");
      } else if (step === "down") {
        const taken = settleDetails({ gh, checked: { action: "pictures-down", id } });
        if (newest < 0) await expect(taken).rejects.toThrow(`no listing has the id "${id}"`);
        else await taken;
        for (const picture of shown) down.add(picture);
      } else {
        const read = step === "read" ? Math.max(newest, 0) : 0;
        await settleDetails({ gh, checked: { action: "details", item: facts(read) } });
      }
      const items = readDetails(hub.files()[DETAILS_PATH]);
      const entry = items.find((each) => each.id === id);
      shown = (SHOWN[newest] ?? []).filter((picture) => !down.has(picture));
      expect(entry?.commit, order.join(", ")).toBe(newest < 0 ? undefined : commit(newest));
      expect(entry?.pictures?.map(({ sha256 }) => sha256) ?? [], order.join(", ")).toEqual(shown);
      expect(items.find((each) => each.id === other.id)).toEqual(beside);
    }
    cases++;
  }
  expect(cases).toBe(4 + 16 + 64 + 256 + 1_024);
});
