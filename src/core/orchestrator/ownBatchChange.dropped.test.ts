import { repairFixesOf, repairTrialOf } from "@shared/batches";
import type { ChangePresentation } from "@shared/changePresentation";
import type { CheckChangeInput } from "@shared/checkRepair";
import { afterEach, describe, expect, it, vi } from "vitest";
import { firedTimers } from "../../../tests/helpers/firedTimers";
import { moment } from "../../../tests/helpers/moment";
import { BRANCH, HEAD, home, REPO, STORY, TASK } from "../../../tests/helpers/ownBatchChangeHome";
import { LEFTOVER_LOOK_MS } from "../batches/leftovers";
import { CREW_WRITE_TURN_MS } from "../batches/turns";
import { BATCH_TURN_WORDS } from "../batches/words";
import { type ForgePull, presentationCommitMessage } from "../forge";
import { currentRequest, RequestLimit } from "../session/requestLimit";
import { ChangePresentations } from "./changePresentations";
import { BATCH_OPEN_WORDS } from "./changePublication";
import { BATCH_DECLARATION_WORDS } from "./checkChangeTool";
import { MERGE_CARD_WORDS } from "./mergeCardSteps";

// Intent: the captain's ask after INF-17002, "once we understood it, we should figure out a
// durable fix so this doesn't happen again": a crewmate's write to a project's batches that has
// not started 2 minutes after it was asked leaves unrun and answers that nothing of it was
// recorded. The review of INF-17007's first version found three tools where that answer went
// wrong: show_merge_card read a revised story as confirmed while the batch kept its old words,
// open_change called the drop a failed pull request opening, and check_change's passed beside
// a withdrawn fix always left the withdrawal waiting behind the pass its declaration asked for.
// Since INF-19761 a pass that only reads lets a write in, so the pass here waits on what it sent.

const MINUTE = 60_000;
const PARSER_HEAD = "a1b2c3d4e5f60718293a4b5c6d7e8f9012345678";
const evidence = "The date test fails with the parser change alone and passes without it.";

/** Lets every turn and read already able to go on reach its next wait. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

afterEach(() => vi.restoreAllMocks());

/**
 * The project and its host with the home's own request limit around each crewmate tool, and
 * the batches' 2-minute wait on a timer the test fires.
 */
function crewHome(where: Parameters<typeof home>[0] = {}) {
  const turnTimers = firedTimers();
  const limitTimers = firedTimers();
  /** The host's answer to the pass's deletion of leftover branches, while it is slow. */
  let deleting: Record<"asked" | "answered", ReturnType<typeof moment>> | undefined;
  /** A crewmate's write begins to wait behind the slow pass. */
  let waits = moment();
  const at = home({
    ...where,
    turns: {
      request: currentRequest,
      schedule: (...timer) => {
        waits.happened();
        return turnTimers.schedule(...timer);
      },
    },
    leftovers: async () => {
      deleting?.asked.happened();
      await deleting?.answered.comes;
      return [];
    },
  });
  // The working copy has the pushed version checked out; changePublication's tests own
  // reading it with git.
  vi.spyOn(at.service.publication, "presentationHead").mockResolvedValue(HEAD);
  const requests = new RequestLimit({
    now: limitTimers.now,
    onLimit: () => undefined,
    schedule: limitTimers.schedule,
  });
  /** The project's name and the pass a write asked during it waits behind. */
  const behind = { project: "meter", kind: "pass", ran: "9m", ahead: 0 } as const;
  return {
    at,
    requests,
    behind,
    walk: () =>
      requests.run(TASK, "show_merge_card", "inf:work:show-merge-card", () =>
        at.service.mergeCard.walk(TASK),
      ),
    open: (presentation: number) =>
      requests.run(TASK, "open_change", "inf:work:open-change", () =>
        at.service.publication.open(TASK, { title: STORY.title, presentation }),
      ),
    check: (batch: CheckChangeInput["batch"]) =>
      requests.run(TASK, "check_change", "inf:work:check-change", () =>
        at.service.checkTool.checkForCrew(TASK, { batch }),
      ),
    /**
     * The next pass reads the batch's pull request and the host takes 9 minutes to answer;
     * `answer` lets it go and puts the host's reads back as they were.
     */
    async slowPass() {
      const waiting: (() => void)[] = [];
      const pull = at.forge.pull.bind(at.forge);
      at.forge.pull = async (number: number): Promise<ForgePull> => {
        await new Promise<void>((resolve) => waiting.push(resolve));
        return pull(number);
      };
      const passing = at.pass();
      await settle();
      expect(waiting).toHaveLength(1);
      at.advance(9 * MINUTE);
      return async () => {
        at.forge.pull = pull;
        while (waiting.length) {
          waiting.shift()?.();
          await settle();
        }
        await passing;
      };
    },
    /**
     * The next pass sends the host its deletion of leftover branches, which takes 9 minutes to
     * answer; the answered function lets it go.
     */
    async sendingPass() {
      // Lets a pass a declaration just asked for end, or this hour would count as its time.
      await at.pass();
      at.advance(LEFTOVER_LOOK_MS);
      const [asked, answered] = [moment(), moment()];
      deleting = { asked, answered };
      waits = moment();
      const passing = at.pass();
      await asked.comes;
      at.advance(9 * MINUTE);
      return async () => {
        deleting = undefined;
        answered.happened();
        await passing;
      };
    },
    /** The write `request` asks for waits its turn behind that pass, and its 2 minutes pass. */
    async twoMinutesLater(request: Promise<unknown>) {
      await Promise.race([waits.comes, request]);
      expect(requests.steps(TASK)).toMatchObject([{ step: BATCH_TURN_WORDS.waiting(behind) }]);
      turnTimers.advance(CREW_WRITE_TURN_MS);
    },
    turnTimers,
  };
}

