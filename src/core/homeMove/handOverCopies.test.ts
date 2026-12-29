import { chmodSync, mkdirSync, readlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { LINK_ROWS, outside, snapshot, writeFiles } from "../../../tests/helpers/folderTrip";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { bringTaskFolders } from "./handOverCopies";
import { HandOverJournal } from "./handOverJournal";

/**
 * INF-14422: handing a computer's work over to the first mate walked through
 * a staged skill's link and renamed the linked folder's files into the first
 * mate's task folder, emptying working copies and people's own skill folders.
 * The hand-over moves nothing outside the task folders and their aside folder.
 */

const STAGED_SKILLS = ["sessions", "staged", "s1", "project-skills", "skills"];

/** A service task folder and the first mate's folder for the same task, each holding one staged session. */
function taskFolders(root: string) {
  const work = join(root, "work", "tasks", "t1");
  const home = join(root, "home", "crewmates", "t1");
  for (const task of [work, home]) {
    mkdirSync(join(task, ...STAGED_SKILLS), { recursive: true });
    writeFileSync(join(task, "sessions", "s1.jsonl"), "{}\n");
  }
  return { work, home, aside: join(root, "aside", "crewmates", "t1") };
}

async function handOver(root: string, folders: ReturnType<typeof taskFolders>): Promise<void> {
  const journal = new HandOverJournal([], () => {}, join(root, "made-since"));
  await bringTaskFolders(folders.work, folders.home, folders.aside, journal);
}

describe("handing a task's folders over to the first mate", () => {
  it("moves the service's staged skill link as a link, the first mate's copy going aside", async () => {
    const root = scratchDir("infinitary-hand-over-links-");
    const skill = join(root, "work", "worktrees", "t1", ".claude", "skills", "design");
    writeFiles(skill, ["SKILL.md", "assets/fonts/latin.woff2"]);
    const before = snapshot(skill);
    const folders = taskFolders(root);
    LINK_ROWS.find(({ row }) => row.includes("junction"))?.plant(
      join(folders.work, ...STAGED_SKILLS, "design"),
      dirname(skill),
    );
    writeFiles(join(folders.home, ...STAGED_SKILLS, "design"), ["SKILL.md"]);

    await handOver(root, folders);

    expect(snapshot(skill)).toEqual(before);
    expect(readlinkSync(join(folders.home, ...STAGED_SKILLS, "design"))).toBe(
      join(dirname(skill), "folder"),
    );
    expect(snapshot(join(folders.aside, ...STAGED_SKILLS, "design"))).toEqual({
      "SKILL.md": "file content of SKILL.md\n",
    });
  });

  /**
   * Bounded check: every pair of what the service's side and the first
   * mate's side can hold at one path: nothing, a file, a folder, or each
   * row of the round-trip fixture. Folders outside the task folders read the
   * same after as before, and the service's entry lands at the first mate's
   * path as it was.
   */
  const KINDS = ["none", "file", "folder", ...LINK_ROWS.map(({ row }) => row)] as const;
  type Kind = (typeof KINDS)[number];

  function place(kind: Kind, at: string, outsideDir: string): void {
    mkdirSync(dirname(at), { recursive: true });
    if (kind === "file") writeFileSync(at, `file at ${at}\n`);
    else if (kind === "folder") writeFiles(at, ["inner.md", "deep/inner.md"]);
    else LINK_ROWS.find(({ row }) => row === kind)?.plant(at, outsideDir);
  }

  for (const workKind of KINDS)
    for (const homeKind of KINDS)
      it(`moves nothing outside the task folders: service ${workKind}, first mate ${homeKind}`, async () => {
        const root = scratchDir("infinitary-hand-over-bounded-");
        const outsides = [outside(join(root, "work-side")), outside(join(root, "home-side"))];
        const before = outsides.map((dir) => snapshot(dir));
        const folders = taskFolders(root);
        const workAt = join(folders.work, ...STAGED_SKILLS, "x");
        const homeAt = join(folders.home, ...STAGED_SKILLS, "x");
        place(workKind, workAt, outsides[0] as string);
        place(homeKind, homeAt, outsides[1] as string);
        const workEntry = snapshot(dirname(workAt));

        await handOver(root, folders);

        expect(outsides.map((dir) => snapshot(dir))).toEqual(before);
        if (workKind === "none") return;
        const landed = snapshot(dirname(homeAt));
        for (const [path, entry] of Object.entries(workEntry)) expect(landed[path]).toBe(entry);
      });

  // Review of part copies-never-follow-links: a folder that does not read left its files behind.
  it.runIf(process.platform !== "win32" && process.getuid?.() !== 0)(
    "passes on a task folder that does not read, so the hand-over takes itself back",
    async () => {
      const root = scratchDir("infinitary-hand-over-unread-");
      const folders = taskFolders(root);
      const locked = join(folders.work, "sessions", "locked");
      writeFiles(locked, ["notes.md"]);
      mkdirSync(join(folders.home, "sessions", "locked"), { recursive: true });
      chmodSync(locked, 0o000);
      try {
        await expect(handOver(root, folders)).rejects.toMatchObject({ code: "EACCES" });
      } finally {
        chmodSync(locked, 0o700);
      }
    },
  );
});
