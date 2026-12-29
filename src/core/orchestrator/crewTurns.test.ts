/**
 * A crewmate's turn as the crew's turn owner runs it (`CrewTurns`;
 * docs/report-sort.md, docs/inbox.md, INF-992): a report that hands files on,
 * checked whole and named by kept name and size only, and the guidance a
 * backend could not take mid-turn, served as the next turn once the report's
 * turn is over, which reports nothing of its own. These cases pin the
 * behaviour no other test reaches. Each plays the crewmate's session and
 * tools and reads the receipt, the report the first mate is served and the
 * record. A turn carries the standing directions only when the conversation
 * does not already hold the current set (`crewDirections.ts`, INF-2599),
 * and a fold is told on the next turn until one carrying it is read
 * (`crewFolds.ts`, INF-8378).
 */

import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileSizeWords } from "@shared/attachments";
import { signInPlace } from "@shared/signIns";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  fakeQueuedSteerCrewmate,
  intentOf,
  reportTurn,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { OrderTooLongError } from "../connection/orderFrame";
import { renderDirections } from "../knowledge/directions";
import { KnowledgeService } from "../knowledge/knowledgeService";
import { crewmateHandoverDir } from "../paths";
import type { CrewMachines } from "../placed/crewMachines";
import { timeZoneFact } from "../prompts/timeZone";
import { keepHandoverFiles } from "../tasks/handoverFiles";

fakeCrewTimersEachTest();

describe("a crewmate's turn, as CrewTurns runs it", () => {
  it("names a report's handed files by kept name and size once they arrived whole, and refuses one that did not", async () => {
    const crewmate = fakeCrewmate();
    const h = setup(crewmate);
    const { taskId } = await h.supervisor.intake.commission({
      title: "Find the screenshot",
      intent: intentOf("find the screenshot of the clipped card"),
    });
    await tick();
    const report = h.specs.at(-1)?.onReport;
    if (!report) throw new Error("the crewmate's report tool is not bound");
    const picture = join(scratchDir("infinitary-handed-"), "clipped card.png");
    writeFileSync(picture, "a picture of the clipped card");
    const [kept] = await keepHandoverFiles([picture], crewmateHandoverDir(h.paths, taskId));
    if (!kept) throw new Error("the picture was not kept");

    // The refusal's words are owned by src/core/tasks/handoverFiles.test.ts;
    // here the report is refused, naming the file that did not arrive whole.
    await expect(
      Promise.resolve(
        report("The screenshot is ready.", undefined, {
          files: [{ ...kept, size: kept.size + 1 }],
        }),
      ),
    ).rejects.toThrow(kept.file);

    expect(await report("The screenshot is ready.", undefined, { files: [kept] })).toContain(
      "Reported.",
    );
    crewmate.emit({ type: "turn_end", taskId });
    crewmate.finishPrompt();
    await tick();
    const key = h.tasks.get(taskId)?.key;
    const handed = `Files handed on, kept for infinitary-crew-axi steer files_from ${key}: ${kept.file} (${fileSizeWords(kept.size)}).`;
    expect(h.ledger.filter((wake) => wake.includes("The screenshot is ready."))).toEqual([
      expect.stringContaining(`The screenshot is ready.\n\n${handed}`),
    ]);
    expect(h.ledger.join("\n")).not.toContain("a picture of the clipped card");
  });

  it("serves guidance a backend could not take mid-turn as the next turn, which reports nothing of the last one's", async () => {
    const crewmate = fakeQueuedSteerCrewmate();
    const h = setup(crewmate);
    const { taskId } = await h.supervisor.intake.commission({
      title: "Count presses",
      intent: intentOf("make the meter count every press"),
    });
    await tick();

    expect(await h.supervisor.steer.steerCrewmate(taskId, "count the long presses too")).toBe(
      "queued-next-turn",
    );
    expect(crewmate.promptCalls).toHaveLength(1);

    await reportTurn(crewmate, taskId, "The meter counts every press.");
    expect(h.sorts.map((sort) => sort.taskId)).toEqual([taskId]);
    expect(crewmate.promptCalls).toHaveLength(2);
    expect(crewmate.promptCalls[1]).toContain("count the long presses too");
    expect(h.inbox.inFlight(taskId)).toHaveLength(1);

    // The guidance turn ends with nothing said: the first turn's report is not routed again.
    crewmate.emit({ type: "turn_end", taskId });
    crewmate.finishPrompt();
    await tick();
    expect(h.sorts.map((sort) => sort.taskId)).toEqual([taskId]);
    expect(h.ledger.filter((wake) => wake.includes("The meter counts every press."))).toHaveLength(
      1,
    );
    expect(h.inbox.inFlight(taskId)).toEqual([]);
    expect(h.inbox.pending(taskId)).toEqual([]);
    expect(crewmate.steer).not.toHaveBeenCalled();
  });

  it("serves again a steer a conversation on another computer refused before its turn started, though later steers reached it (INF-7116)", async () => {
    const crewmate = fakeCrewmate();
    // As a conversation held on another computer answers (placedSession.ts):
    // its turn there had not started when the first steer arrived, so that
    // one is handed back at the turn's end; the later ones reached the turn.
    let refused: string[] = [];
    crewmate.steer.mockImplementation(async (text: string) => {
      crewmate.steers.push({ text });
      if (crewmate.steers.length === 1) refused.push(text);
    });
    crewmate.takeUndeliveredSteers = () => {
      if (crewmate.isStreaming()) return [];
      const taken = refused;
      refused = [];
      return taken;
    };
    const h = setup(crewmate);
    const { taskId } = await h.supervisor.intake.commission({
      title: "Count presses",
      intent: intentOf("make the meter count every press"),
    });
    await tick();

    for (const words of [
      "Hand the meter to the reviewer first.",
      "Count the long presses too.",
      "Keep the old totals.",
    ])
      await h.supervisor.steer.steerCrewmate(taskId, words);
    expect(crewmate.steers).toHaveLength(3);
    expect(crewmate.promptCalls).toHaveLength(1);

    await reportTurn(crewmate, taskId, "The meter counts every press.");
    // The refused steer, the oldest, is the next turn; the two the turn
    // heard are not served again.
    expect(crewmate.promptCalls).toHaveLength(2);
    expect(crewmate.promptCalls[1]).toContain("Hand the meter to the reviewer first.");
    expect(crewmate.promptCalls[1]).not.toContain("Count the long presses too.");
    expect(crewmate.promptCalls[1]).not.toContain("Keep the old totals.");
    expect(h.inbox.inFlight(taskId)).toHaveLength(1);
    expect(h.inbox.pending(taskId)).toEqual([]);
  });
});