/** Another task's change in a batch whose checks failed; this task is the repair. */
async function heldBatch(crew: ReturnType<typeof crewHome>) {
  const { at } = crew;
  at.other("parser01", "fix(parser): read dates with a time zone", PARSER_HEAD);
  await at.pass();
  at.forge.atHead[at.forge.batchHead] = [{ name: "unit-tests", state: "failure" }];
  await at.pass();
  expect(at.open()?.hold).toMatchObject({ reason: "checks", checks: ["unit-tests"] });
}

// Intent: INF-17141's proposals A and B, after 48 open_change calls on Dec 23 ended at the home's
// limit with the step "starting", most for changes no approval had put in any batch.
describe("open_change for a change no approval put in its project's batches", () => {
  it("confirms the story at once while a pass runs, and the merge card's walk finds it confirmed", async () => {
    const crew = crewHome();
    const { at } = crew;
    await heldBatch(crew);
    at.prepare();
    const before = at.batches.record(REPO);

    const answer = await crew.slowPass();
    const opened = await crew.open(1);
    expect(opened).toBe(BATCH_OPEN_WORDS.confirmed(BRANCH));
    expect(at.batches.record(REPO)).toEqual(before);
    expect(await crew.walk()).toEqual({
      did: [],
      ready: { revision: 1, title: STORY.title, head: HEAD },
    });
    await answer();
  });

  it("names the step it is at while the host or the story's confirmation does not answer", async () => {
    const crew = crewHome();
    const { at } = crew;
    at.prepare();
    const steps = () => crew.requests.steps(TASK).map(({ step }) => step);
    const { changeFor } = at.forge;
    const [reading, answered, confirming, confirmed] = [moment(), moment(), moment(), moment()];
    at.forge.changeFor = async (...asked: Parameters<typeof changeFor>) => {
      reading.happened();
      await answered.comes;
      return changeFor.apply(at.forge, asked);
    };
    const { confirmBranch } = ChangePresentations.prototype;
    vi.spyOn(ChangePresentations.prototype, "confirmBranch").mockImplementation(async function (
      this: ChangePresentations,
      ...asked
    ) {
      confirming.happened();
      await confirmed.comes;
      return confirmBranch.apply(this, asked);
    });

    const opened = crew.open(1);
    await reading.comes;
    expect(steps()).toEqual(["reading the pull request"]);
    at.forge.changeFor = changeFor;
    answered.happened();
    await confirming.comes;
    expect(steps()).toEqual(["confirming the story"]);
    confirmed.happened();
    expect(await opened).toBe(BATCH_OPEN_WORDS.confirmed(BRANCH));
  });
});

