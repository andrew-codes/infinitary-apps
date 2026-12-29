import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  harness,
  type InstallerHarness,
  manifest,
  PANEL,
} from "../../../tests/helpers/pluginInstallerHarness";
import { checkListing, type ListingSource } from "./listingCheck";

/**
 * The registry's check and the app give one verdict on the same files, for the same reason (the approved registry
 * plan: "the registry's workflow and the app judge a submission with the same code"). Each tree here goes through the
 * real installer and the real check; what each should answer is written by hand beside the tree. One answer differs on
 * purpose: a folder a person adds from may name no maker or version, which a listing always names
 * (docs/personal-panels.md, "Shipping it"; `folderMaker.bounded.test.ts` holds that rule for every place an add comes from).
 */

vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const RUNBOOKS = join(process.cwd(), "resources/runbooks");
const SAMPLES = join(process.cwd(), "tests/fixtures/personal-skills");
const LICENCE = "MIT License\n";

let h: InstallerHarness;
beforeAll(async () => {
  h = await harness();
});
afterAll(() => h.personal.dispose());

const NOT_ADDED = "Not added: ";
const check = (source: ListingSource) => checkListing(source, RUNBOOKS);

/** Both answers on one folder: undefined where it is taken, else the reason. */
async function bothOn(folder: string) {
  const said = await h.installer.install({ source: "path", spec: folder });
  const verdict = await check({ folder });
  return {
    installer: said.startsWith(NOT_ADDED) ? said.slice(NOT_ADDED.length) : undefined,
    listing: verdict.pass ? undefined : verdict.refusals.map((refusal) => refusal.why),
  };
}

function edit(path: string, change: Record<string, unknown>) {
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), ...change }));
}

describe("the listing check and the installer", () => {
  it.each(["crew-reports", "open-prs", "quota-glance", "token-watch", "tokyo-clock"])(
    "both take the sample panel %s",
    async (name) => {
      const dir = h.plugin(`sample-${name}`, { LICENSE: LICENCE });
      cpSync(join(SAMPLES, name), dir, { recursive: true });
      edit(join(dir, "manifest.json"), { name: "octocat", version: "1.0.0" });
      expect(await bothOn(dir)).toEqual({ installer: undefined, listing: undefined });
    },
  );

  it.each(["lessons", "sequences", "testing", "architecture"])(
    "both take a copy of the built-in runbook %s under its own name, and neither under the built-in's",
    async (name) => {
      const dir = h.plugin(`book-${name}`, { "LICENSE.txt": LICENCE });
      cpSync(join(RUNBOOKS, name), dir, { recursive: true });
      edit(join(dir, "runbook.json"), { author: "octocat", version: "1" });
      const taken = "that name is already taken or cannot name an added runbook.";
      expect(await bothOn(dir)).toEqual({ installer: taken, listing: [taken] });
      edit(join(dir, "runbook.json"), { id: `my-${name}` });
      expect(await bothOn(dir)).toEqual({ installer: undefined, listing: undefined });
    },
  );
});

/** One thing a tree may have wrong, and a part of the reason both must then give; none where both take it. */
type Variant = {
  name: string;
  reason?: string;
  /** The app takes it from a person's own folder; only a listing is refused for it. */
  folderTakes?: true;
  files?: Record<string, string>;
  link?: string;
};
const SERVER = "export default {};\n";

const PANEL_NAMES: Variant[] = [
  { name: "" },
  { name: "Bad_Name", reason: "cannot name a panel" },
  { name: "now", reason: "already one of the app's panels" },
];
const PANEL_MANIFESTS: Variant[] = [
  { name: "good manifest", files: { "manifest.json": manifest() } },
  { name: "no manifest", reason: "no readable manifest.json" },
  {
    name: "no version",
    reason: "names no author name and version",
    folderTakes: true,
    files: { "manifest.json": manifest({ version: undefined }) },
  },
  {
    name: "unknown field",
    reason: "not one this app reads",
    files: { "manifest.json": manifest({ stars: 5 }) },
  },
];
const PANEL_CODE: Variant[] = [
  { name: "good code", files: { "panel.tsx": PANEL } },
  { name: "no panel", reason: "no panel.tsx" },
  {
    name: "a Node module",
    reason: "does not build here",
    files: { "panel.tsx": `import "node:fs";\n${PANEL}` },
  },
];
const PANEL_EXTRAS: Variant[] = [
  { name: "nothing more" },
  { name: "server code", reason: "ships server code", files: { "server.ts": SERVER } },
  { name: "a link", reason: "holds a link (linked.ts)", link: "linked.ts" },
];

