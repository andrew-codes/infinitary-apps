/**
 * What the public list says is inside an item, and a panel's pictures of itself (docs/public-ci.md,
 * "The registry"). The intent is the approved discovery plan's part "list-facts" (INF-19745, built as
 * INF-19767): details.json holds each item's commit, skills, card parts and panels, and a panel's
 * picture files; "the check job works these out from the files, never from the author's words";
 * "PNG, 640 pixels wide, at most 300 KB each, no hidden details"; "a panel without them is still
 * listed"; "a maintainer can take down a picture alone". The files are real folders judged by the
 * app's own listing check; GitHub and the reviewer are stand-ins.
 */

import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { deflateSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import { checkListed } from "../scripts/registry/check.ts";
import { DETAILS_PATH, readDetails } from "../scripts/registry/details.mjs";
import { PICTURE_REASON } from "../scripts/registry/rules.mjs";
import { settleDetails } from "../scripts/registry/settle.mjs";
import { startDetails } from "../scripts/registry/upkeep.mjs";
import type { Listing } from "../src/shared/listings";
import { pngOf, pngOfBytes } from "./helpers/pngs";
import type { FakeRegistry } from "./helpers/registryGitHub";
import {
  answering,
  COMMIT,
  DAY,
  file,
  index,
  LICENCE,
  listing,
  mona,
  octocat,
  panelFolder,
  registry,
  run,
  SAFE,
  startByHand,
  tools,
} from "./helpers/registryRun";
import { loadYamlFile } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

// Each case compiles a sample panel with the app's own compiler.
vi.setConfig({ testTimeout: 30_000 });

const DARK = pngOf(640, 400, { shade: 20 });
const LIGHT = pngOf(640, 400, { shade: 200 });
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const pictured = (path: string, bytes: Buffer) => ({
  path,
  sha256: sha256(bytes),
  bytes: bytes.length,
  width: 640,
  height: 400,
});
const both = { "preview-dark.png": DARK, "preview-light.png": LIGHT };
const details = (hub: FakeRegistry) => readDetails(hub.files()[DETAILS_PATH]);
const next = (value: Listing, version: string, commit: string): Listing => ({
  ...value,
  versions: [...value.versions, { version, commit, listedOn: DAY }],
});
/** The panel's folder as another version. */
const panelAt = (version: string, change: Record<string, Buffer> = {}) =>
  panelFolder({
    ...change,
    "manifest.json": JSON.stringify({ title: "Tokyo", size: "content", name: "octocat", version }),
  });

/** The app's own Lessons runbook as its author would share it, with one of the sample panels inside. */
function runbookFolder() {
  const dir = join(scratchDir("registry-runbook"), "tutor");
  cpSync(join(process.cwd(), "resources/runbooks/lessons"), dir, { recursive: true });
  cpSync(join(process.cwd(), "tests/fixtures/personal-skills/tokyo-clock"), join(dir, "clock"), {
    recursive: true,
  });
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const manifest = JSON.parse(readFileSync(join(dir, "runbook.json"), "utf8"));
  write(
    "runbook.json",
    JSON.stringify({
      ...manifest,
      id: "tutor",
      author: "octocat",
      version: "1.0.0",
      parts: "cards",
      panels: ["clock"],
    }),
  );
  write(
    "skills/spelling/SKILL.md",
    "---\nname: spelling\ndescription: Spell words.\n---\nSpell.\n",
  );
  write("cards/table.html", "<table></table>\n");
  write("cards/notes.md", "How to fill the table.\n");
  write("LICENSE.txt", LICENCE);
  return dir;
}

describe("details.json", () => {
  it("says what a runbook's files hold, whatever its listing says, and leaves the index as it was", async () => {
    const hub = registry();
    const value = listing({
      id: "tutor",
      kind: "runbook",
      name: "Tutor with 40 skills",
      description: "40 skills, 90 card parts and 12 panels.",
    });
    hub.open(1, octocat, file(value));
    expect(await run(hub, 1, { dir: runbookFolder() })).toBe("merged");
    const lessonParts = readdirSync("resources/runbooks/lessons/skills/lessons/parts");
    const html = lessonParts.filter((name) => name.endsWith(".html")).length;
    // The Lessons skill and spelling; the HTML parts of the first, and the table.
    expect(details(hub)).toEqual([
      { id: "tutor", commit: COMMIT, skills: 2, cardParts: html + 1, panels: 1 },
    ]);
    expect(index(hub)).toEqual([value]);
  });

  it("follows a listing's newest version, and stays as it is when the author takes it back", async () => {
    const hub = registry();
    hub.open(1, octocat, file(listing()));
    expect(await run(hub, 1, { dir: panelFolder(both) })).toBe("merged");
    const first = {
      id: "tokyo-clock",
      commit: COMMIT,
      skills: 0,
      cardParts: 0,
      panels: 1,
      pictures: [pictured("preview-dark.png", DARK), pictured("preview-light.png", LIGHT)],
    };
    expect(details(hub)).toEqual([first]);
    const second = next(listing(), "1.1.0", "a".repeat(40));
    hub.open(2, octocat, file(second));
    expect(await run(hub, 2, { dir: panelAt("1.1.0", { "preview-dark.png": LIGHT }) })).toBe(
      "merged",
    );
    const after = [
      { ...first, commit: "a".repeat(40), pictures: [pictured("preview-dark.png", LIGHT)] },
    ];
    expect(details(hub)).toEqual(after);
    hub.open(3, octocat, file({ ...second, withdrawn: { reason: "author" } }));
    expect(await run(hub, 3)).toBe("merged");
    expect(details(hub)).toEqual(after);
  });

  it("gains a listing a maintainer merged by hand, at the next hour's start", async () => {
    const hub = registry();
    hub.open(1, octocat, file(listing()));
    await run(hub, 1);
    const second = next(listing(), "1.1.0", "a".repeat(40));
    const byHand = { content: JSON.stringify(second), mode: "100644" };
    const byHandIndex = JSON.stringify({ version: 1, listings: [second] });
    hub.refs.registry = hub.commit([hub.refs.registry as string], {
      "details.json": { content: hub.files()["details.json"] as string, mode: "100644" },
      "index.json": { content: byHandIndex, mode: "100644" },
      "listings/tokyo-clock.json": byHand,
    });
    const gh = hub.client();
    expect(await startDetails({ gh })).toEqual(["tokyo-clock"]);
    expect(hub.dispatches).toEqual([{ details: "tokyo-clock" }]);
    const checked = await checkListed({
      gh,
      id: "tokyo-clock",
      tools: tools(panelAt("1.1.0", both)),
    });
    if (checked.action !== "details") throw new Error(checked.action);
    expect(await settleDetails({ gh, checked })).toBe("written");
    expect(details(hub)[0]).toMatchObject({ commit: "a".repeat(40), pictures: [{}, {}] });
    // Read once, it is not started again, and reading it again writes nothing.
    expect(await startDetails({ gh })).toEqual([]);
    expect(await settleDetails({ gh, checked })).toBe("nothing to change");
    expect(await checkListed({ gh, id: "../index", tools: tools("") })).toMatchObject({
      action: "done",
    });
  });
});

describe("a panel's preview", () => {
  it.each([
    ["none", {}, []],
    ["one theme alone", { "preview-light.png": LIGHT }, [pictured("preview-light.png", LIGHT)]],
    [
      "300,000 bytes, the most",
      { "preview-dark.png": pngOfBytes(300_000) },
      [{ ...pictured("preview-dark.png", pngOfBytes(300_000)), height: 460 }],
    ],
  ])("is listed with %s", async (_name, change, pictures) => {
    const hub = registry();
    hub.open(1, octocat, file(listing()));
    expect(await run(hub, 1, { dir: panelFolder(change) })).toBe("merged");
    expect(details(hub)[0]?.pictures).toEqual(pictures);
  });

  it.each([
    ["one byte over 300,000", pngOfBytes(300_001), "is 300,001 bytes"],
    ["another width", pngOf(641, 400), "is 641 pixels wide"],
    ["a comment", pngOf(640, 400, { parts: [["tEXt", "Author\0Mona"]] }), "details nobody"],
    ["where it was taken", pngOf(640, 400, { parts: [["eXIf", "MM\0*"]] }), "details nobody"],
    ["a program's own data", pngOf(640, 400, { parts: [["prVt", "x"]] }), "details nobody"],
    ["a color profile", pngOf(640, 400, { parts: [["iCCP", "My screen"]] }), "a color profile"],
    [
      "words in a part too long to be drawn",
      pngOf(640, 400, { parts: [["pHYs", "taken at home"]] }),
      "holds",
    ],
    [
      "words after its pixels",
      pngOf(640, 400, {
        pixels: (rows) => Buffer.concat([deflateSync(rows), Buffer.from("home")]),
      }),
      "not a whole PNG",
    ],
    [
      "pixels that do not unpack",
      pngOf(640, 400, { pixels: () => Buffer.from("no") }),
      "not a whole",
    ],
    ["a JPEG's bytes", readFileSync("tests/fixtures/registry-pictures/still.jpg"), "whole PNG"],
    ["pictures that move", readFileSync("tests/fixtures/registry-pictures/moving.png"), "moves"],
  ])("stops the listing when it holds %s", async (_name, bytes, why) => {
    const hub = registry();
    hub.open(1, octocat, file(listing()));
    const ask = async () => {
      throw new Error("a refused picture is not reviewed");
    };
    expect(await run(hub, 1, { dir: panelFolder({ "preview-light.png": bytes }), ask })).toBe(
      "refused",
    );
    expect(hub.comment(1)).toContain("preview-light.png");
    expect(hub.comment(1)).toContain(why);
    expect(details(hub)).toEqual([]);
  });

  it("is only the one at the top of the panel's folder", async () => {
    const dir = panelFolder();
    mkdirSync(join(dir, "old"));
    writeFileSync(join(dir, "old/preview-dark.png"), pngOf(320, 200));
    const hub = registry();
    hub.open(1, octocat, file(listing()));
    expect(await run(hub, 1, { dir })).toBe("merged");
    expect(details(hub)[0]?.pictures).toEqual([]);
  });
});

describe("a picture a maintainer looks at", () => {
  const listed = async () => {
    const hub = registry();
    hub.open(1, octocat, file(listing()));
    await run(hub, 1, { dir: panelFolder(both) });
    return hub;
  };

  it("is reported by the form's own reason, and reaches a maintainer though the files are harmless", async () => {
    const form = loadYamlFile(".github/ISSUE_TEMPLATE/listing-report.yml") as unknown as {
      body: { id?: string; attributes: { label?: string; options?: string[] } }[];
    };
    const reason = form.body.find(({ id }) => id === "reason")?.attributes;
    expect(reason?.label).toBe("Reason");
    expect(reason?.options).toContain(PICTURE_REASON);
    for (const [number, option, answer] of [
      [7, PICTURE_REASON, "maintainer"],
      [8, "It does something harmful", "kept"],
    ] as const) {
      const hub = await listed();
      hub.report(number, mona, `### Listing\n\ntokyo-clock\n\n### Reason\n\n${option}\n`);
      expect(await run(hub, number, { kind: "report", ask: answering(SAFE) })).toBe(answer);
      expect(hub.labels(number).includes("needs maintainer")).toBe(answer === "maintainer");
      expect(details(hub)[0]?.pictures).toHaveLength(2);
    }
  });

  it("is taken down alone, and is not listed again with another version", async () => {
    const hub = await listed();
    const before = { index: hub.files()["index.json"], listing: index(hub) };
    const gh = hub.client();
    const down = { action: "pictures-down" as const, id: "tokyo-clock" };
    expect(await settleDetails({ gh, checked: down })).toBe("written");
    expect(details(hub)[0]?.pictures).toEqual([]);
    expect(hub.files()["index.json"]).toBe(before.index);
    expect(await startDetails({ gh })).toEqual([]);
    expect(await settleDetails({ gh, checked: down })).toBe("nothing to change");
    const fixed = pngOf(640, 400, { shade: 90 });
    hub.open(2, octocat, file(next(listing(), "1.1.0", "a".repeat(40))));
    const dir = panelAt("1.1.0", { "preview-dark.png": DARK, "preview-light.png": fixed });
    expect(await run(hub, 2, { dir })).toBe("merged");
    expect(details(hub)[0]?.pictures).toEqual([pictured("preview-light.png", fixed)]);
  });

  it("comes down by the workflow's own start, which fails when it takes nothing down", async () => {
    const hub = await listed();
    const workflow = loadYamlFile(".github/workflows/registry.yml") as Parameters<
      typeof startByHand
    >[1];
    const start = (id: string) => startByHand(hub, workflow, { PICTURES_DOWN: id });
    const kept = hub.refs.registry;
    const mistyped = await start("tokyo-clok");
    expect(mistyped).toMatchObject({ ok: false });
    expect(mistyped.said).toContain('no listing has the id "tokyo-clok"');
    expect(hub.refs.registry).toBe(kept);
    expect(await start("tokyo-clock")).toEqual({ ok: true, said: "written" });
    expect(details(hub)[0]?.pictures).toEqual([]);
    expect(await start("tokyo-clock")).toEqual({ ok: true, said: "nothing to change" });
  });

  it("is not said to be down while the listed version is unread, or when there never was one", async () => {
    const down = { action: "pictures-down" as const, id: "tokyo-clock" };
    const none = registry();
    none.open(1, octocat, file(listing()));
    await run(none, 1);
    await expect(settleDetails({ gh: none.client(), checked: down })).rejects.toThrow(
      "lists no picture",
    );
    const { "details.json": _unread, ...files } = none.files();
    none.refs.registry = none.commit(
      [none.refs.registry as string],
      Object.fromEntries(
        Object.entries(files).map(([path, content]) => [path, { content, mode: "100644" }]),
      ),
    );
    await expect(settleDetails({ gh: none.client(), checked: down })).rejects.toThrow(
      "not in details.json yet",
    );
  });
});
