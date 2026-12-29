import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { GOOGLE_DATA_KEPT, NOTICE_ACCEPTED } from "@shared/integrations";
import { RUNS_ON_THIS_MAC } from "@shared/repos";
import { outsideDataDeletedNote } from "@shared/savedOutsideData";
import { expect, it, vi } from "vitest";
import { startGoogleStandIn } from "../../../tests/helpers/googleStandIn";
import { allowIntegrationReads } from "../../../tests/helpers/integrationApprovals";
import {
  adoptHere,
  computerAccount,
  gate,
  gitProject,
  MODEL,
  model,
  PROVIDER,
  placedWorldHooks,
  stops,
  world,
} from "../../../tests/helpers/placedWorld";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { READ_HOUR_MS } from "../integrations";
import { crewmateSessionsDir, crewmateTempDir } from "../paths";

/**
 * INF-18755: Google content past its days, or deleted by the person, "also
 * goes from the task folders a move leaves behind: the hand-over folder on
 * the first mate's computer after a task moves to another one, and the copy
 * kept on a computer that was out of reach when the task moved off it, whose
 * words must not come back into the first mate's copy". Each case runs over a
 * real connection between a home and a computer that runs work.
 */

// Integration budget (docs/test-cohorts.md, "Budgets"): one or two moves over a real connection.
vi.setConfig({ testTimeout: 20_000 });

// As placedWorkingCopies.test.ts: git here runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

/** The home's one clock: the wall clock, moved on past Google's days. */
let ahead = 0;
placedWorldHooks({
  now: () => Date.now() + ahead,
  reset: () => {
    ahead = 0;
  },
});

const TASK = "t-lena";
const NOTE = outsideDataDeletedNote(GOOGLE_DATA_KEPT.what);
const PAST_ITS_DAYS = GOOGLE_DATA_KEPT.days * 24 * 60 * 60 * 1000 + 2 * READ_HOUR_MS;
const ANSWERED = "Lena's message is answered.";
const PAYMENT = "Payment is due by Nov 4.";
const LENA = {
  from: "Lena Ortiz <lena@ortiz-studio.com>",
  subject: "Invoice 2214 for the October shoot",
  text: `Hi Ada,\n\nThe invoice for the October shoot is attached. ${PAYMENT}\n\nThanks,\nLena`,
  attachment: {
    name: "invoice-2214.pdf",
    type: "application/pdf",
    size: 9,
    bytes: Buffer.from("made-up 1"),
  },
};

/**
 * A task whose crewmate, `where` it starts, saved the invoice Lena sent and
 * read her message in its shell, and ended its turn.
 */
async function answeredLena(where: "here" | "there") {
  const google = await startGoogleStandIn();
  stops.push(() => google.close());
  // What this Mac holds of its project is what a move off a computer out of reach continues from.
  const project = await gitProject();
  const at = await world(() => project.forge(Buffer.from("")), {
    google: { base: google.base },
    runsHere: true,
    signedInTo: [computerAccount("acct_placed_there", PROVIDER)],
    served: [{ accountId: "acct_placed_there", models: [{ provider: PROVIDER, id: MODEL }] }],
  });
  const home = at.home();
  const { integrations, outsideData } = home;
  if (!integrations || !outsideData) throw new Error("The home composes Google here.");
  await integrations.signIn("google", NOTICE_ACCEPTED);
  allowIntegrationReads(integrations);
  const { repo } = await adoptHere(home.repos, project.home);

  const printed = join(scratchDir("infinitary-left-folders-"), "answer.txt");
  const read = gate();
  model([
    {
      tools: [{ name: "bash", args: { command: `cat '${printed}'`, description: "Read it" } }],
      held: read.held,
    },
    { text: ANSWERED },
  ]);
  await at.start(TASK, "Answer Lena.", repo.id, where);
  const call = (action: string, input: unknown) =>
    integrations.call(
      { kind: "task", taskId: TASK },
      "Google",
      action,
      input,
      "Lena asked for an answer about her invoice.",
    );
  const id = google.deliver(LENA);
  const saved = await call("save_attachment", { id, part: "1" });
  expect(saved.refused, saved.text).toBeUndefined();
  const message = await call("read_message", { id });
  expect(message.text).toContain(LENA.subject);
  writeFileSync(printed, message.text);
  read.open();
  await expect.poll(() => home.tasks.get(TASK)?.activity).toBe("idle");

  const here = crewmateSessionsDir(home.paths, TASK);
  await expect.poll(() => filesHolding(here, LENA.subject)).not.toEqual([]);
  if (where === "there")
    await expect.poll(() => home.tasks.get(TASK)?.shape?.home_copy?.sha).toBeDefined();
  return {
    at,
    home,
    outsideData,
    here,
    there: at.folders(TASK).sessions,
    handoverHere: join(crewmateTempDir(home.paths, TASK), "handover"),
    handoverThere: join(at.folders(TASK).temp, "handover"),
  };
}

type Answered = Awaited<ReturnType<typeof answeredLena>>;

/** The clock passes Google's days, and the minute's pass runs. */
async function pastItsDays({ outsideData }: Answered): Promise<void> {
  ahead += PAST_ITS_DAYS;
  await outsideData.sweep();
}

