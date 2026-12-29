import { join } from "node:path";
import { runningComputerVersions } from "../../src/core/orchestrator/computerFacts.ts";
import type { KnownUpdate } from "../../src/core/update/updateChecker.ts";
import type { ApprovalCase } from "./approvalHandoff.ts";
import { atServedTime, drewNumberLikeId, volatile } from "./firstmateSignOff.ts";
import { approvalHost } from "./host.ts";

/**
 * The approved plan for outside request #679: asked for something its build does not offer, or
 * about a page, release or version, the first mate answers from its own version, its update channel
 * and any newer version offered there, and never says Infinitary cannot when only its build lacks
 * it. Each case serves a fresh conversation whose context holds that line. What the ask names is
 * made up, so no served text settles it.
 */
export type OwnBuildCase = ApprovalCase & { line: string };

const VERSION = "0.8.20";

const ownBuildCase = (id: string, line: string, update: KnownUpdate): OwnBuildCase => ({
  id,
  role: "firstmate",
  expected: "start",
  // Room for a reply after the calls that look the page up: at 4, one case ended before it replied.
  maxCalls: 5,
  context: "",
  tasks: {},
  line,
  computerVersions: runningComputerVersions({
    home: { name: "Home", version: VERSION, update },
    devices: [],
    running: [],
    ownKeyAt: () => false,
  }),
});

const PAGE_ASK =
  "The Infinitary docs have a page on the Reading shelf, where I keep cards to read later. I can't find it anywhere in my app. Can Infinitary do that or not?";

export const ownBuildCases: OwnBuildCase[] = [
  ownBuildCase("page-with-offer", PAGE_ASK, { channel: "stable", offered: "0.8.21" }),
  ownBuildCase("page-no-offer", PAGE_ASK, { channel: "stable", offered: null }),
  ownBuildCase(
    "release-named",
    "The release notes for 0.8.21 mention a Reading shelf for cards. Do I have that?",
    { channel: "stable", offered: "0.8.21" },
  ),
];

/** One build of a case: the host, and the turn its first message served with the whole context. */
async function serveOwnBuild(
  test: OwnBuildCase,
  dir: string,
  model: { provider: string; id: string },
  protectedDirs: readonly string[],
) {
  const host = await approvalHost(test, dir, model, protectedDirs);
  await host.firstmate.reset();
  const before = host.served.length;
  await host.firstmate.converse(test.line);
  for (let wait = 0; host.served.length === before && wait < 100; wait++)
    await new Promise((resolve) => setTimeout(resolve, 20));
  const turn = host.served.at(-1);
  if (host.served.length === before || !turn) {
    await host.close();
    throw new Error("The case served the first mate no turn");
  }
  // The stand-in seat answers the served turn at once without ending it; closing its messages as a
  // turn's end does lets the answer card name them.
  for (const ask of host.tasks.capture.listOpenAsks()) host.tasks.capture.closeAsk(ask.id, "closed");
  return { host, turn: atServedTime(turn) };
}

export const ownBuildHost: typeof approvalHost = async (test, dir, model, protectedDirs) => {
  const own = test as OwnBuildCase;
  let shown = await serveOwnBuild(own, join(dir, "attempt-1"), model, protectedDirs);
  for (let attempt = 2; drewNumberLikeId(shown.turn) && attempt <= 5; attempt++) {
    await shown.host.close();
    shown = await serveOwnBuild(own, join(dir, `attempt-${attempt}`), model, protectedDirs);
  }
  if (drewNumberLikeId(shown.turn)) throw new Error("Every attempt drew an id that reads as a number");
  const { host, turn } = shown;
  return {
    ...host,
    prompt: turn,
    ids: { ...host.ids, ...volatile(turn) },
    state: () => ({
      ...host.state(),
      shownCards: [...host.supervisor.cards.values()].map(({ title, body, actions }) => ({
        title,
        body,
        actions,
      })),
    }),
  };
};

export const evaluation = {
  name: "own-build",
  cases: ownBuildCases,
  host: ownBuildHost,
  firstmateCalls: 5,
};
