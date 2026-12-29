import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fenced } from "@shared/outsideData";
import { describe, expect, it, vi } from "vitest";
import { codexThere, rerouted, SOL, starterLeft } from "../../../tests/helpers/placedCodex";
import type { PlacedHome } from "../../../tests/helpers/placedHome";
import {
  api,
  gate,
  model,
  placedWorldHooks,
  said,
  world,
} from "../../../tests/helpers/placedWorld";
import { CONTRACT_CHANGES } from "../connection/contractChanges";
import { crewmateSessionsDir } from "../paths";
import { PlacedSession } from "./placedSession";

// An older or current computer's cleanup of words from outside reopens the
// task's conversation there: it opens routed and checked, and no words go to
// the one let go. Real supervisor, database, paired connection and Pi; only the
// model endpoint stands in.
// Integration: real git and loopback transport, on the placed world's 10 s budget.
vi.setConfig({ testTimeout: 10_000 });
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);
placedWorldHooks({ now: Date.now, reset: () => {} });

/** What a computer from before it removed the Antigravity program's store lists. */
const BEFORE_STORE_GOES = CONTRACT_CHANGES.names.filter(
  (name) => name !== "antigravity-store-goes",
);

/** Words read from Gmail long ago, fenced as an integration answers them, and the pass that removes them. */
const SECRET = "Lena's invoice number is 2214";
const OLD_READ = {
  label: "google-data",
  value: "0123456789abcdef",
  at: Date.now() - 40 * 86_400_000,
};
const DUE_NOTE = "[removed after 30 days]";
const DUE = {
  kinds: [{ label: "google-data", until: Date.now() - 30 * 86_400_000, note: DUE_NOTE }],
  legacy: [],
};

/** Each order this Mac asks of that computer from now on. */
function recordAsks(
  home: PlacedHome,
  answered: (channel: string) => Promise<void> = async () => {},
): { channel: string; args: unknown }[] {
  const asked: { channel: string; args: unknown }[] = [];
  const ask = home.devices.ask.bind(home.devices);
  vi.spyOn(home.devices, "ask").mockImplementation(async (device, channel, args) => {
    asked.push({ channel, args });
    const result = await ask(device, channel, args);
    await answered(channel);
    return result;
  });
  return asked;
}

function filesHolding(root: string, text: string): string[] {
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile() && readFileSync(path, "utf8").includes(text)) found.push(path);
    }
  };
  if (existsSync(root)) walk(root);
  return found;
}