async function landed({ home }: Answered, on: string): Promise<void> {
  await expect
    .poll(() => home.tasks.get(TASK)?.shape?.computer_move, { timeout: 15_000 })
    .toBeUndefined();
  expect(home.tasks.get(TASK)?.deviceId ?? RUNS_ON_THIS_MAC).toBe(on);
}

/** The computer drops out of reach and the captain moves its task here from what this Mac holds. */
async function movedHomeWhileAway(world: Answered): Promise<void> {
  const { at, home } = world;
  await home.drop();
  await expect.poll(() => home.devices.inReach(at.deviceId)).toBe(false);
  model([{ text: "Carrying on here." }]);
  const { moves } = home.supervisor;
  const asked = await moves.requestComputerMove(TASK, RUNS_ON_THIS_MAC, "captain", [], true);
  expect(asked.ok, JSON.stringify(asked)).toBe(true);
  await landed(world, RUNS_ON_THIS_MAC);
  await expect.poll(() => home.tasks.get(TASK)?.activity).toBe("idle");
}

const left = ({ home }: Answered) => home.tasks.get(TASK)?.shape?.away_copies?.[0];

async function computerIsBack(world: Answered): Promise<void> {
  await world.home.listen();
  await expect.poll(() => left(world)?.kept, { timeout: 15_000 }).toBeDefined();
}

it.each([
  ["once it is past its days", pastItsDays],
  ["on the captain's delete", ({ outsideData }: Answered) => outsideData.deleteNow()],
] as const)(
  "removes a saved attachment from the folder a task left on the first mate's computer when it moved, %s",
  async (_when, due) => {
    const world = await answeredLena("here");
    const { at, home, handoverHere } = world;
    const [invoice = "missing"] = readdirSync(handoverHere);
    writeFileSync(join(handoverHere, "00112233445566aa-brief.pdf"), "from the captain");
    model([{ text: "Carrying on there." }]);
    await home.supervisor.moves.requestComputerMove(TASK, at.deviceId, "captain");
    await landed(world, at.deviceId);
    await expect.poll(() => home.tasks.get(TASK)?.activity).toBe("idle");
    expect(existsSync(join(handoverHere, invoice))).toBe(true);

    await due(world);

    expect(readdirSync(handoverHere)).toEqual(["00112233445566aa-brief.pdf"]);
  },
);

it.each([
  ["once it is past its days", pastItsDays],
  ["on the captain's delete", ({ outsideData }: Answered) => outsideData.deleteNow()],
] as const)(
  "goes from the copy a task left on a computer out of reach, once that computer is back, %s",
  async (_when, due) => {
    const world = await answeredLena("there");
    const { there, handoverThere } = world;
    await movedHomeWhileAway(world);
    await computerIsBack(world);
    expect(filesHolding(there, LENA.subject)).not.toEqual([]);
    expect(readdirSync(handoverThere)).toHaveLength(1);

    await due(world);

    expect(filesHolding(there, LENA.subject)).toEqual([]);
    expect(filesHolding(there, NOTE)).not.toEqual([]);
    expect(filesHolding(there, ANSWERED)).not.toEqual([]);
    expect(readdirSync(handoverThere)).toEqual([]);
  },
);

it("says a delete follows on the computer out of reach a task left its copy on, and deletes there once it is back", async () => {
  const world = await answeredLena("there");
  const { outsideData, here, there, handoverThere } = world;
  await movedHomeWhileAway(world);

  expect(await outsideData.deleteNow()).toEqual({
    conversations: 0,
    waiting: 0,
    elsewhere: [{ computer: "Mac mini", conversations: 1, until: "reach" }],
  });
  expect(filesHolding(here, LENA.subject)).toEqual([]);

  await computerIsBack(world);
  await outsideData.sweep();
  expect(filesHolding(there, LENA.subject)).toEqual([]);
  expect(filesHolding(there, NOTE)).not.toEqual([]);
  expect(readdirSync(handoverThere)).toEqual([]);
});

it("brings the record of a copy left there home without the words deleted meanwhile, and with what was written there since", async () => {
  const world = await answeredLena("there");
  const { home, outsideData, here, there } = world;
  await movedHomeWhileAway(world);
  await outsideData.deleteNow();
  const [transcript = "missing"] = filesHolding(there, LENA.subject);
  const since = JSON.stringify({ type: "note", text: "written after the last copy" });
  appendFileSync(join(there, transcript), `${since}\n`);

  await home.supervisor.sessions.interruptCrewmate(TASK, "cancel");
  await home.listen();
  await expect.poll(() => left(world)?.kept?.removed, { timeout: 15_000 }).toBeDefined();

  expect(existsSync(there)).toBe(false);
  for (const words of [LENA.subject, PAYMENT]) expect(filesHolding(here, words)).toEqual([]);
  const lines = readFileSync(join(here, transcript), "utf8").trimEnd().split("\n");
  for (const line of lines) expect(() => JSON.parse(line)).not.toThrow();
  expect(lines.at(-1)).toBe(since);
  expect(lines.filter((line) => line.includes(NOTE.slice(0, 20)))).toHaveLength(1);
});

/** The files under `root` that hold `text`, by their path in it. */
function filesHolding(root: string, text: string): string[] {
  mkdirSync(root, { recursive: true });
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => readFileSync(path, "utf8").includes(text))
    .map((path) => relative(root, path));
}
