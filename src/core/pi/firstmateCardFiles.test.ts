import { linkSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import type { FirstmateCardFolders, FirstmateCardTask } from "./cardImages";
import { createEmitCardTool, type EmittedCard } from "./cardTool";
import { piToolOf } from "./toolSpec";

/**
 * A first mate card's files (INF-16652's approved plan, part 1): the
 * captain's "your cards should be able to, like, pretty much do everything
 * the crewmate's cards can do". A first mate card's body or its files name a
 * file by absolute path in the evidence folder of a task the card names in
 * task_id or related; the copy goes under that task's id; any other path is
 * refused naming the folders it accepts, and a task on another computer is
 * refused with the way out (docs/live-prototype-security.md, "Who may declare").
 */

type AnyTool = {
  execute: (id: string, params: Record<string, unknown>) => Promise<unknown>;
};

/** A real 1 x 1 PNG, as a screenshot's bytes would be read. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
const LOG = "run 1: 12 passed, 0 failed\n";
const JSON_DATA = '{"rows":[{"week":"Dec 15","tasks":14}]}';

/**
 * Three tasks whose crewmates ran here (A, B, C) and one on another computer
 * (R), each with its evidence and cards folders under one crewmates folder,
 * as `crewmates/<taskId>/` lays them out.
 */
function fleet() {
  const crewmates = scratchDir("fm-card-files-");
  const outside = scratchDir("fm-card-files-outside-");
  const task = (taskId: string) => {
    const evidence = join(crewmates, taskId, "evidence");
    mkdirSync(evidence, { recursive: true });
    mkdirSync(join(crewmates, taskId, "temp"), { recursive: true });
    writeFileSync(join(evidence, "shot.png"), PNG);
    writeFileSync(join(evidence, "run.log"), LOG);
    writeFileSync(join(evidence, "rows.json"), JSON_DATA);
    return { taskId, evidence, dir: join(crewmates, taskId, "cards") };
  };
  const a = task("a1b2c3d4");
  const b = task("b5c6d7e8");
  const c = task("c9d0e1f2");
  // Its folder on the other computer, which this one never reads.
  const remoteEvidence =
    "/Users/someone/Library/Application Support/infinitary/crewmates/r7/evidence";
  writeFileSync(join(outside, "shot.png"), PNG);
  writeFileSync(join(outside, "run.log"), LOG);
  writeFileSync(join(outside, "rows.json"), JSON_DATA);
  writeFileSync(join(crewmates, a.taskId, "temp", "shot.png"), PNG);
  writeFileSync(join(crewmates, a.taskId, "temp", "run.log"), LOG);
  writeFileSync(join(crewmates, a.taskId, "temp", "rows.json"), JSON_DATA);
  mkdirSync(join(a.evidence, "to-c"));
  mkdirSync(join(a.evidence, "out"));
  mkdirSync(join(c.evidence, "to-a"));
  for (const name of ["shot.png", "run.log", "rows.json"]) {
    symlinkSync(join(c.evidence, name), join(a.evidence, "to-c", name));
    symlinkSync(join(outside, name), join(a.evidence, "out", name));
    symlinkSync(join(a.evidence, name), join(c.evidence, "to-a", name));
  }
  return { a, b, c, outside, remoteEvidence };
}

type Fleet = ReturnType<typeof fleet>;

/** The card's folders as the first mate's host builds them from the tasks it names. */
function foldersFor(world: Fleet, named: readonly ("A" | "B" | "R")[]): FirstmateCardFolders {
  const tasks: FirstmateCardTask[] = named.map((name) => {
    if (name === "R")
      return {
        taskId: "r7",
        ref: "INF-7",
        dir: join(world.a.dir, "..", "..", "r7", "cards"),
        elsewhere: "the MacBook",
        evidenceDir: world.remoteEvidence,
      };
    const task = name === "A" ? world.a : world.b;
    return { taskId: task.taskId, ref: name, evidenceDir: task.evidence, dir: task.dir };
  });
  return { tasks };
}

/**
 * Each place a path can point, with the task whose evidence folder really
 * holds it - worked out from where the fixture put the file, never from the
 * code - or null when no task's evidence folder does.
 */
const PLACES: {
  name: string;
  path: (world: Fleet, file: string) => string;
  holder: "A" | "B" | "C" | null;
  remote?: true;
}[] = [
  { name: "A's evidence", path: (w, f) => join(w.a.evidence, f), holder: "A" },
  { name: "B's evidence", path: (w, f) => join(w.b.evidence, f), holder: "B" },
  { name: "C's evidence", path: (w, f) => join(w.c.evidence, f), holder: "C" },
  { name: "A's temp folder", path: (w, f) => join(w.a.evidence, "..", "temp", f), holder: null },
  {
    name: "a symlink in A's evidence to C's",
    path: (w, f) => join(w.a.evidence, "to-c", f),
    holder: "C",
  },
  {
    name: "a symlink in A's evidence out",
    path: (w, f) => join(w.a.evidence, "out", f),
    holder: null,
  },
  {
    name: "a symlink in C's evidence to A's",
    path: (w, f) => join(w.c.evidence, "to-a", f),
    holder: "A",
  },
  { name: "a folder outside every task", path: (w, f) => join(w.outside, f), holder: null },
  { name: "a relative path", path: (_w, f) => f, holder: null },
  {
    name: "a file missing from A's evidence",
    path: (w) => join(w.a.evidence, "gone.png"),
    holder: null,
  },
  {
    name: "R's evidence on the other computer",
    path: (w, f) => join(w.remoteEvidence, f),
    holder: null,
    remote: true,
  },
];

const NAMINGS: ("A" | "B" | "R")[][] = [
  [],
  ["A"],
  ["B"],
  ["R"],
  ["A", "B"],
  ["A", "R"],
  ["B", "R"],
  ["A", "B", "R"],
];

/** How a card names one file: a picture in its body, a data block, or one of its files. */
const FIELDS = ["picture", "data", "file"] as const;
type Field = (typeof FIELDS)[number];

function callFor(field: Field, path: string, named: readonly ("A" | "B" | "R")[]) {
  const ids = named.map((name) => (name === "A" ? "A" : name === "B" ? "B" : "INF-7"));
  const naming = {
    ...(ids[0] !== undefined ? { task_id: ids[0] } : {}),
    ...(ids.length > 1 ? { related: ids.slice(1) } : {}),
  };
  const base = { title: "Proof from the crew", ...naming };
  if (field === "picture")
    return {
      ...base,
      body: `<p>Shown.</p><img src="${path}" alt="The settings screen after the change">`,
    };
  if (field === "data")
    return {
      ...base,
      body: `<figure aria-label="Tasks a week"><p data-n>14</p></figure><script type="application/json" src="${path}"></script>`,
    };
  return { ...base, body: "<p>The run's log is attached.</p>", files: [path] };
}

/** The id each kept copy names: a picture's, a data file's, or a card file's. */
function keptIds(card: EmittedCard, field: Field): string[] {
  if (field === "picture") return (card.pictures ?? []).map((picture) => picture.id);
  if (field === "file") return (card.files ?? []).map((file) => file.id);
  return [...card.body.matchAll(/app-frame:\/\/data\/([^"]+)\.json/g)].map(
    (match) => match[1] ?? "",
  );
}

function tool(
  world: Fleet,
  onCard: (card: EmittedCard) => string,
  protectedPlaces?: readonly string[],
) {
  return piToolOf(
    createEmitCardTool(onCard, undefined, {
      role: "firstmate",
      folders: (refs) => ({
        ...foldersFor(
          world,
          refs.map((ref) => (ref === "INF-7" ? "R" : (ref as "A" | "B"))),
        ),
        ...(protectedPlaces ? { protectedPlaces } : {}),
      }),
    }),
  ) as unknown as AnyTool;
}

describe("a first mate card's files", () => {
  it("shows a picture and keeps a file from a named task's evidence, under that task's id", async () => {
    const world = fleet();
    const cards: EmittedCard[] = [];
    const emit = tool(world, (card) => {
      cards.push(card);
      return "card-fm-1";
    });
    await emit.execute("t1", {
      title: "Proof from the crew",
      task_id: "A",
      related: ["B"],
      body: `<img src="${join(world.a.evidence, "shot.png")}" alt="The settings screen after the change">`,
      files: [join(world.b.evidence, "run.log")],
    });
    const [card] = cards;
    const [picture] = card?.pictures ?? [];
    const [file] = card?.files ?? [];
    expect(picture?.id.startsWith(`${world.a.taskId}-`)).toBe(true);
    expect(card?.body).toBe(
      `<img src="app-frame://images/${picture?.id}.png" alt="The settings screen after the change" width="1" height="1">`,
    );
    expect(readdirSync(world.a.dir)).toEqual([`${picture?.id}.png`]);
    expect(file).toMatchObject({
      name: "run.log",
      bytes: LOG.length,
      path: join(world.b.dir, `${file?.id}.file`),
    });
    expect(file?.id.startsWith(`${world.b.taskId}-`)).toBe(true);
  });

  it("refuses a path outside the named tasks' folders in words naming the folders it accepts", async () => {
    const world = fleet();
    const emit = tool(world, () => "card-fm-1");
    await expect(
      emit.execute("t1", {
        title: "Proof",
        task_id: "A",
        body: `<img src="${join(world.c.evidence, "shot.png")}" alt="A screen">`,
      }),
    ).rejects.toThrow(
      `Card picture refused: ${join(world.c.evidence, "shot.png")} is outside every folder this card may name. A first mate card names a file only by its absolute path in the evidence folder of a task it names in task_id or related: A (${world.a.evidence}).`,
    );
  });

  it("refuses a file of a task whose crewmate runs on another computer with the way out", async () => {
    const world = fleet();
    const emit = tool(world, () => "card-fm-1");
    await expect(
      emit.execute("t1", {
        title: "Proof",
        task_id: "INF-7",
        body: "<p>Log.</p>",
        files: [join(world.remoteEvidence, "run.log")],
      }),
    ).rejects.toThrow(
      `Card refused: ${join(world.remoteEvidence, "run.log")} is kept on the MacBook, where INF-7's crewmate runs; ask that task's crewmate to show it on its own card.`,
    );
  });

  // A crewmate's card file is never one of the app's own sign-ins or keys
  // (keepCardFiles, protectedPlaces); a first mate card's file is held to the
  // same, so a hard link to one left in a named task's evidence is refused.
  it("refuses a file in a named task's evidence that is a hard link to the app's own keys", async () => {
    const world = fleet();
    const keys = join(scratchDir("fm-card-files-app-"), "secrets.json");
    writeFileSync(keys, '{"token":"stand-in"}');
    const linked = join(world.a.evidence, "keys.log");
    linkSync(keys, linked);
    const onCard = vi.fn((_card: EmittedCard) => "card-fm-1");
    await expect(
      tool(world, onCard, [keys]).execute("t1", {
        title: "Proof",
        task_id: "A",
        body: "<p>Log.</p>",
        files: [linked],
      }),
    ).rejects.toThrow(
      `Card refused: ${linked} is protected. The files command never copies the app's own sign-ins or keys.`,
    );
    expect(onCard).not.toHaveBeenCalled();
  });

  /**
   * Formal verification, bounded check. The rule: a first mate card's file
   * comes only from the evidence folder of a task the card names. Every
   * place a path can point (eleven, symlinks and another computer included)
   * x every set of named tasks from A, B and the other computer's R (eight)
   * x every way a card names a file (picture, data block, file): 264 cases,
   * each through the real emit_card tool and file checks on real folders.
   */
  it("keeps a file only from the evidence folder of a task the card names, in every case", async () => {
    const world = fleet();
    const names = ["shot.png", "rows.json", "run.log"];
    let cases = 0;
    for (const place of PLACES)
      for (const named of NAMINGS)
        for (const field of FIELDS) {
          const file = names[field === "picture" ? 0 : field === "data" ? 1 : 2] as string;
          const path = place.path(world, file);
          const holder = place.holder;
          const accepted = holder !== null && holder !== "C" && named.includes(holder);
          const onCard = vi.fn((_card: EmittedCard) => "card-fm-1");
          const call = tool(world, onCard).execute(`c${cases}`, callFor(field, path, named));
          const label = `${place.name}, named [${named.join(", ")}], as a ${field}`;
          cases += 1;
          if (!accepted) {
            await expect(call, label).rejects.toThrow(
              place.remote && named.includes("R")
                ? /is kept on the MacBook/
                : /may name|not found|not an absolute path/,
            );
            expect(onCard, label).not.toHaveBeenCalled();
            continue;
          }
          await call;
          const card = onCard.mock.calls[0]?.[0] as EmittedCard;
          const owner = holder === "A" ? world.a : world.b;
          const ids = keptIds(card, field);
          expect(ids, label).toHaveLength(1);
          expect(ids[0]?.startsWith(`${owner.taskId}-`), label).toBe(true);
        }
    expect(cases).toBe(PLACES.length * NAMINGS.length * FIELDS.length);
    // Nothing was ever copied under a task the cards could not name.
    expect(() => readdirSync(world.c.dir)).toThrow();
  });
});
