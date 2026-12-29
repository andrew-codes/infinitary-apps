import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, sep } from "node:path";
import { SESSION_COPY_FROM_MAX, type WorkOrderRequest, type WorkOrderResponse } from "@shared/work";
import { PLACED_COPY_CHUNK_BYTES } from "@shared/workIdentity";
import { describe, expect, it } from "vitest";
import {
  LINK_ROWS,
  outside,
  snapshot,
  swapForLink,
  writeFiles,
} from "../../../tests/helpers/folderTrip";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import {
  ANTIGRAVITY_TOKEN_FILE_NAME,
  ANTIGRAVITY_UNIFIED_TOKEN_FILE_NAME,
  applyAntigravityLink,
} from "../antigravity/antigravityFolder";
import { antigravityCrewHome } from "../antigravity/antigravityHomes";
import { PlacedTasks } from "../helper/placedTasks";
import { RecordCopy } from "./recordCopy";
import { WorkDevices } from "./workDevices";

/**
 * A placed task's record on its way home: the work computer's real copy
 * (`PlacedTasks.copy`) answers the home's real copy (`RecordCopy`) order by
 * order, as the connection carries them. Part copies-never-follow-links of
 * the approved structural-cures plan: neither end reads or writes a file
 * outside the record by way of a link, and the Antigravity sign-in stays
 * out on both ends (170935822b, 9c6fc326e4).
 */

const TASK = "a1b2c3d4";
const COMPUTER = "work-mini";
const SIGN_INS = [ANTIGRAVITY_TOKEN_FILE_NAME, ANTIGRAVITY_UNIFIED_TOKEN_FILE_NAME];

type Answer = WorkOrderResponse<"inf:session:copy">;

/** The home's copy of the task's record at `recordDir`, fed by `answer`. */
function homeCopy(
  recordDir: string,
  answer: (order: WorkOrderRequest<"inf:session:copy">[0]) => Promise<Answer>,
): RecordCopy {
  const devices = new WorkDevices();
  devices.attach({
    ask: async (_device, channel, args) => {
      if (channel !== "inf:session:copy") throw new Error(`asked ${channel}`);
      return answer((args as WorkOrderRequest<"inf:session:copy">)[0]);
    },
    onWorkDevice: () => () => {},
    onViewDevice: () => () => {},
  });
  return new RecordCopy(
    {
      task: TASK,
      deviceId: COMPUTER,
      devices,
      now: () => 0,
      log: () => {},
      following: () => false,
      callOpen: () => false,
    },
    recordDir,
  );
}

/** A work computer holding the task, the home's copy answered by it, and every file name it sent. */
function trip(root: string) {
  const tasks = new PlacedTasks(join(root, "work"));
  const sessions = tasks.ensure(TASK).sessions;
  const recordDir = join(root, "home", "sessions");
  const sent: string[] = [];
  const copy = homeCopy(recordDir, async (order) => {
    const answer = await tasks.copy(order.task, order.from, {
      withoutStaged: order.withoutStaged === true,
    });
    sent.push(...answer.files.map((file) => file.name));
    return answer;
  });
  return { sessions, recordDir, copy, sent };
}

/** A sent piece of a file whole, as an older work computer's answer carries it. */
function piece(name: string, text: string): Answer["files"][number] {
  const data = Buffer.from(text);
  return { name, size: data.length, offset: 0, data: data.toString("base64") };
}

function plainFilesUnder(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: "utf8" })
    .filter((name) => lstatSync(join(dir, name)).isFile())
    .map((name) => name.split(sep).join("/"))
    .sort();
}