/**
 * INF-2599, the captain: "Send a crewmate its directions once, and again only
 * when they change". The audit behind it found the whole block on every
 * notice a crewmate was served. A project crewmate with two of the captain's
 * directions, on a stand-in model that reads each input the way a backend
 * says it did.
 */
describe("a crewmate's standing directions, as its turns carry them", () => {
  async function directedTask() {
    const crewmate = fakeCrewmate();
    let held: KnowledgeService | undefined;
    const h = setup(crewmate, {
      knowledge: (registry) => {
        held = new KnowledgeService({
          projects: { get: (id) => registry.get(id), list: () => registry.list() },
        });
        return held;
      },
    });
    const knowledge = held;
    if (!knowledge) throw new Error("the crew has no knowledge");
    const { repo } = await h.repos.setup({ kind: "init", name: "meter" });
    knowledge.directions.change({
      op: "add",
      id: "review-once",
      scope: repo.id,
      text: "Do not re-review a task only because main moved.",
      reason: "captain said so",
    });
    knowledge.directions.change({
      op: "add",
      id: "root-cause",
      scope: repo.id,
      text: "When a flaky test remains, fix its root cause instead of relying on re-runs.",
      reason: "captain said so",
    });
    const { taskId } = await h.supervisor.intake.commission({
      title: "Fix the meter",
      intent: intentOf("Make the press meter count every press."),
      repoId: repo.id,
    });
    await tick();
    return {
      crewmate,
      knowledge,
      /** The set a turn carries now, from its owner. */
      current: () =>
        renderDirections(
          knowledge.directions.standing({ kind: "crewmate", taskId, repoId: repo.id }),
        ) ?? "",
      /** The model makes its first request on the input, and the turn ends. */
      read: async () => {
        crewmate.emit({ type: "request_started" });
        crewmate.finishPrompt();
        await tick();
      },
      /** The first mate steers it once its turn is over: the turn served for it. */
      steer: async (text: string) => {
        const before = crewmate.promptCalls.length;
        await h.supervisor.steer.steerCrewmate(taskId, text);
        await tick();
        expect(crewmate.promptCalls).toHaveLength(before + 1);
        return crewmate.servedPrompts.at(-1) ?? "";
      },
    };
  }

  it("serves them once, again when they change and after a fold, and not on an unchanged turn", async () => {
    const { crewmate, knowledge, current, read, steer } = await directedTask();
    const opening = current();
    expect(crewmate.promptCalls).toHaveLength(1);
    expect(crewmate.promptCalls[0]).toContain(opening);
    await read();

    const unchanged = await steer("Count the long presses too.");
    expect(unchanged).toContain("Count the long presses too.");
    expect(unchanged).not.toContain(opening);
    await read();

    knowledge.directions.change({ op: "retire", id: "review-once", reason: "captain retired it" });
    const changed = await steer("Carry on with the meter.");
    expect(current()).not.toBe(opening);
    expect(changed).toContain(current());
    expect(changed).not.toContain("Do not re-review a task only because main moved.");
    await read();
    expect(await steer("Say what blocks you, or finish.")).not.toContain(current());
    await read();

    // A fold replaces the conversation's older context, the set with it.
    crewmate.emit({ type: "context_compacted", turn: "unknown" });
    expect(await steer("Report when the meter passes.")).toContain(current());
    await read();
    expect(await steer("Open the pull request.")).not.toContain(current());
  });

  it("serves them again when the conversation never read the turn that carried them, or is a new one", async () => {
    const { crewmate, current, read, steer } = await directedTask();
    // The turn ended before the model read its input.
    crewmate.finishPrompt();
    await tick();
    const again = await steer("Count the long presses too.");
    expect(again).toContain(current());

    // A backend that confirms the exact input it read holds them too; a
    // confirmation of other words does not.
    crewmate.emit({ type: "input_read", textSha256: sha256("Count the long presses too.") });
    crewmate.finishPrompt();
    await tick();
    const unread = await steer("Carry on with the meter.");
    expect(unread).toContain(current());
    crewmate.emit({ type: "input_read", textSha256: sha256(unread) });
    crewmate.finishPrompt();
    await tick();
    expect(await steer("Say what blocks you, or finish.")).not.toContain(current());
    await read();

    // A renewal can mint a new conversation, which holds nothing yet.
    Object.assign(crewmate, { sessionId: "s2" });
    expect(await steer("Report when the meter passes.")).toContain(current());
  });

  // INF-21446: a prompt its link refuses never leaves this computer, and its conversation's client
  // can go on by itself over there, whose requests once read as reads of the refused prompt.
  it("serves a change again after a prompt too long for its computer's link, though the client then ran a turn by itself", async () => {
    const { crewmate, knowledge, read, steer } = await directedTask();
    await read();
    const changed = "Re-review a task whenever main moved.";
    knowledge.directions.change({
      op: "revise",
      id: "review-once",
      text: changed,
      reason: "captain changed it",
    });
    expect(await steer("Count the long presses too.")).toContain(changed);
    crewmate.failPrompt(new OrderTooLongError(70_000_000));
    await tick();
    crewmate.emit({ type: "continuation_started" });
    crewmate.emit({ type: "request_started" });
    crewmate.emit({ type: "continuation_ended" });
    await tick();
    expect(await steer("Carry on with the meter.")).toContain(changed);
  });
});

