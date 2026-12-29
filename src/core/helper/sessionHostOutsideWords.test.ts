import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { GOOGLE_DATA_KEPT } from "@shared/integrations";
import { fencedAnswer, GOOGLE_DATA_FENCE } from "@shared/outsideData";
import { outsideDataDeletedNote } from "@shared/savedOutsideData";
import { type PlacedSpec, placedTaskFolders } from "@shared/work";
import { describe, expect, it } from "vitest";
import { scriptedClaudeWorld } from "../../../tests/helpers/scriptedClaudeContract";
import { model, placed, sessionHostHooks, TASK } from "../../../tests/helpers/sessionHostWorld";
import type { RunningOutput } from "../jobs/jobManager";
import { appendOverflow, JOB_OUTPUT_TAG, overflowFilePath } from "../overflow";
import { serveAnswerFiles } from "../session/answerFiles";
import type { BoundTool } from "../session/tools";
import { PlacedTasks } from "./placedTasks";

/**
 * Words from outside a computer that runs work saved apart from a
 * conversation (`tests/helpers/sessionHostWorld.ts`), and the home's order
 * that replaces the due ones (`inf:session:delete-outside`).
 */

sessionHostHooks();

type World = Awaited<ReturnType<typeof placed>>;

const NOTE = outsideDataDeletedNote(GOOGLE_DATA_KEPT.what);
const DAY = 24 * 60 * 60 * 1000;
const READ = Date.UTC(2026, 9, 28, 17, 30);
const BEFORE = "Building the October invoices.";
const AFTER = "42 invoices built.";
/** One read of a message the crewmate made, as the integrations command prints it. */
const LENA = fencedAnswer(
  JSON.stringify({
    from: "Lena Ortiz <lena@ortiz-studio.com>",
    subject: "Invoice 2214 for the October shoot",
    body: "Hi Ada,\n\nThe invoice for the October shoot is attached. Payment is due by Nov 4.",
  }),
  { label: GOOGLE_DATA_FENCE, value: "8c70499a67b71008", at: READ },
);
const PRINTED = `${BEFORE}\n${LENA}\n${AFTER}\n`;

const rootOf = (at: World) => placedTaskFolders(join(at.dataDir, "tasks"), TASK).root;

/** The home's order at `now`, with what the crewmate read by `now` less the kept days due. */
const deleteOutside = (at: World, now: number, n = 1) =>
  at.order("inf:session:delete-outside", [
    {
      orderId: `outside:${n}`,
      task: TASK,
      kinds: [{ label: GOOGLE_DATA_FENCE, until: now - GOOGLE_DATA_KEPT.days * DAY, note: NOTE }],
      legacy: [],
      holdReopen: true,
    },
  ]);

/** A conversation that ran one turn there and rests. */
async function rested(options: Parameters<typeof placed>[0] = {}): Promise<World> {
  const at = await placed(options);
  await at.open();
  model([{ text: "Answered Lena." }]);
  await at.order("inf:session:prompt", [{ orderId: "rows:1", task: TASK, text: "Answer Lena." }]);
  await at.ended(1);
  return at;
}

function written(file: string, text: string): string {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
  return file;
}

/**
 * What each request of one kind that says `says` said, from a new connection
 * on: the home takes the first of them and never answers it.
 */
async function unansweredOnce(at: World, kind: string, says: string): Promise<string[]> {
  const asked: string[] = [];
  const { dispatch } = at.home;
  at.home.dispatch = (async (channel, args, actor) => {
    const said = JSON.stringify(args);
    if (channel !== kind || !said.includes(says)) return dispatch(channel, args, actor);
    asked.push(said);
    return asked.length === 1 ? new Promise(() => {}) : dispatch(channel, args, actor);
  }) as typeof dispatch;
  await at.dropAndReturn();
  return asked;
}