describe("a placed task's record copied home", () => {
  it.each(LINK_ROWS)(
    "brings the record home and nothing reached through $row on the work computer",
    async ({ plant, plain }) => {
      const root = scratchDir("record-trip-work-");
      const outsideDir = outside(root);
      const before = snapshot(outsideDir);
      const { sessions, recordDir, copy } = trip(root);
      writeFiles(sessions, ["session-1.jsonl", "sub/notes.md"]);
      plant(join(sessions, "sub", "x"), outsideDir);

      await copy.copy();

      expect(plainFilesUnder(recordDir)).toEqual(
        plain ? ["session-1.jsonl", "sub/notes.md", "sub/x"] : ["session-1.jsonl", "sub/notes.md"],
      );
      expect(readFileSync(join(recordDir, "sub", "notes.md"), "utf8")).toBe(
        "content of sub/notes.md\n",
      );
      expect(snapshot(outsideDir)).toEqual(before);
    },
  );

  it.each(LINK_ROWS)(
    "writes nothing through $row at a sent name or a folder above it in the home's copy",
    async ({ plant }) => {
      const root = scratchDir("record-trip-home-");
      const outsideDir = outside(root);
      const before = snapshot(outsideDir);
      const { sessions, recordDir, copy } = trip(root);
      writeFiles(sessions, ["session-1.jsonl", "a.md", "sub/b.md"]);
      mkdirSync(recordDir, { recursive: true });
      plant(join(recordDir, "a.md"), outsideDir);
      plant(join(recordDir, "sub"), outsideDir);
      const home = snapshot(recordDir);

      await copy.copy();

      expect(snapshot(outsideDir)).toEqual(before);
      expect(snapshot(recordDir)).toEqual({
        ...home,
        "session-1.jsonl": "file content of session-1.jsonl\n",
      });
    },
  );

  // Review of part copies-never-follow-links: a refused file that filled an order's budget came back in every order.
  it.each(LINK_ROWS)(
    "goes on past a file over one order's budget it refuses at $row",
    async ({ plant }) => {
      const root = scratchDir("record-trip-refused-");
      const outsideDir = outside(root);
      const before = snapshot(outsideDir);
      const { sessions, recordDir, copy, sent } = trip(root);
      writeFileSync(join(sessions, "a.jsonl"), Buffer.alloc(PLACED_COPY_CHUNK_BYTES + 1, "a"));
      writeFiles(sessions, ["b.md"]);
      mkdirSync(recordDir, { recursive: true });
      plant(join(recordDir, "a.jsonl"), outsideDir);

      await copy.copy();

      expect(sent).toEqual(["a.jsonl", "b.md"]);
      expect(readFileSync(join(recordDir, "b.md"), "utf8")).toBe("content of b.md\n");
      expect(snapshot(outsideDir)).toEqual(before);
    },
  );

  // Review of part copies-never-follow-links: refused names pushed an order past what one order may name.
  it("names no more than one order may once refused names join a copy holding many staged files", async () => {
    const root = scratchDir("record-trip-refused-many-");
    const outsideDir = outside(root);
    const recordDir = join(root, "home", "sessions");
    writeFiles(recordDir, ["session-1.jsonl"]);
    for (let index = 0; index < SESSION_COPY_FROM_MAX - 1; index += 1)
      writeFiles(recordDir, [`staged/s1/skills/file-${index}.md`]);
    for (const name of ["a.md", "b.md"])
      symlinkSync(join(outsideDir, "file.md"), join(recordDir, name));
    const named: number[] = [];
    const answers: Answer[] = [
      { files: [piece("a.md", "first\n"), piece("b.md", "second\n")], more: true },
      { files: [], more: false },
    ];
    const copy = homeCopy(recordDir, async (order) => {
      named.push(order.from.length);
      return answers.shift() as Answer;
    });

    await copy.copy();

    expect(named).toHaveLength(2);
    expect(named.every((count) => count <= SESSION_COPY_FROM_MAX)).toBe(true);
  });

  it("writes nothing under a folder of the home's copy swapped for a link mid-copy", async () => {
    const root = scratchDir("record-trip-swap-");
    const outsideDir = outside(root);
    const before = snapshot(outsideDir);
    const recordDir = join(root, "home", "sessions");
    const answers: Answer[] = [
      { files: [piece("sub/one.md", "first\n")], more: true },
      { files: [piece("sub/two.md", "second\n")], more: false },
    ];
    const copy = homeCopy(recordDir, async () => {
      const next = answers.shift() as Answer;
      if (answers.length === 0) swapForLink(join(recordDir, "sub"), outsideDir);
      return next;
    });

    await copy.copy();

    expect(snapshot(outsideDir)).toEqual(before);
    expect(lstatSync(join(recordDir, "sub")).isSymbolicLink()).toBe(true);
  });
});