describe("a crewmate's turn after its conversation folded into a summary", () => {
  // INF-8378 pick 3: after a fold, the next input says so and sends the
  // crewmate back to its brief, the captain's replies and its open cards on
  // its task record, naming where the whole conversation is saved.
  const FOLDED = "Your conversation was folded into a summary since your last input";

  async function foldingTask() {
    const saved = join(scratchDir("crew-fold"), "s1.jsonl");
    writeFileSync(saved, "");
    const crewmate = fakeCrewmate({ resume: { backend: "pi", sessionFile: saved } });
    const h = setup(crewmate);
    const { taskId } = await h.supervisor.intake.commission({
      title: "Fix the meter",
      intent: intentOf("Make the press meter count every press."),
    });
    await tick();
    return {
      crewmate,
      saved,
      progress: (text: string, plan?: unknown) => h.specs[0]?.onProgress?.(text, plan),
      key: h.tasks.get(taskId)?.key ?? "",
      read: async () => {
        crewmate.emit({ type: "request_started" });
        crewmate.finishPrompt();
        await tick();
      },
      steer: async (text: string) => {
        await h.supervisor.steer.steerCrewmate(taskId, text);
        await tick();
        return crewmate.servedPrompts.at(-1) ?? "";
      },
    };
  }

  it("tells a fold once, ahead of the words that came after it, with the record and the saved conversation", async () => {
    const { crewmate, saved, key, read, steer } = await foldingTask();
    expect(crewmate.promptCalls[0]).not.toContain(FOLDED);
    await read();
    expect(await steer("Count the long presses too.")).not.toContain(FOLDED);
    await read();

    // Pi's fold after the turn's last request names no turn.
    crewmate.emit({ type: "context_compacted" });
    const told = await steer("Report when the meter passes.");
    expect(told).toContain(FOLDED);
    expect(told).toContain(`tasks (key ${key})`);
    expect(told).toContain(
      "your brief, the captain's replies under your cards, and the cards you still have open",
    );
    expect(told).toContain(saved);
    expect(told.indexOf(FOLDED)).toBeLessThan(told.indexOf("Report when the meter passes."));
    await read();
    expect(await steer("Open the pull request.")).not.toContain(FOLDED);
  });

  it("hands back the task's saved plan with the fold, since the summary may not hold it (INF-9143)", async () => {
    const { crewmate, progress, read, steer } = await foldingTask();
    await read();
    progress("Briefed.", [
      { label: "Fix the meter", short: "Fix", state: "current" },
      { label: "Open the pull request", short: "PR", state: "next" },
    ]);
    crewmate.emit({ type: "context_compacted" });
    const told = await steer("Report when the meter passes.");
    expect(told).toContain(
      ' Your saved plan, sent just now, reads 0 of 2 · Fix the meter: [{"label":"Fix the meter","short":"Fix","state":"current"},{"label":"Open the pull request","short":"PR","state":"next"}]. The summary may not hold it: if an item has moved, send the whole list with infinitary-task-axi progress before you go on.',
    );
  });

  it("tells it again when the turn that told it never reached the model, and for each later fold", async () => {
    const { crewmate, read, steer } = await foldingTask();
    await read();
    // Claude's fold cannot say whether the turn goes on.
    crewmate.emit({ type: "context_compacted", turn: "unknown" });
    expect(await steer("Count the long presses too.")).toContain(FOLDED);
    crewmate.finishPrompt();
    await tick();
    const again = await steer("Carry on with the meter.");
    expect(again).toContain(FOLDED);
    crewmate.emit({ type: "input_read", textSha256: sha256(again) });
    crewmate.finishPrompt();
    await tick();
    expect(await steer("Say what blocks you, or finish.")).not.toContain(FOLDED);
    await read();
    // A fold the turn goes on after is followed by its next model request,
    // which must not count as reading a fold no input has told yet.
    crewmate.emit({ type: "context_compacted", turn: "goes-on" });
    crewmate.emit({ type: "request_started" });
    await tick();
    expect(await steer("Report when the meter passes.")).toContain(FOLDED);
  });
});