const book = (change: Record<string, unknown>) => ({
  name: "Tidy",
  description: "Keeps things tidy.",
  author: "octocat",
  version: "1",
  firstmate: "guide.md",
  ...change,
});
const BOOK_MANIFESTS: (Variant & { change?: Record<string, unknown> })[] = [
  { name: "good runbook" },
  { name: "no author", reason: "must name its author", change: { author: undefined } },
  { name: "a built-in's id", reason: "already taken", change: { id: "lessons" } },
  {
    name: "replaces nothing",
    reason: "it replaces is not available",
    change: { replaces: "none" },
  },
];
const BOOK_FILES: Variant[] = [
  { name: "its guide", files: { "guide.md": "Be tidy.\n" } },
  {
    name: "a script",
    reason: "run.sh is not one of those files",
    files: { "guide.md": "Be tidy.\n", "run.sh": "true\n" },
  },
  {
    name: "an automation",
    reason: "Only a built-in runbook or one of your own brings automations",
    files: { "guide.md": "Be tidy.\n", "rules/tidy.md": "Tidy up.\n" },
  },
  {
    name: "a link",
    reason: "holds a link (linked.md)",
    files: { "guide.md": "x" },
    link: "linked.md",
  },
];
const BOOK_PANELS: (Variant & { folder?: string })[] = [
  { name: "no panel" },
  {
    name: "a panel",
    folder: "clock",
    files: { "manifest.json": '{"title":"Clock"}', "panel.tsx": PANEL },
  },
  {
    name: "a panel with server code",
    reason: "a panel inside the runbook was refused: it ships server code",
    folder: "clock",
    files: { "manifest.json": '{"title":"Clock"}', "panel.tsx": PANEL, "server.ts": SERVER },
  },
  {
    name: "a panel folder no panel can take",
    reason: 'its panel folder "My_Clock" cannot name a panel',
    folder: "My_Clock",
    files: { "manifest.json": '{"title":"Clock"}', "panel.tsx": PANEL },
  },
];

/** Every tree of one choice from each list, taken only where each choice is good, else refused for one of its faults. */
async function agreeOn(trees: { folder: string; parts: Variant[] }[]) {
  for (const { folder, parts } of trees) {
    const label = parts.map((part) => part.name || "own name").join(", ");
    const reasons = parts.flatMap((part) => part.reason ?? []);
    const { installer, listing } = await bothOn(folder);
    if (reasons.length === 0) {
      expect({ installer, listing }, label).toEqual({ installer: undefined, listing: undefined });
      continue;
    }
    if (parts.some((part) => part.folderTakes)) {
      const others = parts.flatMap((part) => (part.folderTakes ? [] : (part.reason ?? [])));
      const said = (reason: string) => installer?.includes(reason);
      expect(
        others.length ? others.some(said) : installer === undefined,
        `${label}: ${installer}`,
      ).toBe(true);
      expect(listing, label).toHaveLength(1);
      expect(
        reasons.some((reason) => listing?.[0]?.includes(reason)),
        `${label}: ${listing}`,
      ).toBe(true);
      continue;
    }
    expect(listing, label).toEqual([installer]);
    expect(
      reasons.some((reason) => installer?.includes(reason)),
      `${label}: ${installer}`,
    ).toBe(true);
  }
}

describe("every mix of the faults below", () => {
  it("gets one answer from both as a panel", { timeout: 60_000 }, async () => {
    const trees: { folder: string; parts: Variant[] }[] = [];
    for (const name of PANEL_NAMES)
      for (const about of PANEL_MANIFESTS)
        for (const code of PANEL_CODE)
          for (const extra of PANEL_EXTRAS) {
            const parts = [name, about, code, extra];
            const own = `mix-${trees.length}`;
            const folder = h.plugin(name.name ? `${own}/${name.name}` : own, {
              LICENSE: LICENCE,
              ...about.files,
              ...code.files,
              ...extra.files,
            });
            if (extra.link) symlinkSync(join(folder, "LICENSE"), join(folder, extra.link));
            trees.push({ folder, parts });
          }
    expect(trees).toHaveLength(108);
    await agreeOn(trees);
  });

  it("gets one answer from both as a runbook", { timeout: 60_000 }, async () => {
    const trees: { folder: string; parts: Variant[] }[] = [];
    for (const about of BOOK_MANIFESTS)
      for (const files of BOOK_FILES)
        for (const panel of BOOK_PANELS) {
          const id = `book-mix-${trees.length}`;
          const folder = h.plugin(id, {
            "LICENSE.txt": LICENCE,
            "runbook.json": JSON.stringify({
              id,
              ...book(about.change ?? {}),
              ...(panel.folder ? { panels: [panel.folder] } : {}),
            }),
            ...files.files,
            ...Object.fromEntries(
              Object.entries(panel.files ?? {}).map(([name, text]) => [
                `${panel.folder}/${name}`,
                text,
              ]),
            ),
          });
          if (files.link) symlinkSync(join(folder, "guide.md"), join(folder, files.link));
          trees.push({ folder, parts: [about, files, panel] });
        }
    expect(trees).toHaveLength(64);
    await agreeOn(trees);
  });
});