describe("the Antigravity sign-in on a record's way home", () => {
  const kinds = [
    { kind: "a symbolic link", platform: "linux" },
    { kind: "a hard link", platform: "win32" },
  ] as const;

  it.each(SIGN_INS.flatMap((name) => kinds.map((link) => ({ name, ...link }))))(
    "never sends $name the work computer holds as $kind",
    async ({ name, platform }) => {
      const root = scratchDir("record-trip-sign-in-");
      const account = join(root, "account", "antigravity-cli");
      mkdirSync(account, { recursive: true });
      writeFileSync(join(account, name), "fake-token-not-a-real-sign-in");
      const { sessions, recordDir, copy, sent } = trip(root);
      const program = join(await antigravityCrewHome(sessions), "antigravity-cli");
      applyAntigravityLink({ from: join(program, name), to: join(account, name) }, platform);
      writeFiles(program, ["conversations/c1.pb"]);
      writeFiles(sessions, ["session-1.jsonl"]);

      await copy.copy();

      // Nor its conversations beside it: a copy here would keep words from outside
      // that computer had removed (INF-17920).
      expect(sent).toEqual(["session-1.jsonl"]);
      expect(plainFilesUnder(recordDir)).toEqual(["session-1.jsonl"]);
    },
  );

  it.each(SIGN_INS)(
    "never sends %s the program wrote into the task's folder itself",
    async (name) => {
      const root = scratchDir("record-trip-own-");
      const { sessions, recordDir, copy, sent } = trip(root);
      const program = join(await antigravityCrewHome(sessions), "antigravity-cli");
      mkdirSync(program, { recursive: true });
      writeFileSync(join(program, name), "fake-token");
      writeFiles(sessions, ["session-1.jsonl"]);

      await copy.copy();

      expect(sent).toEqual(["session-1.jsonl"]);
      expect(plainFilesUnder(recordDir)).toEqual(["session-1.jsonl"]);
    },
  );

  // A work computer from before its copy left the sign-in out still sends
  // it, and a run on the home links the same name to the home's own account.
  it.each(kinds)(
    "leaves the home's own sign-in a run there linked as $kind as it was",
    async ({ platform }) => {
      const root = scratchDir("record-trip-older-");
      const account = join(root, "account", ANTIGRAVITY_TOKEN_FILE_NAME);
      mkdirSync(join(root, "account"), { recursive: true });
      writeFileSync(account, "fake-token-of-this-home");
      const recordDir = join(root, "home", "sessions");
      const link = join(
        await antigravityCrewHome(recordDir),
        "antigravity-cli",
        ANTIGRAVITY_TOKEN_FILE_NAME,
      );
      applyAntigravityLink({ from: link, to: account }, platform);
      const copy = homeCopy(recordDir, async () => ({
        files: [
          ...SIGN_INS.map((name) =>
            piece(`antigravity/antigravity-cli/${name}`, "fake-token-from-there"),
          ),
          piece("session-1.jsonl", '{"type":"user"}\n'),
        ],
        more: false,
      }));

      await copy.copy();

      expect(readFileSync(account, "utf8")).toBe("fake-token-of-this-home");
      if (platform === "win32") expect(statSync(link).ino).toBe(statSync(account).ino);
      else expect(lstatSync(link).isSymbolicLink()).toBe(true);
      expect(existsSync(join(dirname(link), ANTIGRAVITY_UNIFIED_TOKEN_FILE_NAME))).toBe(false);
      expect(readFileSync(join(recordDir, "session-1.jsonl"), "utf8")).toBe('{"type":"user"}\n');
    },
  );
});
