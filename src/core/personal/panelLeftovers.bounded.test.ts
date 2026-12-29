import { cpSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { GOOGLE_DATA_FENCE } from "@shared/outsideData";
import { X_DATA_FENCE } from "@shared/x";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { openInMemoryDatabase } from "../storage/db";
import { draftSlice } from "./draftSlices";
import { PanelKeptFiles } from "./panelKeptFiles";
import { PanelOutsideData } from "./panelOutsideData";
import { PersonalStore } from "./personalStore";

/**
 * INF-18744: "Google or X content past its days, or deleted by the person,
 * also goes from the store copy of a panel being changed and from the files a
 * panel that read such content kept." The app's own stores write everything
 * here, over a real database and real files.
 */

const DAY = 24 * 60 * 60 * 1000;
const OLDER_AT = Date.UTC(2026, 8, 20, 16, 5);
const LATER_AT = OLDER_AT + 10 * DAY;
const WRITTEN = { older: OLDER_AT, later: LATER_AT };

/** What each panel read; the clock read nothing from outside. */
const PANELS: Record<string, readonly string[]> = {
  mail: [GOOGLE_DATA_FENCE],
  posts: [X_DATA_FENCE],
  morning: [GOOGLE_DATA_FENCE, X_DATA_FENCE],
  notes: ["a-kind-no-longer-kept"],
  clock: [],
};

const EACH_SLICE = Object.keys(PANELS).flatMap((panel) => [panel, draftSlice(panel)]);

const fileName = (slice: string, when: string) => `${slice} ${when} invoice.pdf`;

/** A panel's file as its background work fetched it, then kept at that time. */
async function keep(filesRoot: string, slice: string, when: string, at: number, words: string) {
  const fetched = join(scratchDir("infinitary-panel-fetched-"), "fetched.pdf");
  writeFileSync(fetched, `%PDF-1.7\n${words}\n`);
  const kept = new PanelKeptFiles({ root: filesRoot, protectedPlaces: [], now: () => at });
  await kept.keep(slice, fetched, fileName(slice, when));
}

let everyFile: Promise<string> | undefined;

/** Each panel's and draft's older and later file, kept once by the app's own writer. */
function filesOfEveryPanel(): Promise<string> {
  everyFile ??= (async () => {
    const filesRoot = join(scratchDir("infinitary-panel-files-"), "panel-files");
    await Promise.all(
      EACH_SLICE.map(async (slice) => {
        for (const [when, at] of Object.entries(WRITTEN))
          await keep(filesRoot, slice, when, at, `${slice} ${when}`);
      }),
    );
    return filesRoot;
  })();
  return everyFile;
}

async function home() {
  const root = scratchDir("infinitary-panel-leftovers-");
  const filesRoot = join(root, "panel-files");
  cpSync(await filesOfEveryPanel(), filesRoot, { recursive: true });
  let now = OLDER_AT;
  const store = new PersonalStore(openInMemoryDatabase(), () => now);
  const kept = new PanelKeptFiles({ root: filesRoot, protectedPlaces: [] });
  const outside = new PanelOutsideData(join(root, "integrations"), store, kept);
  for (const [panel, reads] of Object.entries(PANELS)) {
    for (const [when, at] of Object.entries(WRITTEN)) {
      now = at;
      store.set(panel, when, { subject: `${panel} kept its ${when} answer` });
    }
    // What a build starts from (`loadDraft`): its panel's own store, copied with its times.
    store.copySlice(panel, draftSlice(panel));
    for (const label of reads) outside.noted(`yours:${panel}`, label, LATER_AT);
  }
  const folder = (slice: string) => join(filesRoot, encodeURIComponent(slice));
  return { store, kept, outside, folder, filesRoot };
}
type Home = Awaited<ReturnType<typeof home>>;

const held = async (at: Home) => ({
  stored: EACH_SLICE.flatMap((slice) =>
    at.store.list(slice).map((entry) => `${slice} ${entry.key}`),
  ).sort(),
  files: await files(at),
});

/** The kept files by name, once each folder holds the bytes its index names and no others. */
async function files({ kept, folder }: Home): Promise<string[]> {
  const found: string[] = [];
  for (const slice of EACH_SLICE) {
    const listed = await kept.list(slice);
    const copies = names(folder(slice)).filter((name) => !name.endsWith(".json"));
    expect([slice, copies.map((name) => name.slice(0, 32)).sort()]).toEqual([
      slice,
      listed.map((file) => file.id).sort(),
    ]);
    found.push(...listed.map((file) => file.name));
  }
  return found.sort();
}

function names(dir: string): string[] {
  try {
    return readdirSync(dir).sort();
  } catch {
    return [];
  }
}

/** A kind's moment, before which its words are due, and what it takes. */
const MOMENTS = {
  nothing: { cutoff: OLDER_AT, takes: [] },
  "the older": { cutoff: OLDER_AT + 1, takes: ["older"] },
  all: { cutoff: LATER_AT + 1, takes: ["older", "later"] },
} satisfies Record<string, { cutoff: number; takes: string[] }>;
type Moment = keyof typeof MOMENTS;
const EACH_MOMENT = Object.keys(MOMENTS) as Moment[];
const CASES = EACH_MOMENT.flatMap((google) => EACH_MOMENT.map((x) => ({ google, x })));

/** Each panel's entries, live and draft, that no kind it read takes. */
function stays(google: Moment, x: Moment): [slice: string, when: string][] {
  const taken: Record<string, string[]> = {
    [GOOGLE_DATA_FENCE]: MOMENTS[google].takes,
    [X_DATA_FENCE]: MOMENTS[x].takes,
  };
  return Object.entries(PANELS).flatMap(([panel, reads]) =>
    Object.keys(WRITTEN)
      .filter((when) => !reads.some((label) => taken[label]?.includes(when)))
      .flatMap((when): [string, string][] => [
        [panel, when],
        [draftSlice(panel), when],
      ]),
  );
}
const expected = (left: [slice: string, when: string][]) => ({
  stored: left.map((entry) => entry.join(" ")).sort(),
  files: left.map(([slice, when]) => fileName(slice, when)).sort(),
});

const cutoffs = (google: Moment, x: Moment) =>
  new Map([
    [GOOGLE_DATA_FENCE, MOMENTS[google].cutoff],
    [X_DATA_FENCE, MOMENTS[x].cutoff],
  ]);

describe("the draft store and the kept files of a panel that read words from outside", () => {
  it.each(CASES)(
    "go exactly when a kind the panel read is due: Google $google, X $x",
    async ({ google, x }) => {
      const at = await home();
      await at.outside.sweep(cutoffs(google, x));
      const left = stays(google, x);
      expect(await held(at)).toEqual(expected(left));
    },
  );

  it("go whole with the captain's delete, from every panel that read words from outside", async () => {
    const at = await home();
    await at.outside.deleteAll();
    const left: [string, string][] = Object.keys(WRITTEN).flatMap((when) => [
      ["clock", when],
      [draftSlice("clock"), when],
    ]);
    expect(await held(at)).toEqual(expected(left));
    expect(names(at.filesRoot)).toEqual(["clock", "clock%23draft"]);
    expect(at.outside.panels()).toEqual([]);
  });

  /** The mail panel alone, its older words due. */
  const OLDER_GOOGLE = cutoffs("the older", "nothing");
  const older = fileName("mail", "older");
  const later = fileName("mail", "later");
  const mailFiles = async (at: Home) => (await at.kept.list("mail")).map((file) => file.name);

  it("go by when a file was kept, not by its time on disk, which a move makes new", async () => {
    const at = await home();
    for (const name of names(at.folder("mail"))) {
      const today = new Date(LATER_AT + 5 * DAY);
      utimesSync(join(at.folder("mail"), name), today, today);
    }
    await at.outside.sweep(OLDER_GOOGLE);
    expect(await mailFiles(at)).toEqual([later]);
  });

  it("go by a file's time on disk where an earlier version kept it, still so after a move", async () => {
    const at = await home();
    const copyOf = async (name: string) => {
      const { id } = (await at.kept.list("mail")).find((file) => file.name === name) ?? { id: "" };
      return join(at.folder("mail"), names(at.folder("mail")).find((f) => f.startsWith(id)) ?? "");
    };
    for (const [name, time] of [
      [older, OLDER_AT],
      [later, LATER_AT],
    ] as const)
      utimesSync(await copyOf(name), new Date(time), new Date(time));
    rmSync(join(at.folder("mail"), "kept-at.json"));
    await at.outside.sweep(cutoffs("nothing", "nothing"));
    expect(await mailFiles(at)).toEqual([older, later]);

    const moved = new Date(LATER_AT + 5 * DAY);
    for (const name of [older, later]) utimesSync(await copyOf(name), moved, moved);
    await at.outside.sweep(OLDER_GOOGLE);
    expect(await mailFiles(at)).toEqual([later]);
  });

  it("stay for a file kept again since, under its newest name", async () => {
    const at = await home();
    await keep(at.filesRoot, "mail", "later again", LATER_AT, "mail older");
    await at.outside.sweep(OLDER_GOOGLE);
    expect(await mailFiles(at)).toEqual([later, fileName("mail", "later again")]);
  });

  it.each([
    { how: "whole", clean: (at: Home) => at.outside.deleteAll() },
    { how: "for one kind", clean: (at: Home) => at.outside.sweep(cutoffs("all", "nothing")) },
  ])("go for a file still being kept when the captain deletes, $how", async ({ clean }) => {
    const at = await home();
    let now = LATER_AT;
    const kept = new PanelKeptFiles({
      root: at.filesRoot,
      protectedPlaces: [],
      now: () => now,
    });
    const outside = new PanelOutsideData(scratchDir("infinitary-panel-reads-"), at.store, kept);
    outside.noted("yours:mail", GOOGLE_DATA_FENCE, LATER_AT);
    const fetched = join(at.filesRoot, "..", "fetched.pdf");
    writeFileSync(fetched, "%PDF-1.7\nstill being copied\n");
    const keeping = kept.keep("mail", fetched);
    now = LATER_AT + DAY;
    await clean({ ...at, kept, outside });
    await keeping;
    expect(names(at.folder("mail"))).toEqual([]);
  });

  it("go with what a copy cut short left in the panel's folder", async () => {
    const at = await home();
    const part = join(at.folder("mail"), "0123456789abcdef.part");
    writeFileSync(part, "%PDF-1.7\nhalf an invoice");
    utimesSync(part, new Date(OLDER_AT), new Date(OLDER_AT));
    await at.outside.sweep(OLDER_GOOGLE);
    expect(names(at.folder("mail"))).not.toContain("0123456789abcdef.part");
  });

  it("are tried again on the next sweep when a file could not be removed at the delete, and hold up no other panel", async () => {
    const at = await home();
    const fault = new Error("EBUSY: open in another program");
    let open = true;
    const drop: PanelKeptFiles["drop"] = async (slice, due) => {
      if (open && slice === "mail") throw fault;
      await at.kept.drop(slice, due);
    };
    const root = scratchDir("infinitary-panel-reads-");
    const outside = new PanelOutsideData(root, at.store, { drop });
    for (const panel of ["mail", "morning"])
      outside.noted(`yours:${panel}`, GOOGLE_DATA_FENCE, LATER_AT);

    await expect(outside.deleteAll()).rejects.toThrow(fault);
    expect(at.store.list("mail")).toEqual([]);
    expect(names(at.filesRoot)).toEqual(expect.not.arrayContaining(["morning", "mail%23draft"]));
    expect(await mailFiles(at)).toEqual([older, later]);

    open = false;
    // The next start's own reading of the list, with the cutoff the delete left.
    await new PanelOutsideData(root, at.store, { drop }).sweep(cutoffs("all", "nothing"));
    expect(names(at.filesRoot)).not.toContain("mail");
  });
});
