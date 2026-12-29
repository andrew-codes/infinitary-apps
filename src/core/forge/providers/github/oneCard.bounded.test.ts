/**
 * Bounded check of rule R2 of INF-8232's plan for one consent model, part 3:
 * "a write github_write holds gets the same answer through github_write and
 * through the integrations call". A shipping task's write on its own project
 * is not held, so github_write sends it at once while the integrations call
 * sends nothing without a yes and names that call instead of asking, and no
 * integration write gains a path that sends without a click (docs/forge.md,
 * "One tool rule and one approval card"). A yes the crewmate names in words
 * is github_write's own (R5, cover.bounded.test.ts).
 *
 * Every crewmate kind that writes (a shipping task, a task with no project,
 * an answer task, a side-effect task) times both targets (its own project,
 * another repository) times each typed yes the captain may hold (none, the
 * Settings rule, Allow for this task, Always allow here) drives the real
 * gateway and integrations service over the GitHub stand-in, and compares
 * what reached GitHub and which approval cards went up. Part 6 adds the
 * crew's mode (the captain's pick: "the mode works inside the one check;
 * one card per write"), so R2 holds in every mode: Full access, Ask first,
 * and Automatic review with a reviewer that allows or blocks.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup } from "../../../../../tests/helpers/githubGatewayHarness";
import { oneCard } from "../../../../../tests/helpers/oneCardGateway";
import type { GithubReadInput, GithubWriteInput } from "../../api";

afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

const REASON = "Tell the reporter the meter fix is in.";
const CALLERS = ["task-1", "task-2", "task-3", "task-side-effect"] as const;
const TARGETS = {
  own: { method: "POST", path: "/repos/octo/meter/issues/1/comments", body: '{"body":"Fixed."}' },
  other: { method: "POST", path: "/repos/acme/site/issues", body: '{"title":"meter"}' },
} as const;
const HELD = ["none", "rule", "task", "place"] as const;
/** The crew's mode, and under Automatic review the reviewer's answer. */
const MODES = [
  { mode: "full" },
  { mode: "ask" },
  { mode: "auto", verdict: "allow" },
  { mode: "auto", verdict: "block-data" },
] as const;

type Outcome = "sent" | "asked" | "refused";

describe("R2: one answer through github_write and the integrations call", () => {
  // One case a crewmate kind: all four in one ran near the time limit on a slow computer.
  it.each(CALLERS)(
    "gives every kept write of %s the same answer through both tools, under each typed yes and crew's mode",
    async (caller) => {
      let cases = 0;
      for (const [target, input] of Object.entries(TARGETS))
        for (const held of HELD)
          for (const crew of MODES) {
            const label = JSON.stringify({ caller, target, held, crew });
            const world = await oneCard();
            const { integrations, presented, seen, asksOf, writeAs } = world;
            const call = () =>
              integrations.forTask(caller).call("GitHub", "write", input, undefined, REASON);
            if (held === "rule") {
              const row = integrations.view().integrations[0];
              integrations.setRule(row?.id ?? "", "write", true, row?.runsRevision);
            } else if (held !== "none") {
              // A shipping task's own write raises no ask to click, but one github_write refuses does,
              // and a yes to it covers the same project though the write itself never goes.
              const ownWrite = caller === "task-1" && target === "own";
              const refused = { ...input, body: "Fixed." };
              await (ownWrite
                ? integrations.forTask(caller).call("GitHub", "write", refused, undefined, REASON)
                : call());
              const ask = asksOf(caller).at(-1);
              expect(ask?.always, label).toBe("place");
              const choice = held === "task" ? "task" : "always";
              expect(
                await integrations.sendAsk(caller, ask?.id ?? "", choice),
                label,
              ).toMatchObject(
                ownWrite
                  ? {
                      ok: false,
                      outcome: {
                        kind: "refused",
                        why: expect.stringContaining("body must be JSON text"),
                      },
                    }
                  : { ok: true },
              );
            }
            // The captain's yeses were kept under Full access; the mode applies to the writes after.
            world.setMode(crew.mode);
            if ("verdict" in crew) world.setVerdict(crew.verdict);
            const reviewed: number[] = [];
            const outcome = async (run: () => Promise<{ text: string }>): Promise<Outcome> => {
              const sent = seen.length;
              const cards = presented.length;
              const reviews = world.reviews.length;
              const answer = await run();
              reviewed.push(world.reviews.length - reviews);
              if (presented.length > cards) return "asked";
              if (seen.length > sent && !answer.text.startsWith("Refused")) return "sent";
              return "refused";
            };
            const viaTool = await outcome(() => writeAs(caller).run({ ...input, reason: REASON }));
            const viaCall = await outcome(call);
            cases++;
            // Worked out from the plan: a kept write goes on any typed yes that covers it, else asks;
            // under Ask first or a reviewer's block it asks whatever yes is held.
            const modeKeeps =
              crew.mode === "ask" || ("verdict" in crew && crew.verdict !== "allow");
            const expected: Outcome = held === "none" || modeKeeps ? "asked" : "sent";
            if (caller === "task-1" && target === "own") {
              // The shipping task's own write is not kept: github_write sends it at once in every mode.
              // A yes runs the call too where no mode comes before it, and any other call names
              // github_write's instead of a card, with no reviewer reading it.
              const runs = held !== "none" && crew.mode === "full";
              expect([viaTool, viaCall], label).toEqual(["sent", runs ? "sent" : "refused"]);
              expect(reviewed, label).toEqual([0, 0]);
              continue;
            }
            expect([viaTool, viaCall], label).toEqual([expected, expected]);
            // Under Automatic review the reviewer reads each tool's write once; in other modes never.
            expect(reviewed, label).toEqual(crew.mode === "auto" ? [1, 1] : [0, 0]);
            if (expected === "asked") {
              // Under Ask first both cards offer Only this time alone.
              const once = presented.slice(-2).map((ask) => ask.once === true);
              expect(once, label).toEqual(crew.mode === "ask" ? [true, true] : [false, false]);
            }
          }
      expect(cases).toBe(2 * 4 * 4);
    },
  );
});