/**
 * INF-13309's finding 6: on Dec 13 a MacBook joining and the computer list
 * saved again changed every crew prompt, so 45 tasks started over 61 times.
 * The list now rides a turn, held as directions are: the whole list on the
 * first turn, again only when it changes, and the prompt never moves.
 */
describe("the captain's computers, as a crewmate's turns carry them", () => {
  const MINI_LISTED =
    "The captain's computers: the computer where your first mate lives, which keeps the task record and every project's folder; Kun's Mac mini, which runs work.";

  /** A crewmate in its first turn while `listed` runs work; `list` changes which computers do. */
  async function crewOn(listed: string[]) {
    const crewmate = fakeCrewmate();
    const names: Record<string, string> = {
      mini: "Kun's Mac mini",
      book: "Kun's MacBook Pro (2)",
    };
    let current = listed;
    const machines = {
      computers: () => current,
      ready: () => false,
      nameOf: (id: string) => names[id] ?? id,
      placeOf: (id: string) => signInPlace({ name: names[id] ?? id, onThisMac: false }),
      signInWait: () => undefined,
    } as unknown as CrewMachines;
    const h = setup(crewmate, { machines });
    const { repo } = await h.repos.setup({ kind: "init", name: "meter" });
    const { taskId } = await h.supervisor.intake.commission({
      title: "Fix the meter",
      intent: intentOf("Make the press meter count every press."),
      repoId: repo.id,
    });
    await tick();
    const read = async () => {
      crewmate.emit({ type: "request_started" });
      crewmate.finishPrompt();
      await tick();
    };
    const steer = async (text: string) => {
      await h.supervisor.steer.steerCrewmate(taskId, text);
      await tick();
      return crewmate.promptCalls.at(-1) ?? "";
    };
    const list = (ids: string[]) => {
      current = ids;
    };
    return { h, crewmate, read, steer, list };
  }

  // The captain on INF-992: crewmates know "the machines the user has"; with
  // one computer there is no other to know of.
  it("says nothing of computers until one runs work", async () => {
    const { crewmate, read, steer, list } = await crewOn([]);
    expect(crewmate.promptCalls).toHaveLength(1);
    expect(crewmate.promptCalls[0]).not.toContain("The captain's computers");
    await read();
    expect(await steer("Count the long presses too.")).not.toContain("The captain's computers");
    await read();

    list(["mini"]);
    expect(await steer("Carry on with the meter.")).toContain(MINI_LISTED);
  });

  it("serves the whole list once, again when a computer joins or leaves, and keeps it out of the prompt", async () => {
    const { h, crewmate, read, steer, list } = await crewOn(["mini"]);

    expect(crewmate.promptCalls).toHaveLength(1);
    expect(crewmate.promptCalls[0]).toContain(MINI_LISTED);
    await read();
    expect(await steer("Count the long presses too.")).not.toContain("The captain's computers");
    await read();

    list(["mini", "book"]);
    const joined = await steer("Carry on with the meter.");
    expect(joined).toContain(
      "The captain's computers: the computer where your first mate lives, which keeps the task record and every project's folder; Kun's Mac mini, which runs work; Kun's MacBook Pro (2), which runs work.",
    );
    expect(joined).toContain("it supersedes earlier copies in this conversation.");
    await read();
    expect(await steer("Say what blocks you, or finish.")).not.toContain("The captain's computers");
    await read();

    list([]);
    expect(await steer("Open the pull request.")).toContain(
      "The captain's computers: only the computer where your first mate lives, which keeps the task record and every project's folder; no other computer runs work now.",
    );
    await read();
    expect(await steer("Report when it passes.")).not.toContain("The captain's computers");

    // One conversation throughout, under a prompt that never named a computer.
    expect(h.sessionSpecs).toHaveLength(1);
    expect(h.sessionSpecs[0]?.instructions.base).not.toContain("The captain's computers");
  });
});