describe("reopening after a work computer restarts, when the task's model left every level", () => {
  // INF-5438 round 14 findings 1, 2 and 4: an older computer opens a
  // conversation again by itself after it removes words from outside, so
  // this Mac lets its own go first and the next words open one that is
  // checked as new; its record and this Mac's copy both lose the words.
  it("lets its conversation go before an older computer's cleanup, so both copies lose the words and the next ones open it checked", async () => {
    const older = CONTRACT_CHANGES.names.filter((name) => name !== "reattach-only-open");
    const at = await world(undefined, { changes: older });
    const taskId = "t-older";
    model([{ text: `Read: ${fenced(SECRET, OLD_READ)}` }, { text: "It was answered." }]);
    await at.start(taskId);
    const home = at.home();
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    const here = crewmateSessionsDir(home.paths, taskId);
    const there = at.folders(taskId).sessions;
    await expect.poll(() => filesHolding(here, SECRET)).not.toEqual([]);
    const asked = recordAsks(home);
    const letGo = vi.spyOn(home.supervisor, "placedLetGo");
    const record = home.tasks.get(taskId);
    if (!record) throw new Error("no task record");

    expect(await home.placed.deleteOutside(record, DUE)).toBe("changed");
    // This Mac let its conversation go before it asked, and asked no hold it cannot read.
    expect(letGo).toHaveBeenCalledWith(taskId, undefined, true);
    const cleanup = asked.find((ask) => ask.channel === "inf:session:delete-outside");
    expect(cleanup?.args).not.toHaveProperty("0.holdReopen");
    expect(filesHolding(there, SECRET)).toEqual([]);
    expect(filesHolding(here, SECRET)).toEqual([]);
    expect(filesHolding(here, DUE_NOTE)).not.toEqual([]);

    await home.supervisor.steer.steerCrewmate(taskId, "What did it say?", "captain");
    await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("It was answered.");
    expect(said(api.requests.at(-1))).toContain(DUE_NOTE);
    expect(said(api.requests.at(-1))).not.toContain(SECRET);
  });

  // INF-17920: the Antigravity program's store there goes with its due words, on this
  // Mac's word alone too, and the conversation is opened anew by the next words, never
  // reopened under this Mac, which could not tell that it started over. A computer that
  // cannot do that yet follows once it is updated.
  it.each<{
    computer: string;
    changes?: readonly string[];
    words: boolean;
    cut?: "copy" | "write";
  }>([
    { computer: "current", words: true },
    { computer: "current, on this Mac's word alone", words: false },
    { computer: "older", changes: BEFORE_STORE_GOES, words: true },
    { computer: "current, the copy home cut off,", words: true, cut: "copy" },
    // Windows holds a folder with no permission bits to take away.
    ...(process.platform === "win32"
      ? []
      : [
          {
            computer: "current, a file there refusing its change,",
            words: true,
            cut: "write" as const,
          },
        ]),
  ])(
    "removes the program's store on a $computer computer, or waits for its update",
    async ({ changes, words, cut }) => {
      const at = await world(undefined, changes ? { changes } : {});
      const taskId = "t-store";
      model([
        { text: words ? `Read: ${fenced(SECRET, OLD_READ)}` : "Read it." },
        { text: "It was answered." },
      ]);
      await at.start(taskId);
      const home = at.home();
      await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
      const stores = [at.folders(taskId).sessions, crewmateSessionsDir(home.paths, taskId)].map(
        (sessions) => join(sessions, "antigravity/antigravity-cli/conversations/c1.db"),
      );
      for (const store of stores) {
        mkdirSync(dirname(store), { recursive: true });
        writeFileSync(store, SECRET);
      }
      const record = home.tasks.get(taskId);
      if (!record) throw new Error("no task record");
      let copyCut = cut === "copy";
      const asked = recordAsks(home, async (channel) => {
        if (channel === "inf:session:copy" && copyCut) throw new Error("The connection dropped.");
      });
      const due = { ...DUE, store: true };

      if (changes) {
        expect(await home.placed.deleteOutside(record, due)).toMatchObject({ until: "update" });
        expect(stores.map((store) => existsSync(store))).toEqual([true, true]);
        // The ended turn's working copy may still be on its way home meanwhile.
        const channels = asked.map((ask) => ask.channel);
        expect(channels).not.toContain("inf:session:delete-outside");
        expect(channels).not.toContain("inf:session:open");
        return;
      }
      if (cut) {
        const refusing = join(at.folders(taskId).sessions, "outputs");
        if (cut === "write") {
          mkdirSync(refusing);
          writeFileSync(join(refusing, "output.txt"), fenced(SECRET, OLD_READ));
          chmodSync(refusing, 0o500);
        }
        try {
          expect(await home.placed.deleteOutside(record, due)).toMatchObject({
            visit: "waiting",
            storeWent: true,
          });
        } finally {
          copyCut = false;
          if (cut === "write") chmodSync(refusing, 0o700);
        }
      }
      // Told that the store went, this Mac asks for the rest of the clean-up alone.
      expect(await home.placed.deleteOutside(record, cut ? { ...DUE, store: false } : due)).toEqual(
        cut ? "changed" : { visit: "changed", stays: [], storeWent: true },
      );
      expect(filesHolding(at.folders(taskId).root, SECRET)).toEqual([]);
      expect(filesHolding(crewmateSessionsDir(home.paths, taskId), SECRET)).toEqual([]);
      expect(asked.map((ask) => ask.channel)).not.toContain("inf:session:open");

      await home.supervisor.steer.steerCrewmate(taskId, "What did it say?", "captain");
      await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("It was answered.");
    },
  );

  // INF-5438 round 14 findings 2 and 4: an open there still unanswered when a
  // cleanup comes due could give this Mac a conversation the cleanup lets go,
  // so the cleanup waits for it; the next pass lets go of the conversation
  // this Mac then holds and opens it again routed, so after the captain took
  // the starter off its level the next words reach GPT-6 Sol, without the words.
  it("waits for an open there before a cleanup, then opens the conversation it let go routed", async () => {
    const at = await codexThere();
    const taskId = "t-clean";
    model([
      { text: `Read: ${fenced(SECRET, OLD_READ)}` },
      { text: "Carried on." },
      { text: "On GPT-6 Sol." },
    ]);
    await at.start(taskId);
    const home = at.home();
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    const here = crewmateSessionsDir(home.paths, taskId);
    await expect.poll(() => filesHolding(here, SECRET)).not.toEqual([]);
    // The task's next open there waits for its answer.
    const answer = gate();
    let opens = 0;
    const asked = recordAsks(home, async (channel) => {
      if (channel === "inf:session:open" && opens++ === 0) await answer.held;
    });
    home.supervisor.placedLetGo(taskId);
    const steered = home.supervisor.steer.steerCrewmate(taskId, "Carry on.", "captain");
    await expect.poll(() => opens).toBe(1);
    const record = home.tasks.get(taskId);
    if (!record) throw new Error("no task record");

    expect(await home.placed.deleteOutside(record, DUE)).toBe("waiting");
    expect(asked.map((entry) => entry.channel)).not.toContain("inf:session:delete-outside");
    answer.open();
    await steered;
    await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("Carried on.");
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");

    starterLeft(home);
    expect(await home.placed.deleteOutside(record, DUE)).toBe("changed");
    expect(filesHolding(at.folders(taskId).sessions, SECRET)).toEqual([]);
    expect(filesHolding(here, SECRET)).toEqual([]);
    await expect.poll(() => home.decisions.latestRouting(taskId)?.model).toBe(SOL.id);
    await home.supervisor.steer.steerCrewmate(taskId, "And now?", "captain");
    await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("On GPT-6 Sol.");
    expect(api.requests.at(-1)?.body.model).toBe(SOL.id);
    expect(said(api.requests.at(-1))).toContain(DUE_NOTE);
    expect(said(api.requests.at(-1))).not.toContain(SECRET);
  });

  // INF-5438 round 15 findings 1 and 3: words sent while a cleanup's answer
  // is out wait for it, so none reaches the conversation it lets go; it opens
  // again routed, and the words reach GPT-6 Sol once, without the words removed.
  it("holds words sent during a cleanup until the conversation it lets go opens again routed", async () => {
    const at = await codexThere();
    const taskId = "t-during";
    model([{ text: `Read: ${fenced(SECRET, OLD_READ)}` }, { text: "On GPT-6 Sol." }]);
    await at.start(taskId);
    const home = at.home();
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    const here = crewmateSessionsDir(home.paths, taskId);
    await expect.poll(() => filesHolding(here, SECRET)).not.toEqual([]);
    starterLeft(home);
    const answer = gate();
    const asked = recordAsks(home, async (channel) => {
      if (channel === "inf:session:delete-outside") await answer.held;
    });
    const record = home.tasks.get(taskId);
    if (!record) throw new Error("no task record");
    const requests = api.requests.length;

    const cleaning = home.placed.deleteOutside(record, DUE);
    await expect
      .poll(() => asked.map((ask) => ask.channel))
      .toContain("inf:session:delete-outside");
    const steered = home.supervisor.steer.steerCrewmate(taskId, "And now?", "captain");
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("running");
    expect(asked.map((ask) => ask.channel)).not.toContain("inf:session:open");
    expect(api.requests.length).toBe(requests);

    answer.open();
    expect(await cleaning).toBe("changed");
    await steered;
    await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("On GPT-6 Sol.");
    const sent = api.requests.slice(requests);
    expect(sent.map((request) => request.body.model)).toEqual([SOL.id]);
    expect(said(sent[0])).toContain("And now?");
    expect(said(sent[0])).toContain(DUE_NOTE);
    expect(said(sent[0])).not.toContain(SECRET);
    expect(filesHolding(at.folders(taskId).sessions, SECRET)).toEqual([]);
    expect(filesHolding(here, SECRET)).toEqual([]);
    expect(rerouted(home, taskId)).toHaveLength(1);
  });

  // INF-5438 round 15 findings 1 and 3: a cleanup whose answer is lost after
  // that computer acted may have let the conversation go there, so this Mac
  // opens it again routed before any words go; the next pass finishes this
  // Mac's copy.
  it("opens the conversation again routed when a cleanup's answer is lost", async () => {
    const at = await codexThere();
    const taskId = "t-lost";
    model([{ text: `Read: ${fenced(SECRET, OLD_READ)}` }, { text: "On GPT-6 Sol." }]);
    await at.start(taskId);
    const home = at.home();
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    const here = crewmateSessionsDir(home.paths, taskId);
    await expect.poll(() => filesHolding(here, SECRET)).not.toEqual([]);
    starterLeft(home);
    let lose = true;
    recordAsks(home, async (channel) => {
      if (channel !== "inf:session:delete-outside" || !lose) return;
      lose = false;
      throw new Error("The connection dropped.");
    });
    const record = home.tasks.get(taskId);
    if (!record) throw new Error("no task record");
    const requests = api.requests.length;

    await expect(home.placed.deleteOutside(record, DUE)).rejects.toThrow("The connection dropped.");
    expect(filesHolding(at.folders(taskId).sessions, SECRET)).toEqual([]);
    await home.supervisor.steer.steerCrewmate(taskId, "And now?", "captain");
    await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("On GPT-6 Sol.");
    const sent = api.requests.slice(requests);
    expect(sent.map((request) => request.body.model)).toEqual([SOL.id]);
    expect(said(sent[0])).toContain("And now?");
    expect(said(sent[0])).toContain(DUE_NOTE);
    expect(said(sent[0])).not.toContain(SECRET);

    await expect.poll(() => home.placed.deleteOutside(record, DUE)).not.toBe("waiting");
    expect(filesHolding(here, SECRET)).toEqual([]);
  });

  // INF-5438 round 15 findings 2 and 3: the conversation an older computer
  // opens again by itself after a cleanup is never reattached to, so once the
  // starter left its level the next words route to GPT-6 Sol, which that
  // computer serves, rather than wait for its update.
  it("routes the next words to a model that can take them after an older computer's cleanup", async () => {
    const older = CONTRACT_CHANGES.names.filter((name) => name !== "reattach-only-open");
    const at = await codexThere(older);
    const taskId = "t-older-left";
    model([{ text: `Read: ${fenced(SECRET, OLD_READ)}` }, { text: "On GPT-6 Sol." }]);
    await at.start(taskId);
    const home = at.home();
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    const here = crewmateSessionsDir(home.paths, taskId);
    await expect.poll(() => filesHolding(here, SECRET)).not.toEqual([]);
    starterLeft(home);
    const record = home.tasks.get(taskId);
    if (!record) throw new Error("no task record");
    const requests = api.requests.length;

    expect(await home.placed.deleteOutside(record, DUE)).toBe("changed");
    expect(filesHolding(at.folders(taskId).sessions, SECRET)).toEqual([]);
    expect(filesHolding(here, SECRET)).toEqual([]);
    // This Mac restarts, so its roster names the conversation that computer opened again.
    await at.restartHome();
    await at.inReach(taskId);
    const after = at.home();
    await after.supervisor.steer.steerCrewmate(taskId, "And now?", "captain");
    await expect.poll(() => after.tasks.get(taskId)?.outcome).toBe("On GPT-6 Sol.");
    const sent = api.requests.slice(requests);
    expect(sent.map((request) => request.body.model)).toEqual([SOL.id]);
    expect(said(sent[0])).toContain("And now?");
    expect(said(sent[0])).not.toContain(SECRET);
    expect(after.supervisor.moves.waitsForModel(taskId)).toBe(false);
    expect(after.supervisor.moves.refusedThere(taskId)).toBe(false);
    expect(rerouted(after, taskId)).toHaveLength(1);
  });

  // INF-5438 round 16 findings 1 and 3: that computer restarts while a
  // cleanup's answer is out, so this Mac asks to open the conversation again
  // then; the cleanup's answer lets that open go, it is the one reopen, routed
  // to GPT-6 Sol, and the words sent meanwhile reach GPT-6 Sol once.
  it("lets a reopen asked during a cleanup open the conversation once the cleanup answers", async () => {
    const at = await codexThere();
    const taskId = "t-reconnect";
    model([{ text: "Started on it." }, { text: "On GPT-6 Sol." }]);
    await at.start(taskId);
    const home = at.home();
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    starterLeft(home);
    const answer = gate();
    let answeredThere = false;
    const asked = recordAsks(home, async (channel) => {
      if (channel !== "inf:session:delete-outside") return;
      answeredThere = true;
      await answer.held;
    });
    const reopens = vi.spyOn(home.supervisor, "toolsNow");
    const record = home.tasks.get(taskId);
    if (!record) throw new Error("no task record");
    const requests = api.requests.length;

    // Nothing in the conversation is due, so that computer answers unchanged.
    const cleaning = home.placed.deleteOutside(record, DUE);
    await expect.poll(() => answeredThere).toBe(true);
    await at.restartComputer();
    await expect.poll(() => reopens.mock.calls.some(([id]) => id === taskId)).toBe(true);
    const steered = home.supervisor.steer.steerCrewmate(taskId, "And now?", "captain");
    expect(asked.map((ask) => ask.channel)).not.toContain("inf:session:open");

    answer.open();
    expect(await cleaning).toBe("unchanged");
    await steered;
    await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("On GPT-6 Sol.");
    const sent = api.requests.slice(requests);
    expect(sent.map((request) => request.body.model)).toEqual([SOL.id]);
    expect(said(sent[0])).toContain("And now?");
    expect(rerouted(home, taskId)).toHaveLength(1);
    await at.inReach(taskId);
  });

  // INF-5438 round 16 findings 2 and 3: words already held because an older
  // computer holds the conversation open, waiting for its update, go once its
  // cleanup marks what it holds refused: they route to GPT-6 Sol, which that
  // computer serves, unspent before and delivered once.
  it("routes words held for an older computer's update once its cleanup runs", async () => {
    const older = CONTRACT_CHANGES.names.filter((name) => name !== "reattach-only-open");
    const at = await codexThere(older);
    const taskId = "t-older-held";
    model([{ text: `Read: ${fenced(SECRET, OLD_READ)}` }, { text: "On GPT-6 Sol." }]);
    await at.start(taskId);
    await expect.poll(() => at.home().tasks.get(taskId)?.activity).toBe("idle");
    // This Mac restarts, so the conversation that computer holds open is all it knows of it.
    await at.restartHome();
    await at.inReach(taskId);
    const home = at.home();
    starterLeft(home);
    const requests = api.requests.length;
    await home.supervisor.steer.steerCrewmate(taskId, "And now?", "captain");
    const order = () => home.inbox.allFor(taskId).find((row) => row.text === "And now?");
    await expect.poll(() => home.supervisor.moves.modelWaitCause(taskId)).toBe("update");
    expect(order()).toMatchObject({ deliveredAt: null, attempts: 0 });
    expect(api.requests.length).toBe(requests);
    const record = home.tasks.get(taskId);
    if (!record) throw new Error("no task record");

    expect(await home.placed.deleteOutside(record, DUE)).toBe("changed");
    await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("On GPT-6 Sol.");
    const sent = api.requests.slice(requests);
    expect(sent.map((request) => request.body.model)).toEqual([SOL.id]);
    expect(said(sent[0])).toContain("And now?");
    expect(said(sent[0])).not.toContain(SECRET);
    expect(home.supervisor.moves.waitsForModel(taskId)).toBe(false);
    expect(rerouted(home, taskId)).toHaveLength(1);
  });

  // INF-5438 round 17 findings 1 and 2: the conversation there stopped but
  // this Mac's turn has not ended, so an older computer's cleanup waits
  // without marking that conversation refused or leaving a release for the
  // turn's end; words queued meanwhile go once to the conversation still
  // open, as with no cleanup, and the next pass removes the words from both
  // copies before the next words route to GPT-6 Sol.
  it("leaves an older computer's conversation alone when its cleanup comes while this Mac's turn is still ending", async () => {
    const older = CONTRACT_CHANGES.names.filter((name) => name !== "reattach-only-open");
    const at = await codexThere(older);
    const taskId = "t-older-ending";
    const first = api.requests.length;
    const ended = gate();
    model([
      { text: `Read: ${fenced(SECRET, OLD_READ)}` },
      { held: ended.held, text: "Done." },
      { text: "On GPT-6 Sol." },
    ]);
    await at.start(taskId);
    const home = at.home();
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    const here = crewmateSessionsDir(home.paths, taskId);
    const there = at.folders(taskId).sessions;
    void home.supervisor.steer.steerCrewmate(taskId, "Go on.", "captain");
    await expect.poll(() => api.openRequests()).toBe(1);
    starterLeft(home);
    const queued = home.inbox.enqueue(taskId, "And now?");
    const record = home.tasks.get(taskId);
    if (!record) throw new Error("no task record");
    const letGo = vi.spyOn(home.supervisor, "placedLetGo");
    const streaming = vi.spyOn(PlacedSession.prototype, "isStreaming").mockReturnValue(false);
    expect(await home.placed.deleteOutside(record, DUE)).toBe("waiting");
    streaming.mockRestore();
    expect(home.placed.refusedHeld(taskId)).toBe(false);
    const requests = api.requests.length;

    ended.open();
    const row = () => home.inbox.allFor(taskId).find((entry) => entry.id === queued);
    await expect.poll(() => row()).toBeUndefined();
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    const started = api.requests[first]?.body.model;
    const sent = api.requests.slice(requests);
    expect(sent.map((request) => request.body.model)).toEqual([started]);
    expect(said(sent[0])).toContain("And now?");
    // The cleanup left no release for its turn's end: it lets go only as it runs.
    expect(letGo.mock.calls).toEqual([[taskId, undefined, true]]);
    expect(await home.placed.deleteOutside(record, DUE)).toBe("changed");
    expect(filesHolding(there, SECRET)).toEqual([]);
    expect(filesHolding(here, SECRET)).toEqual([]);
    await home.supervisor.steer.steerCrewmate(taskId, "Anything else?", "captain");
    await expect.poll(() => api.requests.length).toBe(requests + 2);
    const next = api.requests[requests + 1];
    expect(next?.body.model).toBe(SOL.id);
    expect(said(next)).toContain("Anything else?");
    expect(said(next)).not.toContain(SECRET);
  });

  // INF-5438 round 18 findings 1 and 3: an older computer's cleanup that
  // comes while the task's next open is still being prepared here, before it
  // asks that computer, leaves that open alone: it opens once the cleanup has
  // answered, and its words reach the model once without the removed words.
  it("leaves an open still being prepared alone during an older computer's cleanup", async () => {
    const older = CONTRACT_CHANGES.names.filter((name) => name !== "reattach-only-open");
    const at = await world(undefined, { changes: older });
    const taskId = "t-older-preparing";
    model([{ text: `Read: ${fenced(SECRET, OLD_READ)}` }, { text: "Carried on." }]);
    await at.start(taskId);
    const home = at.home();
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    const here = crewmateSessionsDir(home.paths, taskId);
    const there = at.folders(taskId).sessions;
    await expect.poll(() => filesHolding(here, SECRET)).not.toEqual([]);
    home.supervisor.placedLetGo(taskId);
    // The next open is held here, before it asks that computer anything.
    const prepared = gate();
    const placed = home.placed as unknown as { open: (...args: unknown[]) => Promise<unknown> };
    const open = placed.open.bind(home.placed);
    const preparing = vi.spyOn(placed, "open").mockImplementation(async (...args) => {
      await prepared.held;
      return open(...args);
    });
    const letGo = vi.spyOn(home.supervisor, "placedLetGo");
    const requests = api.requests.length;
    const steered = home.supervisor.steer.steerCrewmate(taskId, "Carry on.", "captain");
    await expect.poll(() => preparing.mock.calls.length).toBe(1);
    const record = home.tasks.get(taskId);
    if (!record) throw new Error("no task record");

    expect(await home.placed.deleteOutside(record, DUE)).toBe("changed");
    expect(letGo).not.toHaveBeenCalled();
    expect(filesHolding(there, SECRET)).toEqual([]);
    prepared.open();
    await steered;
    await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("Carried on.");
    const sent = api.requests.slice(requests);
    expect(sent.map((request) => said(request).includes("Carry on."))).toEqual([true]);
    expect(said(sent[0])).not.toContain(SECRET);
    expect(filesHolding(here, SECRET)).toEqual([]);
  });

  // INF-5438 round 19 and 20 findings: that computer answered the open of a
  // conversation the lane sweep resumed for an order it claimed, but this
  // Mac has not yet accepted it when the cleanup comes. The cleanup waits
  // and lets nothing go; the claimed order spends its one attempt only on
  // the accepted conversation, which takes it once, and the next pass
  // removes the old words from both copies before the next ones go.
  it("leaves an open this Mac has not yet accepted alone during an older computer's cleanup", async () => {
    const older = CONTRACT_CHANGES.names.filter((name) => name !== "reattach-only-open");
    const at = await world(undefined, { changes: older });
    const taskId = "t-older-accepting";
    model([
      { text: `Read: ${fenced(SECRET, OLD_READ)}` },
      { text: "Carried on." },
      { text: "Still here." },
    ]);
    await at.start(taskId);
    const home = at.home();
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    const here = crewmateSessionsDir(home.paths, taskId);
    const there = at.folders(taskId).sessions;
    await expect.poll(() => filesHolding(here, SECRET)).not.toEqual([]);
    home.supervisor.placedLetGo(taskId);
    // The open is answered there; its check here waits.
    const checked = gate();
    const moves = home.supervisor.moves;
    const keeps = moves.keepsModel.bind(moves);
    const checking = vi.spyOn(moves, "keepsModel").mockImplementation(async (...args) => {
      await checked.held;
      return keeps(...args);
    });
    const letGo = vi.spyOn(home.supervisor, "placedLetGo");
    const claims = vi.spyOn(home.inbox, "markDelivered");
    const released = vi.spyOn(home.inbox, "release");
    const requests = api.requests.length;
    const queued = home.inbox.enqueue(taskId, "Carry on.");
    const swept = home.supervisor.watch.sweepTaskLane(taskId, Date.now());
    await expect.poll(() => checking.mock.calls.length).toBe(1);
    const claimed = () => home.inbox.inFlight(taskId).find((row) => row.id === queued);
    expect(claimed()).toMatchObject({ attempts: 1 });
    const record = home.tasks.get(taskId);
    if (!record) throw new Error("no task record");

    expect(await home.placed.deleteOutside(record, DUE)).toBe("waiting");
    // INF-17555: a saved attachment that computer was not asked to remove stays to be tried again.
    const attachment = "0123456789abcdef-invoice-2214.pdf";
    expect(await home.placed.deleteOutside(record, DUE, [attachment])).toEqual({
      visit: "waiting",
      stays: [attachment],
    });
    expect(letGo).not.toHaveBeenCalled();
    expect(api.requests.length).toBe(requests);
    checked.open();
    await swept;
    await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("Carried on.");
    await expect.poll(() => home.tasks.get(taskId)?.activity).toBe("idle");
    const sent = api.requests.slice(requests);
    expect(sent.map((request) => said(request).includes("Carry on."))).toEqual([true]);
    expect(claims.mock.calls.filter(([ids]) => ids.includes(queued))).toHaveLength(1);
    expect(released.mock.calls.filter(([ids]) => ids.includes(queued))).toEqual([]);
    await expect.poll(() => claimed()).toBeUndefined();
    expect(home.inbox.allFor(taskId).some((row) => row.id === queued)).toBe(false);

    expect(await home.placed.deleteOutside(record, DUE)).toBe("changed");
    expect(filesHolding(there, SECRET)).toEqual([]);
    expect(filesHolding(here, SECRET)).toEqual([]);
    const next = api.requests.length;
    await home.supervisor.steer.steerCrewmate(taskId, "And now?", "captain");
    await expect.poll(() => home.tasks.get(taskId)?.outcome).toBe("Still here.");
    expect(said(api.requests[next])).toContain("And now?");
    expect(said(api.requests[next])).not.toContain(SECRET);
  });
});