/** What each place holds, saved by the app's own writer of it where the app is the writer. */
const PLACES: Record<string, (at: World) => Promise<string>> = {
  "a long command's output in command-output/": async (at) => {
    const dir = new PlacedTasks(at.dataDir).jobRowStore.outputDir?.(TASK);
    const file = overflowFilePath(JOB_OUTPUT_TAG, "3f9a1c07", dir);
    appendOverflow(file, PRINTED);
    return file;
  },
  "a long tool answer in temp/answers/": async (at) => {
    const temp = join(rootOf(at), "temp");
    const tool = {
      name: "tasks",
      run: async () => ({ text: `${PRINTED}${"The invoice table goes on. ".repeat(2_000)}` }),
    } as Partial<BoundTool> as BoundTool;
    await serveAnswerFiles([tool], temp)[0]?.run({});
    const dir = join(temp, "answers");
    return join(dir, readdirSync(dir)[0] ?? "missing");
  },
  "a Claude client's background command output": async (at) =>
    written(
      join(rootOf(at), "temp", "claude-502", "-work", "b0cd136b", "tasks", "b7k2x9qpd.output"),
      PRINTED,
    ),
  // Claude client 2.1.234 for Windows names its scratch folder without a user's number.
  "that output on a Windows PC": async (at) =>
    written(
      join(rootOf(at), "temp", "claude", "C--work", "b0cd136b", "tasks", "b7k2x9qpd.output"),
      PRINTED,
    ),
  "that output in working files kept longer than a week": async (at) => {
    const temp = join(rootOf(at), "temp");
    const output = join("claude-502", "-work", "b0cd136b", "tasks", "b7k2x9qpd.output");
    written(join(temp, output), PRINTED);
    await new PlacedTasks(at.dataDir).kept.keepTemp(TASK, temp, {
      key: "INV-2",
      title: "File the invoice",
      closedAt: READ,
      at: READ,
      until: READ + 365 * DAY,
    });
    return join(at.dataDir, "kept-files", "INV-2", "temp", output);
  },
};