/**
 * INF-16001's approved plan, part 4: a crewmate's start-up text is the same bytes for every task,
 * so the next task reads it from the provider's cache. The task's own folders ride its turns,
 * held as the computers paragraph is.
 */
describe("a task's own folders, as a crewmate's turns carry them", () => {
  it("names them on the first turn and after a fold, never again while held, under one prompt for every task", async () => {
    const crews = [
      fakeCrewmate(),
      fakeCrewmate({ sessionId: "s2", resume: { backend: "pi", sessionFile: "/tmp/s2.jsonl" } }),
    ] as const;
    const h = setup(crews[0], { crewmates: [crews[1]] });
    const { repo } = await h.repos.setup({ kind: "init", name: "meter" });
    const start = async (title: string) => {
      const { taskId } = await h.supervisor.intake.commission({
        title,
        intent: intentOf(title),
        repoId: repo.id,
      });
      await tick();
      return taskId;
    };
    const first = await start("Count every press.");
    const second = await start("Draw the dial.");
    const naming = (taskId: string) =>
      `Your evidence folder is ${join(h.paths.crewmatesDir, taskId)}/evidence (create if missing).\nYour temporary folder is ${join(h.paths.crewmatesDir, taskId)}/temp (the app creates it).\nYour card body folder is ${join(h.paths.crewmatesDir, taskId)}/card-bodies (create it if it is missing), outside your working copy.`;
    expect(crews[0].servedPrompts[0]).toContain(naming(first));
    expect(crews[1].servedPrompts[0]).toContain(naming(second));

    const [one, two] = h.sessionSpecs.map((spec) => spec.instructions.base);
    expect(one).toBe(two);
    expect(one).not.toContain(first);

    const steer = async (text: string) => {
      await h.supervisor.steer.steerCrewmate(first, text);
      await tick();
      return crews[0].servedPrompts.at(-1) ?? "";
    };
    const read = async () => {
      crews[0].emit({ type: "request_started" });
      crews[0].finishPrompt();
      await tick();
    };
    await read();
    expect(await steer("Count the long presses too.")).not.toContain("Your evidence folder is");
    await read();
    crews[0].emit({ type: "context_compacted" });
    expect(await steer("Carry on with the meter.")).toContain(naming(first));
  });
});

