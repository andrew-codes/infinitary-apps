import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { VideoGenerationChoice } from "@shared/videoGeneration";
import { describe, expect, it } from "vitest";
import {
  grokBinding,
  grokVideoWorld,
  playsClip,
  videoClock,
} from "../../../tests/helpers/grokVideoWorld";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { VideoRequests } from "./videoRequests";
import { generateVideo } from "./videoService";

/**
 * The rule the approved video plan names (its item 6): a request for a new
 * video leaves only when the switch is on, the subscription sign-in is on,
 * xAI has not refused its plan, its meter was read with at least 10% left,
 * and no other video is running on it; nor does one leave on a sign-in whose
 * Use on leaves the task's project out (docs/subscriptions-tab.md, "Use on"). Checked on the real `generateVideo`
 * and its kept requests, with a stand-in xAI recording which account each
 * request reached.
 */

const MINUTE = 60_000;

/** What an account may already have running, and whether xAI may still be making it. */
const EARLIER = {
  nothing: { runs: false },
  /** Sent, its id known, and xAI says it is making it. */
  making: { runs: true, id: "making", ago: 3 * 60 * MINUTE },
  /** Sent, its id known, and xAI says it is done. */
  done: { runs: false, id: "done", ago: 5 * MINUTE },
  /** Sent, and xAI's answer never came. */
  unanswered: { runs: true, ago: 9 * MINUTE },
  unansweredLongAgo: { runs: false, ago: 11 * MINUTE },
  /** Another call here is sending or waiting on it now. */
  claimed: { runs: true, claimed: true },
} as const;

type Kind = {
  id: string;
  enabled: boolean;
  leftOut?: boolean;
  planRefused: boolean;
  signedInBy: "subscription" | "key";
  left: number | undefined;
  earlier: keyof typeof EARLIER;
};

/** The rule, written from the plan's words, never from the code. */
function mayReach(choice: VideoGenerationChoice, account: Kind): boolean {
  return (
    choice.grok !== false &&
    account.enabled &&
    !account.leftOut &&
    account.signedInBy === "subscription" &&
    !account.planRefused &&
    account.left !== undefined &&
    account.left >= 10 &&
    !EARLIER[account.earlier].runs
  );
}

function kinds(id: string): Kind[] {
  const every: Kind[] = [];
  for (const enabled of [true, false])
    for (const planRefused of [false, true])
      for (const signedInBy of ["subscription", "key"] as const)
        for (const left of [undefined, 9.99, 10])
          for (const earlier of Object.keys(EARLIER) as (keyof typeof EARLIER)[])
            every.push({ id, enabled, planRefused, signedInBy, left, earlier });
  // The sign-ins that could send but for their Use on, whatever each ran earlier.
  const could = every.filter(
    (each) =>
      each.enabled && !each.planRefused && each.signedInBy === "subscription" && each.left === 10,
  );
  return [...every, ...could.map((each) => ({ ...each, leftOut: true }))];
}

/** One call against accounts as described; answers the accounts a new request reached. */
async function reachedBy(
  cwd: string,
  data: string,
  choice: VideoGenerationChoice,
  accounts: readonly Kind[],
) {
  const clock = videoClock();
  const of = (id: string) => accounts.find((each) => each.id === id);
  const world = grokVideoWorld({
    left: (id) => of(id)?.left,
    // A limit sends the call on, so every account it may try is tried.
    start: () => ({ status: 429 }),
    made: (id) => id === "done",
  });
  const requests = new VideoRequests(data, clock.now);
  await requests.load();
  for (const each of requests.list()) await requests.drop(each.note);
  for (const { id, earlier } of accounts) {
    const kind = EARLIER[earlier];
    if ("claimed" in kind) requests.claimed.add(id);
    if ("ago" in kind)
      await requests.add({
        note: `${id}:${earlier}`,
        ...("id" in kind ? { requestId: kind.id } : {}),
        taskId: "another-task",
        accountId: id,
        model: "full",
        seconds: 6,
        startedAt: clock.now() - kind.ago,
      });
  }
  const answer = await generateVideo(
    {
      choice: () => choice,
      accounts: () =>
        accounts.map(({ id, enabled, leftOut, planRefused }) => ({
          id,
          enabled,
          leftOut,
          planRefused,
        })),
      bind: async (id) => grokBinding(id, of(id)?.signedInBy === "key"),
      requests,
      recordUsage: () => {},
      onPlanRefused: () => {},
      probe: playsClip,
      fetch: world.fetch,
      sleep: clock.sleep,
    },
    { taskId: "task-1", cwd, roots: [cwd] },
    { prompt: "Waves on a dark beach", path: "waves.mp4" },
  );
  return { answer, reached: world.posts.map((post) => post.account) };
}