describe("words from outside saved apart from a conversation on a computer that runs work", () => {
  // INF-17915: "Google or X content past its days, or deleted by the person,
  // also goes from the long command output and long answers saved in live
  // places", and "Delete only expired or deleted passages, never the text
  // around them".
  it.each(Object.keys(PLACES))("go once due from %s, and nothing around them", async (place) => {
    const at = await rested();
    const file = (await PLACES[place]?.(at)) ?? "missing";
    const saved = readFileSync(file, "utf8");
    expect(saved).toContain("Payment is due by Nov 4");

    await deleteOutside(at, READ + 29 * DAY, 1);
    expect(readFileSync(file, "utf8")).toBe(saved);

    await deleteOutside(at, READ + 31 * DAY, 2);
    expect(readFileSync(file, "utf8")).toContain(`${BEFORE}\n${NOTE}\n${AFTER}`);
    expect(readFileSync(file, "utf8")).not.toContain("Lena");
  });

  // INF-19921: a first mate that took over may know of no file saved here before it did, so its
  // order lists none and the answer that saved one is all that says it is there.
  it("take along the saved file they name, or wait with it", async () => {
    const at = await rested();
    const handover = join(rootOf(at), "temp", "handover");
    const file = written(join(handover, "0123456789abcdef-invoice-2214.pdf"), "made-up bytes");
    const brief = written(join(handover, "00112233445566aa-brief.pdf"), "made-up bytes");
    const answer = fencedAnswer(
      JSON.stringify({ name: "00112233445566aa-brief.pdf", path: file }),
      {
        label: GOOGLE_DATA_FENCE,
        value: "8c70499a67b71008",
        at: READ,
      },
    );
    const said = written(join(rootOf(at), "temp", "answers", "tasks-7f3a.txt"), `${answer}\n`);
    // Stands in on every system for a file another program holds open: a folder with something in it is not removed.
    rmSync(file);
    written(join(file, "held"), "made-up bytes");
    await expect(deleteOutside(at, READ + 31 * DAY, 1)).rejects.toThrow();
    expect(readFileSync(said, "utf8")).toContain("invoice-2214.pdf");

    rmSync(file, { recursive: true });
    written(file, "made-up bytes");
    await deleteOutside(at, READ + 31 * DAY, 2);
    expect(readFileSync(said, "utf8")).toBe(`${NOTE}\n`);
    expect(existsSync(file)).toBe(false);
    expect(existsSync(brief)).toBe(true);
  });

  // INF-19921: the same file saved again keeps its one name, and its days start over.
  it.each([
    { newer: "a newer answer", from: 0 },
    // As a shell leaves a long output, which is then dated by its file.
    { newer: "the end of a newer answer", from: 40 },
  ])("leave the saved file they name while $newer names it too", async ({ from }) => {
    const at = await rested();
    const file = written(
      join(rootOf(at), "temp", "handover", "0123456789abcdef-invoice-2214.pdf"),
      "made-up bytes",
    );
    const saved = (name: string, read: number, cut = 0) => {
      const fence = { label: GOOGLE_DATA_FENCE, value: "8c70499a67b71008", at: read };
      const answer = fencedAnswer(JSON.stringify({ path: file }), fence);
      const text = cut ? answer.slice(answer.indexOf("[[") + cut) : answer;
      const path = written(join(rootOf(at), "temp", "answers", name), text);
      utimesSync(path, new Date(read), new Date(read));
      return path;
    };
    const first = saved("tasks-7f3a.txt", READ);
    const second = saved("tasks-9c1d.txt", READ + 24 * DAY, from);

    await deleteOutside(at, READ + 31 * DAY, 1);
    expect(readFileSync(first, "utf8")).toBe(NOTE);
    expect(readFileSync(second, "utf8")).toContain("invoice-2214.pdf");
    expect(existsSync(file)).toBe(true);

    await deleteOutside(at, READ + 55 * DAY, 2);
    expect(readFileSync(second, "utf8")).toBe(NOTE);
    expect(existsSync(file)).toBe(false);
  });

  // The first mate: "a running command may still write them. Wait until the
  // task has no turn and no background work."
  it("stay in a running command's output, which its home hears, and go once it ends", async () => {
    const running: RunningOutput[] = [];
    const at = await rested({ runningOutputs: () => running });
    const file = (await PLACES["a long command's output in command-output/"]?.(at)) ?? "missing";
    const saved = readFileSync(file, "utf8");
    running.push({ text: AFTER, file });
    expect(await deleteOutside(at, READ + 31 * DAY, 1)).toEqual({ status: "waiting", files: [] });
    expect(readFileSync(file, "utf8")).toBe(saved);

    running.length = 0;
    expect(await deleteOutside(at, READ + 31 * DAY, 2)).toEqual({ status: "changed", files: [] });
    expect(readFileSync(file, "utf8")).toBe(`${BEFORE}\n${NOTE}\n${AFTER}\n`);
  });

  it("go once due from a steer no turn read, whose event stays the newest in outbox.jsonl", async () => {
    const claude = await scriptedClaudeWorld();
    const at = await placed({ claude });
    const spec: PlacedSpec = { ...at.spec, binding: { backend: "claude" }, model: claude.model };
    claude.answer("hang");
    await at.order("inf:session:open", [{ orderId: "open:1", task: TASK, spec }]);
    await at.order("inf:session:prompt", [{ orderId: "rows:1", task: TASK, text: "Look." }]);
    await claude.reached();
    // A rule that hears new mail steers the crewmate at work, and the captain stops it before it read that.
    await at.order("inf:session:steer", [{ orderId: "steer:1", task: TASK, text: PRINTED }]);
    await at.order("inf:session:abort", [{ orderId: "stop:1", task: TASK }]);
    await at.ended(1);
    const outbox = join(rootOf(at), "outbox.jsonl");
    // The state a trim's rewrite carries, before the events, is no event.
    const events = () =>
      readFileSync(outbox, "utf8")
        .trimEnd()
        .split("\n")
        .filter((line) => (JSON.parse(line) as { seq?: number }).seq !== undefined);
    await expect.poll(() => events().length).toBe(1);
    const [saved = ""] = events();
    expect(saved).toContain("Payment is due by Nov 4");

    await deleteOutside(at, READ + 29 * DAY, 1);
    expect(readFileSync(outbox, "utf8")).toContain("Payment is due by Nov 4");

    await deleteOutside(at, READ + 31 * DAY, 2);
    const event = JSON.parse(saved);
    expect(events().map((line) => JSON.parse(line))).toEqual([
      {
        ...event,
        event: { ...event.event, undelivered: [`${BEFORE}\n${NOTE}\n${AFTER}\n`] },
      },
    ]);
  });

  it("go once due from an ended command's row in jobs.json, which its home has not answered", async () => {
    const at = await rested();
    at.home.hold("inf:work:job-exit");
    at.host().jobExit({
      jobId: "3f9a1c07",
      ownerId: TASK,
      command: "node build-invoices.js",
      exitCode: 0,
      durationMs: 74_000,
      tail: PRINTED,
    });
    const jobs = join(rootOf(at), "jobs.json");
    await expect.poll(() => existsSync(jobs)).toBe(true);
    expect(JSON.parse(readFileSync(jobs, "utf8"))[0].exit.tail).toBe(PRINTED);

    await deleteOutside(at, READ + 29 * DAY, 1);
    expect(JSON.parse(readFileSync(jobs, "utf8"))[0].exit.tail).toBe(PRINTED);

    await deleteOutside(at, READ + 31 * DAY, 2);
    expect(JSON.parse(readFileSync(jobs, "utf8"))[0].exit.tail).toBe(
      `${BEFORE}\n${NOTE}\n${AFTER}\n`,
    );
  });

  // INF-18710: a request already asked is sent again after a drop, from memory.
  it("are not sent again after a drop with an event the home had not answered", async () => {
    const claude = await scriptedClaudeWorld();
    const at = await placed({ claude });
    const asked = await unansweredOnce(at, "inf:work:events", '"undelivered"');
    const spec: PlacedSpec = { ...at.spec, binding: { backend: "claude" }, model: claude.model };
    claude.answer("hang");
    await at.order("inf:session:open", [{ orderId: "open:1", task: TASK, spec }]);
    await at.order("inf:session:prompt", [{ orderId: "rows:1", task: TASK, text: "Look." }]);
    await claude.reached();
    await at.order("inf:session:steer", [{ orderId: "steer:1", task: TASK, text: PRINTED }]);
    await at.order("inf:session:abort", [{ orderId: "stop:1", task: TASK }]);
    await expect.poll(() => asked.length).toBe(1);
    expect(asked[0]).toContain("Payment is due by Nov 4");

    await deleteOutside(at, READ + 31 * DAY);
    await at.dropAndReturn();
    await at.ended(1);
    expect(asked[1]).toContain(NOTE);
    expect(asked[1]).not.toContain("Payment is due by Nov 4");
  });

  it("are not sent again after a drop with a command's end cut before the words' opening mark", async () => {
    const at = await rested();
    const tail = PRINTED.slice(PRINTED.indexOf("Payment is due"));
    new PlacedTasks(at.dataDir).jobRowStore.keep({
      id: "3f9a1c07",
      ownerId: TASK,
      command: "node build-invoices.js",
      startedAt: READ,
      exit: { exitCode: 0, durationMs: 74_000, tail },
    });
    const asked = await unansweredOnce(at, "inf:work:job-exit", "3f9a1c07");
    await at.restartComputer();
    await expect.poll(() => asked.length).toBe(1);
    expect(asked[0]).toContain("Payment is due by Nov 4");

    await deleteOutside(at, READ + 31 * DAY);
    await at.dropAndReturn();
    await expect.poll(() => asked.length).toBe(2);
    expect(JSON.parse(asked[1] ?? "[]")[0].exit.tail).toBe(`${NOTE}\n${AFTER}\n`);
  });
});