/**
 * INF-14671's review: the captain's time zone sat in the stamped prompt
 * with its offset from UTC, so a daylight saving shift would start every
 * Claude crewmate's conversation over. It now rides a turn, held as the
 * computers paragraph is, and crewmates still write card times in the
 * captain's local time after the shift (FI3-1006).
 */
describe("the captain's time zone, as a crewmate's turns carry it", () => {
  let zone: string | undefined;
  beforeEach(() => {
    zone = process.env.TZ;
    process.env.TZ = "America/Los_Angeles";
  });
  afterEach(() => {
    if (zone === undefined) delete process.env.TZ;
    else process.env.TZ = zone;
  });

  it("names the offset in force on the first turn, and the new one on the next turn after a daylight saving shift", async () => {
    // Los Angeles left daylight saving time at 2 AM on Nov 1, 2026: 09:00 UTC.
    // The clock moves only seconds across it, so no other wait comes due.
    vi.setSystemTime(Date.parse("2026-11-01T08:59:50Z"));
    const crewmate = fakeCrewmate();
    // As the home passes it (`startHomeCrew`).
    const h = setup(crewmate, { captainTimeZone: (at) => timeZoneFact(at) });
    const { taskId } = await h.supervisor.intake.commission({
      title: "Fix the meter",
      intent: intentOf("Make the press meter count every press."),
    });
    await tick();
    const read = async () => {
      crewmate.emit({ type: "request_started" });
      crewmate.finishPrompt();
      await tick();
    };
    const steer = async (text: string) => {
      await h.supervisor.steer.steerCrewmate(taskId, text);
      await tick();
      return crewmate.promptCalls.at(-1) ?? "";
    };

    expect(crewmate.promptCalls).toHaveLength(1);
    expect(crewmate.promptCalls[0]).toContain(
      "The captain's local time zone is America/Los_Angeles (UTC-07:00).",
    );
    await read();
    expect(await steer("Count the long presses too.")).not.toContain(
      "The captain's local time zone is",
    );
    await read();

    vi.setSystemTime(Date.parse("2026-11-01T09:00:10Z"));
    const shifted = await steer("Carry on with the meter.");
    expect(shifted).toContain("The captain's local time zone is America/Los_Angeles (UTC-08:00).");
    expect(shifted).toContain(
      "This supersedes any earlier time zone or offset in this conversation.",
    );
    await read();
    expect(await steer("Say what blocks you, or finish.")).not.toContain(
      "The captain's local time zone is",
    );

    // One conversation throughout, under a prompt that never named a zone.
    expect(h.sessionSpecs).toHaveLength(1);
    expect(h.sessionSpecs[0]?.instructions.base).not.toContain("The captain's local time zone is");
  });
});

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