function folders() {
  const root = scratchDir("video-rule-");
  const cwd = join(root, "work");
  mkdirSync(cwd);
  return { cwd, data: join(root, "data") };
}

describe("a new video's request", () => {
  it("reaches exactly the accounts the rule allows, in every case up to two Grok sign-ins", async () => {
    const { cwd, data } = folders();
    const choices: VideoGenerationChoice[] = [{}, { grok: false }];
    let cases = 0;
    for (const choice of choices)
      for (const a of kinds("acct-a"))
        for (const accounts of [[a], ...kinds("acct-b").map((b) => [a, b])]) {
          const { answer, reached } = await reachedBy(cwd, data, choice, accounts);
          const allowed = accounts.filter((each) => mayReach(choice, each)).map((each) => each.id);
          if (reached.join() !== allowed.join())
            expect({ choice, accounts, reached }).toEqual({ choice, accounts, reached: allowed });
          if (!answer.isError) expect(answer.text).toBe("a refusal");
          cases += 1;
        }
    // 144 kinds of sign-in, and 6 left out: alone and in every ordered pair, under both switches.
    expect(cases).toBe(2 * 150 * 151);
  }, 300_000);

  it("reaches an account once when two calls ask at the same moment", async () => {
    const { cwd, data } = folders();
    const clock = videoClock();
    const world = grokVideoWorld();
    const requests = new VideoRequests(data, clock.now);
    const call = (path: string) =>
      generateVideo(
        {
          choice: () => ({}),
          accounts: () => [{ id: "acct-a", enabled: true }],
          bind: async (id) => grokBinding(id),
          requests,
          recordUsage: () => {},
          onPlanRefused: () => {},
          probe: playsClip,
          fetch: world.fetch,
          sleep: clock.sleep,
        },
        { taskId: path, cwd, roots: [cwd] },
        { prompt: "Waves on a dark beach", path },
      );
    const answers = await Promise.all([call("one.mp4"), call("two.mp4")]);
    expect(world.posts).toHaveLength(1);
    expect(answers.filter((answer) => answer.isError)).toHaveLength(1);
  });

  // The plan: "The allowance is read again between clips, so two cannot slip past the 10% floor together."
  it("stays when the earlier video's own cost takes the allowance below the floor", async () => {
    const { cwd, data } = folders();
    const clock = videoClock();
    const world = grokVideoWorld({ left: () => (world.readings.includes("done") ? 9 : 10) });
    const requests = new VideoRequests(data, clock.now);
    await requests.load();
    await requests.add({
      note: "earlier",
      requestId: "done",
      taskId: "another-task",
      accountId: "acct-a",
      model: "full",
      seconds: 6,
      startedAt: clock.now() - 5 * MINUTE,
    });
    const answer = await generateVideo(
      {
        choice: () => ({}),
        accounts: () => [{ id: "acct-a", enabled: true }],
        bind: async (id) => grokBinding(id),
        requests,
        recordUsage: () => {},
        onPlanRefused: () => {},
        probe: playsClip,
        fetch: world.fetch,
        sleep: clock.sleep,
      },
      { taskId: "task-1", cwd, roots: [cwd] },
      { prompt: "Waves on a dark beach", path: "waves.mp4" },
    );
    expect(world.posts).toEqual([]);
    expect(answer.text).toContain("less than 10% of the Grok allowance is left");
  });

  it("stays when the switch turns off while the meter is read", async () => {
    const { cwd, data } = folders();
    let on = true;
    const world = grokVideoWorld({
      left: () => {
        on = false;
        return 71;
      },
    });
    const answer = await generateVideo(
      {
        choice: () => ({ grok: on }),
        accounts: () => [{ id: "acct-a", enabled: true }],
        bind: async (id) => grokBinding(id),
        requests: new VideoRequests(data),
        recordUsage: () => {},
        onPlanRefused: () => {},
        probe: playsClip,
        fetch: world.fetch,
      },
      { taskId: "task-1", cwd, roots: [cwd] },
      { prompt: "Waves on a dark beach", path: "waves.mp4" },
    );
    expect(world.posts).toEqual([]);
    expect(answer.text).toBe(
      "generate_video made nothing: Grok is off under Video generation in Settings > Intelligence.",
    );
  });
});
