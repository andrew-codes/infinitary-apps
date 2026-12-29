import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { STANDBY_HELLO_ORDER } from "@shared/standby";
import { describe, expect, it, onTestFinished } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { AGY_OWN_TOKEN_FILE_NAMES } from "../antigravity/antigravityFolder";
import { STANDBY_COPY, STANDBY_DIR, StandbyKeeper } from "../standby/keeper";
import { recordLooksHere, recordPlaces } from "../standby/lookThread";
import { openDatabase } from "../storage/db";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { clearArrivingSignIns, clearHomeSignIns } from "./ownSignIns";
import { ARRIVING_FILES, HOME_ARRIVING_DIR, listRecord, SIGN_IN_PLACES } from "./record";

/**
 * The written rule (docs/devices.md, "What stays"; docs/antigravity-client.md,
 * "One account on agy's own sign-in"): the Antigravity sign-in belongs to its
 * computer, so no copy or move holds it, while an open task's conversations
 * cross. Every sign-in here is a made-up line in a throwaway folder.
 */
const MADE_UP = "made-up sign-in\n";
const AGY = "sessions/antigravity/antigravity-cli";
const CONVERSATION = `${AGY}/conversations/c1.db`;

function put(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

function entriesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" }).sort();
}

/** A record folder with one task's own conversation and the program's beside it. */
function record(root = scratchDir("infinitary-own-sign-ins-"), task = "t1"): string {
  put(join(root, "crewmates", task, "sessions", "one.jsonl"), '{"line":1}\n');
  put(join(root, "crewmates", task, ...CONVERSATION.split("/")), "the program's conversation");
  return root;
}

/** Bounded check: every name, letter case, kind of file and place below, on both walks of the record. */
describe("the record's walks", () => {
  const NAMES = [
    ...AGY_OWN_TOKEN_FILE_NAMES,
    // Written beside the file before a rename, and with a database's ending.
    `${AGY_OWN_TOKEN_FILE_NAMES[0]}.tmp`,
    `${AGY_OWN_TOKEN_FILE_NAMES[0]}-wal`,
  ];
  const CASES = [(name: string) => name, (name: string) => name.toUpperCase()];
  const KINDS = {
    file: (_own: string, at: string) => writeFileSync(at, MADE_UP),
    "hard link": (own: string, at: string) => linkSync(own, at),
    link: (own: string, at: string) => symlinkSync(own, at),
  };
  const PLACES = [`crewmates/t1/${AGY}`, "firstmate/antigravity/antigravity-cli"];

  it("leave out the sign-in and nothing beside it, in all 48 cases", () => {
    let cases = 0;
    for (const place of PLACES)
      for (const name of NAMES)
        for (const cased of CASES)
          for (const [kind, make] of Object.entries(KINDS)) {
            const userData = record();
            const own = join(scratchDir("infinitary-own-sign-ins-agy-"), "token");
            writeFileSync(own, MADE_UP);
            const dir = join(userData, ...place.split("/"));
            mkdirSync(dir, { recursive: true });
            make(own, join(dir, cased(name)));
            const holds = ["crewmates/t1/sessions/one.jsonl", `crewmates/t1/${CONVERSATION}`];
            const said = `${place}/${cased(name)} as a ${kind}`;
            expect(
              listRecord(userData, null, { kinds: false })
                .map(({ path }) => path)
                .sort(),
              said,
            ).toEqual([...holds].sort());
            expect(recordLooksHere(recordPlaces(userData, null)).look([]).sort(), said).toEqual(
              [...holds].sort(),
            );
            cases++;
          }
    expect(cases).toBe(48);
  });

  it("carry a file of that name anywhere else, such as a task's evidence", () => {
    const path = `crewmates/t1/evidence/${AGY_OWN_TOKEN_FILE_NAMES[0]}.md`;
    expect(SIGN_IN_PLACES.test(path)).toBe(false);
  });
});

describe("a start", () => {
  const signIns = (root: string, task: string) =>
    AGY_OWN_TOKEN_FILE_NAMES.map((name) => join(root, "crewmates", task, ...AGY.split("/"), name));

  it("clears each open task's sign-in on the home, keeping its conversations and the program's own file", async () => {
    const userData = record();
    const db = openDatabase(userData);
    onTestFinished(() => void db.close());
    const tasks = new TaskService({ db });
    seedTask(tasks, { id: "t1", title: "Fix the footer", status: "idle" });
    const own = join(scratchDir("infinitary-own-sign-ins-agy-"), "token");
    writeFileSync(own, MADE_UP);
    const [file, linked] = signIns(userData, "t1") as [string, string];
    writeFileSync(file, MADE_UP);
    linkSync(own, linked);
    await clearHomeSignIns({ userData, crewmatesDir: join(userData, "crewmates") }, tasks);
    expect([file, linked].filter((each) => existsSync(each))).toEqual([]);
    expect(readFileSync(own, "utf8")).toBe(MADE_UP);
    expect(
      readFileSync(join(userData, "crewmates", "t1", ...CONVERSATION.split("/")), "utf8"),
    ).toBe("the program's conversation");
  });

  // An earlier version made the task's `antigravity-cli` a link to the account's own folder.
  it("follows no link out of a task's folder", async () => {
    const userData = scratchDir("infinitary-own-sign-ins-");
    const db = openDatabase(userData);
    onTestFinished(() => void db.close());
    const tasks = new TaskService({ db });
    seedTask(tasks, { id: "t1", title: "Fix the footer", status: "idle" });
    const account = scratchDir("infinitary-own-sign-ins-account-");
    const own = join(account, AGY_OWN_TOKEN_FILE_NAMES[0]);
    writeFileSync(own, MADE_UP);
    const cli = join(userData, "crewmates", "t1", ...AGY.split("/"));
    mkdirSync(dirname(cli), { recursive: true });
    symlinkSync(account, cli);
    await clearHomeSignIns({ userData, crewmatesDir: join(userData, "crewmates") }, tasks);
    expect(readFileSync(own, "utf8")).toBe(MADE_UP);
    expect(lstatSync(cli).isSymbolicLink()).toBe(true);
  });

  it("leaves none in any move's files in the work folder, and everything else there", async () => {
    const workDir = scratchDir("infinitary-own-sign-ins-work-");
    const moves = ["move-1", "move-2"].map((move) =>
      record(join(workDir, HOME_ARRIVING_DIR, move, ARRIVING_FILES)),
    );
    const firstmate = moves.map((files) =>
      join(files, "firstmate/antigravity/antigravity-cli", AGY_OWN_TOKEN_FILE_NAMES[0]),
    );
    for (const file of firstmate) mkdirSync(dirname(file), { recursive: true });
    const before = entriesUnder(workDir);
    for (const file of [...firstmate, ...moves.flatMap((files) => signIns(files, "t1"))])
      writeFileSync(file, MADE_UP);
    await clearArrivingSignIns(workDir, () => {});
    expect(entriesUnder(workDir)).toEqual(before);
  });

  it("leaves none in the copy a computer keeps, before it answers the home's first order", async () => {
    const workDir = scratchDir("infinitary-own-sign-ins-copy-");
    const copy = record(join(workDir, STANDBY_DIR, STANDBY_COPY));
    const before = entriesUnder(copy);
    for (const file of signIns(copy, "t1")) writeFileSync(file, MADE_UP);
    await new StandbyKeeper({ workDir, log: () => {} }).answer(STANDBY_HELLO_ORDER, []);
    expect(entriesUnder(copy)).toEqual(before);
  });
});