describe("a refusal", () => {
  it("names the file and the fix in plain words where the app's own line is a parser's", async () => {
    const missing = h.plugin("missing-guide", {
      "LICENSE.txt": LICENCE,
      "runbook.json": JSON.stringify({ id: "missing-guide", ...book({}) }),
    });
    expect(await check({ folder: missing })).toEqual({
      pass: false,
      refusals: [
        {
          why: "runbook.json names guide.md, which is not in the folder.",
          file: "runbook.json",
          fix: "Add it at that path, or take its name out of runbook.json.",
        },
      ],
    });
    const broken = h.plugin("broken-book", { "LICENSE.txt": LICENCE, "runbook.json": "{" });
    expect(await check({ folder: broken })).toMatchObject({
      refusals: [{ why: "runbook.json is not JSON.", file: "runbook.json" }],
    });
    const unknown = h.plugin("unknown-field", {
      "LICENSE.txt": LICENCE,
      "guide.md": "x",
      "runbook.json": JSON.stringify({ id: "unknown-field", ...book({ name: 5 }) }),
    });
    const verdict = await check({ folder: unknown });
    expect(verdict).toMatchObject({ refusals: [{ file: "runbook.json" }] });
    expect(verdict.pass ? "" : verdict.refusals[0]?.why).toMatch(/^name must be /);
  });

  it("comes with the listing's own refusals, all at once", async () => {
    const folder = h.plugin("needs-work", {
      "manifest.json": manifest(),
      "panel.tsx": PANEL,
      "server.ts": 'const at = "/Users/octocat/notes";\n',
    });
    const verdict = await check({ folder });
    expect(verdict.pass ? [] : verdict.refusals.map((refusal) => refusal.file)).toEqual([
      "server.ts",
      "server.ts",
      "LICENSE",
    ]);
  });
});

describe("a repository at a commit", () => {
  const git = (repo: string, ...args: string[]) =>
    execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@t", ...args], {
      encoding: "utf8",
    }).trim();

  /** A repository holding one panel in a folder: whole at its first commit, with server code at its second. */
  function repository(name: string) {
    const repo = h.plugin(name, {
      "README.md": "Panels.\n",
      "panels/git-clock/LICENSE": LICENCE,
      "panels/git-clock/manifest.json": manifest(),
      "panels/git-clock/panel.tsx": PANEL,
    });
    mkdirSync(join(repo, "links"));
    symlinkSync("../panels/git-clock", join(repo, "links/clock"));
    git(repo, "init", "-q", "-b", "main");
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", "one");
    const good = git(repo, "rev-parse", "HEAD");
    writeFileSync(join(repo, "panels/git-clock/server.ts"), SERVER);
    git(repo, "add", ".");
    git(repo, "commit", "-q", "-m", "two");
    return { repo, good, bad: git(repo, "rev-parse", "HEAD") };
  }

  it("is judged at that commit and in that folder alone", async () => {
    const { repo, good, bad } = repository("panels-repo");
    const folder = "panels/git-clock";
    expect(await check({ repository: repo, commit: good, folder })).toEqual({
      pass: true,
      kind: "panel",
      id: "git-clock",
      version: "1.0.0",
    });
    expect(await check({ repository: repo, commit: bad, folder })).toMatchObject({
      pass: false,
      refusals: [{ file: "server.ts" }],
    });
    const why = async (source: ListingSource) => {
      const verdict = await check(source);
      return verdict.pass ? "passed" : verdict.refusals[0]?.why;
    };
    expect(await why({ repository: repo, commit: "main", folder })).toContain(
      "whole 40 characters",
    );
    expect(await why({ repository: repo, commit: good, folder: "../panels-repo" })).toContain(
      "not a folder inside the repository",
    );
    expect(await why({ repository: repo, commit: good, folder: "links/clock" })).toContain(
      "has no folder links/clock",
    );
    expect(await why({ repository: repo, commit: "0".repeat(40), folder })).toContain(
      "Could not fetch",
    );
  });

  it("is answered by the command, whose exit says which", { timeout: 60_000 }, () => {
    const { repo, good, bad } = repository("command-repo");
    const run = (...args: string[]) => {
      const { status, stdout } = spawnSync(
        process.execPath,
        ["scripts/listing-check.ts", ...args],
        { encoding: "utf8" },
      );
      return { status, stdout };
    };
    const at = (commit: string) => run(repo, "--commit", commit, "--folder", "panels/git-clock");
    expect(at(good)).toEqual({ status: 0, stdout: 'Pass: panel "git-clock" can be listed.\n' });
    const refused = at(bad);
    expect(refused.status).toBe(1);
    expect(refused.stdout).toMatch(
      /^Refused:\n- server\.ts: it ships server code .*\n {2}Fix: Take server\.ts out/,
    );
    expect(run().status).toBe(2);
  });
});
