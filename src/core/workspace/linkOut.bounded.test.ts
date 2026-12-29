import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { linkOutOf } from "./linkOut";

/**
 * The rule, from the ask that a reused working copy never starts a task with
 * a node_modules that leads outside it while the links workspaces and pnpm
 * make inside it are kept: a copy is refused exactly when a link at or under
 * a node_modules of it ends outside it. Every place below is tried with every
 * target, written both ways a link can be.
 */

/** Where package managers put links, and where a person puts one by hand. */
const PLACES = [
  "node_modules",
  "packages/web/node_modules",
  "node_modules/greeting",
  "node_modules/@scope/greeting",
  "node_modules/.pnpm",
  "node_modules/.pnpm/greeting@1.0.0/node_modules/farewell",
  "packages/web/node_modules/greeting",
];

/** Each target beside the copy at `copy/`, and whether a link to it leaves the copy. */
const TARGETS = [
  { to: "copy/packages/api", out: false },
  { to: "copy/packages/api/dist/not-built.js", out: false },
  { to: "copy/hop-inside", out: false },
  { to: "person/node_modules", out: true },
  { to: "person/not-there", out: true },
  { to: "copy-two/node_modules", out: true },
  { to: "copy/hop-outside", out: true },
  { to: "copy/hop-nowhere", out: true },
  { to: ".", out: true },
];

function layout(): string {
  const top = scratchDir("infinitary-link-out-");
  for (const dir of ["copy/packages/api", "person/node_modules", "copy-two/node_modules"])
    mkdirSync(join(top, dir), { recursive: true });
  symlinkSync(join(top, "copy/packages/api"), join(top, "copy/hop-inside"));
  symlinkSync(join(top, "person/node_modules"), join(top, "copy/hop-outside"));
  symlinkSync(join(top, "person/not-there"), join(top, "copy/hop-nowhere"));
  return top;
}

describe("a link in a working copy's node_modules that leads outside the copy", () => {
  it("is found at every place, for every target, and no link that stays inside is", async () => {
    let cases = 0;
    for (const place of PLACES)
      for (const { to, out } of TARGETS)
        for (const written of ["absolute", "relative"]) {
          const top = layout();
          const link = join(top, "copy", place);
          mkdirSync(dirname(link), { recursive: true });
          const target = join(top, to);
          symlinkSync(written === "absolute" ? target : relative(dirname(link), target), link);
          const found = await linkOutOf(join(top, "copy"));
          expect(found !== null, `${place} -> ${to} (${written})`).toBe(out);
          cases += 1;
        }
    expect(cases).toBe(126);
  });

  it("is not a link outside every node_modules, nor a plain dependency folder", async () => {
    const top = layout();
    mkdirSync(join(top, "copy/node_modules/greeting"), { recursive: true });
    writeFileSync(join(top, "copy/node_modules/greeting/index.js"), "module.exports = 1;\n");
    expect(await linkOutOf(join(top, "copy"))).toBeNull();
  });

  it("is a link that only leads to itself, which nothing can follow", async () => {
    const top = layout();
    symlinkSync("node_modules", join(top, "copy/node_modules"));
    expect(await linkOutOf(join(top, "copy"))).toContain("node_modules");
  });
});