/**
 * Bounded check of the captain's rule for the GitHub integration's card: "it
 * should be whatever operation that the crewmates already have another way of
 * doing without approval needed through tools we gave to the crewmates"
 * (docs/integrations.md, "The rules"). A crewmate's integrations call that no
 * yes covers raises a card only when the crewmate's own github_read or
 * github_write would ask for or refuse the same call, or when its task has
 * neither tool. Every other call names the tool's call, and a path no host
 * could take says why. The integrations call itself reaches GitHub in no case.
 *
 * Every kind of read and write below, from every kind of task, under every
 * crew's mode, runs through both on the real gateway and service over the
 * GitHub stand-in: once through the integrations call, and once through the
 * task's own tool in a world of its own. Each call the answer names is then
 * made.
 */
describe("an integrations call asks only where the crewmate's own tool would ask or refuse", () => {
  const OWN = "/repos/octo/meter";
  const START = '{"ref":"main","return_run_details":true}';
  type Call = { method: string; path: string; body?: string };
  const CALLS: Record<string, Call> = {
    "a check's start": {
      method: "POST",
      path: `${OWN}/actions/workflows/verify.yml/dispatches`,
      body: START,
    },
    "a check's start by the documents' path": {
      method: "POST",
      path: "/repos/{owner}/{repo}/actions/workflows/verify.yml/dispatches",
      body: START,
    },
    "a run's failed jobs again": {
      method: "POST",
      path: `${OWN}/actions/runs/9/rerun-failed-jobs`,
    },
    "a comment": { method: "POST", path: `${OWN}/issues/1/comments`, body: '{"body":"Fixed."}' },
    "a removal": { method: "DELETE", path: `${OWN}/issues/comments/5` },
    "a release": { method: "POST", path: `${OWN}/releases`, body: '{"tag_name":"v1.4.0"}' },
    "a version tag": {
      method: "POST",
      path: `${OWN}/git/refs`,
      body: '{"ref":"refs/tags/v1.4.0","sha":"abc"}',
    },
    "a setting": { method: "PATCH", path: OWN, body: '{"has_wiki":false}' },
    "a merge": { method: "PUT", path: `${OWN}/pulls/3/merge`, body: '{"merge_method":"squash"}' },
    "a move of the default branch": {
      method: "PATCH",
      path: `${OWN}/git/refs/heads/main`,
      body: '{"sha":"abc"}',
    },
    "a pull request beside its story": {
      method: "POST",
      path: `${OWN}/pulls`,
      body: '{"title":"Fix the meter"}',
    },
    "a body that is no JSON": { method: "POST", path: `${OWN}/issues/1/comments`, body: "Fixed." },
    "a path half filled in": {
      method: "POST",
      path: "/repos/octo/{repo}/issues/1/comments",
      body: '{"body":"Hi."}',
    },
    "another repository": {
      method: "POST",
      path: "/repos/acme/site/issues",
      body: '{"title":"m"}',
    },
    "the account": { method: "POST", path: "/user/repos", body: '{"name":"lamp"}' },
    "a read": { method: "GET", path: `${OWN}/issues/7` },
    "a read by the documents' path": { method: "GET", path: "/repos/{owner}/{repo}/issues/7" },
    "a read elsewhere": { method: "GET", path: "/repos/acme/site/issues?per_page=5" },
    "a read of the account": { method: "HEAD", path: "/user" },
  };
  const STARTS = [
    "a check's start",
    "a check's start by the documents' path",
    "a run's failed jobs again",
  ];
  const READS = ["a read", "a read elsewhere", "a read of the account"];
  const OWN_WRITES = ["a comment", "a removal", "a release", "a version tag", "a setting"];
  const HALF = "a path half filled in";
  const BUILDS = {
    named: [...STARTS, ...OWN_WRITES, ...READS, "a read by the documents' path"],
    explained: [HALF],
  };
  const ANSWERS = {
    named: [...STARTS, ...READS, "a read by the documents' path"],
    explained: [HALF],
  };
  /** Each kind of task: the calls answered with its own tool's, and those answered with why no host takes them. */
  const TASKS: Record<string, { named: string[]; explained: string[]; hasNoTool?: true }> = {
    "task-1": BUILDS,
    "task-operation": BUILDS,
    "task-3": ANSWERS,
    "task-side-effect": ANSWERS,
    "task-2": {
      named: READS,
      explained: [HALF, "a check's start by the documents' path", "a read by the documents' path"],
    },
    "task-folder-repair": { named: [], explained: [], hasNoTool: true },
    "task-personal": { named: [], explained: [], hasNoTool: true },
  };

  async function worldOf(crew: (typeof MODES)[number]) {
    const world = await oneCard();
    const row = world.integrations.view().integrations[0];
    world.integrations.setRule(row?.id ?? "", "read", false, row?.runsRevision);
    world.setMode(crew.mode);
    if ("verdict" in crew) world.setVerdict(crew.verdict);
    return world;
  }

  it("names the tool's call exactly where the tool makes it at once, explains a path no host takes, asks for the rest, and never sends", async () => {
    let cases = 0;
    let made = 0;
    for (const [caller, expected] of Object.entries(TASKS))
      for (const crew of MODES) {
        const viaCall = await worldOf(crew);
        const viaTool = await worldOf(crew);
        for (const [kind, input] of Object.entries(CALLS)) {
          const label = JSON.stringify({ caller, crew, kind });
          const reads = input.method === "GET" || input.method === "HEAD";
          /** What reached GitHub for the call itself, past the guard's own reads. */
          const reached = (world: typeof viaCall, from: number) =>
            world.seen
              .slice(from)
              .filter((request) =>
                reads ? request.method === input.method : request.method !== "GET",
              )
              .map(({ method, path }) => ({ method, path }));
          const tool = (world: typeof viaCall, call: Call) =>
            reads
              ? world.service.read(caller, call as GithubReadInput)
              : world.service.write(caller, { ...call, reason: REASON } as GithubWriteInput);

          const cards = viaCall.presented.length;
          const reviews = viaCall.reviews.length;
          const before = viaCall.seen.length;
          const answer = await viaCall.integrations
            .forTask(caller)
            .call("GitHub", reads ? "read" : "write", input, undefined, REASON);
          cases++;
          const named = expected.named.includes(kind);
          const explained = expected.explained.includes(kind);
          expect(answer.refused, label).toBe("refused");
          expect(reached(viaCall, before), label).toEqual([]);
          expect(viaCall.presented.length - cards, label).toBe(named || explained ? 0 : 1);
          if (explained) expect(answer.text, label).toContain("leaves the placeholder");
          // A reviewer reads no call the crewmate's own tool makes at once.
          if (named) expect(viaCall.reviews.length, label).toBe(reviews);
          if (expected.hasNoTool) continue;

          const own = viaTool.seen.length;
          const asked = viaTool.presented.length;
          await tool(viaTool, input);
          const sent = reached(viaTool, own);
          expect(sent.length === 1 && viaTool.presented.length === asked, label).toBe(named);
          if (!named) continue;
          const call =
            /Call infinitary-forge-axi (read|write) with method (\S+), path (\S+?)( and the same body)?\.$/.exec(
              answer.text,
            );
          expect(call?.[1], label).toBe(reads ? "read" : "write");
          expect(call?.[4] !== undefined, label).toBe(input.body !== undefined);
          const again = viaCall.seen.length;
          await tool(viaCall, { ...input, method: call?.[2] ?? "", path: call?.[3] ?? "" });
          made++;
          expect(reached(viaCall, again), label).toEqual(sent);
          expect(viaCall.presented, label).toHaveLength(cards);
        }
      }
    expect(cases).toBe(7 * 4 * 19);
    expect(made).toBe(4 * (2 * 12 + 2 * 7 + 3));
  });
});