describe("a crewmate's write to its project's batches that waited 2 minutes behind a pass", () => {
  it("answers show_merge_card that nothing was recorded, keeps the batch's words, and confirms the revised story on the next call", async () => {
    const crew = crewHome();
    const { at } = crew;
    await at.confirmed();
    await at.service.merges.merge(TASK, at.guard());
    await at.pass();
    expect(at.open()?.members).toMatchObject([
      { taskId: TASK, body: presentationCommitMessage(STORY) },
    ]);
    const revised: ChangePresentation = {
      ...STORY,
      revision: 2,
      whatChanged: ["A date keeps the time zone it was written with."],
    };
    at.tasks.delivery.updateChangePresentation(TASK, (kept) => ({
      ...(kept as NonNullable<typeof kept>),
      revisions: [STORY, revised],
    }));

    const answer = await crew.sendingPass();
    const walked = crew.walk();
    await crew.twoMinutesLater(walked);
    expect(await walked).toEqual({
      did: [],
      stop: {
        step: "publish",
        missing: BATCH_TURN_WORDS.dropped(crew.behind, CREW_WRITE_TURN_MS),
        by: "app",
      },
    });
    await answer();
    expect(at.open()?.members).toMatchObject([
      { taskId: TASK, body: presentationCommitMessage(STORY) },
    ]);

    expect(await crew.walk()).toEqual({
      did: [MERGE_CARD_WORDS.batchConfirmed(BRANCH)],
      ready: { revision: 2, title: STORY.title, head: HEAD },
    });
    await at.pass();
    expect(at.open()?.members).toMatchObject([
      { taskId: TASK, body: presentationCommitMessage(revised) },
    ]);
  });

  it("answers open_change for a held batch's declared fix that nothing was recorded, starts no early run, and starts it once opened again", async () => {
    const crew = crewHome({ fixOnHeld: true });
    const { at } = crew;
    await heldBatch(crew);
    expect(await crew.check({ fix: true, evidence })).toBe(BATCH_DECLARATION_WORDS.fix);
    at.prepare();

    const answer = await crew.sendingPass();
    const opened = crew.open(1);
    await crew.twoMinutesLater(opened);
    expect(await opened).toBe(BATCH_TURN_WORDS.dropped(crew.behind, CREW_WRITE_TURN_MS));
    await answer();
    expect(repairTrialOf(at.batches.record(REPO))).toBeUndefined();

    expect(await crew.open(1)).toBe(BATCH_OPEN_WORDS.confirmed(BRANCH));
    await at.pass();
    expect(repairTrialOf(at.batches.record(REPO))).toMatchObject({ task: TASK, version: HEAD });
  });

  it("answers check_change that a declared fix was not recorded", async () => {
    const crew = crewHome();
    const { at } = crew;
    await heldBatch(crew);

    const answer = await crew.sendingPass();
    const declared = crew.check({ fix: true, evidence });
    await crew.twoMinutesLater(declared);
    await expect(declared).rejects.toThrow(
      BATCH_TURN_WORDS.dropped(crew.behind, CREW_WRITE_TURN_MS),
    );
    await answer();
    expect(repairFixesOf(at.batches.record(REPO))).toEqual([]);
  });

  it("records check_change's passed beside a withdrawn fix at once, however long the pass its declaration asks for takes", async () => {
    const crew = crewHome();
    const { at } = crew;
    await heldBatch(crew);
    expect(await crew.check({ fix: true, evidence })).toBe(BATCH_DECLARATION_WORDS.fix);
    await at.pass();
    const held = at.forge.batchHead;

    // The pass the declaration asks for reads the host, which takes 9 minutes to answer.
    const waiting: (() => void)[] = [];
    const pull = at.forge.pull.bind(at.forge);
    at.forge.pull = async (number: number): Promise<ForgePull> => {
      await new Promise<void>((resolve) => waiting.push(resolve));
      return pull(number);
    };
    const heard: { said?: string; error?: string } = {};
    crew.check({ passed: held, fix: false, evidence }).then(
      (said) => Object.assign(heard, { said }),
      (caught: Error) => Object.assign(heard, { error: caught.message }),
    );
    await settle();
    expect(waiting).toHaveLength(1);
    at.advance(9 * MINUTE);
    crew.turnTimers.advance(CREW_WRITE_TURN_MS);
    await settle();
    expect(heard).toEqual({ said: BATCH_DECLARATION_WORDS.passedRecorded(false) });
    expect(at.batches.record(REPO).repairSet?.passed).toEqual({
      head: held,
      checks: ["unit-tests"],
    });
    expect(repairFixesOf(at.batches.record(REPO))).toEqual([]);
    at.forge.pull = pull;
    waiting.shift()?.();
  });
});
