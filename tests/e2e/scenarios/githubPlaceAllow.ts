import { WRITE_ANSWERED_LEAD } from "../../../src/core/orchestrator/deliveryWakes";
import { STUB_OPEN_ISSUE } from "../githubStub";
import type { Scenario } from "../mockProvider";
import { calledTool, sinceLastUser } from "../providerRequest";
import { integrationCalls } from "./integrationCalls";

/**
 * A crewmate changes one GitHub project through the app's sign-in (INF-7339
 * piece 1, `integration-place-allow.spec.ts`): a brief carrying this marker
 * calls GitHub's `write` once for each of these, in order, each in its own
 * shell. A call kept for the captain makes it report that it waits on the
 * card; the captain's answer, or a call that ran, moves it to the next. After
 * the last it reports what it heard after the prefix.
 */
export const GITHUB_PLACE_MARKER = "add the meter notes to meterlab through GitHub";
export const GITHUB_PLACE_REPORT_PREFIX = "GitHub answered: ";
export const GITHUB_PLACE_REASON = "Add the meter notes you asked for to meterlab.";
export const GITHUB_PLACE_CALLS = [
  {
    method: "POST",
    path: "/repos/octo/meterlab/issues",
    body: JSON.stringify({ title: "Meter notes" }),
  },
  {
    method: "PATCH",
    path: `/repos/octo/meterlab/issues/${STUB_OPEN_ISSUE}`,
    body: JSON.stringify({ state: "open" }),
  },
  {
    method: "POST",
    path: `/repos/octo/meterlab/issues/${STUB_OPEN_ISSUE}/comments`,
    body: JSON.stringify({ body: "Meter notes added." }),
  },
  { method: "DELETE", path: "/repos/octo/meterlab/issues/comments/1" },
] as const;

/**
 * Always allow here (INF-7339 piece 2, `integration-place-always.spec.ts`):
 * one task files the readings, and the captain keeps its place; a second
 * task then changes the same project, another project, and removes a comment
 * in the first.
 */
export const GITHUB_ALWAYS_MARKER = "file the meter readings in meterlab through GitHub";
export const GITHUB_ALWAYS_REASON = "File the meter readings you asked for in meterlab.";
export const GITHUB_ALWAYS_CALLS = [
  {
    method: "POST",
    path: "/repos/octo/meterlab/issues",
    body: JSON.stringify({ title: "Meter readings" }),
  },
] as const;
export const GITHUB_LATER_MARKER = "follow up on the meter readings through GitHub";
export const GITHUB_LATER_REASON = "Follow up on the meter readings you asked for.";
export const GITHUB_LATER_CALLS = [
  {
    method: "PATCH",
    path: `/repos/octo/meterlab/issues/${STUB_OPEN_ISSUE}`,
    body: JSON.stringify({ state: "open" }),
  },
  {
    method: "POST",
    path: "/repos/octo/meterbox/issues",
    body: JSON.stringify({ title: "Meter readings" }),
  },
  { method: "DELETE", path: "/repos/octo/meterlab/issues/comments/1" },
] as const;

/** One call of GitHub's `write`, or of its `read` where `action` says so. */
type GitHubCall = { action?: "read"; method: string; path: string; body?: string };

/** A crewmate whose brief carries `marker` makes `calls` in order, as the file's head says. */
function githubWrites(marker: string, reason: string, calls: readonly GitHubCall[]): Scenario {
  return integrationCalls({
    marker,
    reason,
    report: GITHUB_PLACE_REPORT_PREFIX,
    calls: calls.map(({ action = "write", ...input }) => ({
      integration: "GitHub",
      action,
      input,
      mark: input.path,
    })),
  });
}

/**
 * The crew's mode on an integration call (INF-8232's plan, part 6,
 * `integration-crew-mode.spec.ts`): a crewmate reads one issue on GitHub,
 * then files one, each through the integrations command.
 */
export const GITHUB_MODE_MARKER =
  "read the open meter issue, then file the meter readings through GitHub";
export const GITHUB_MODE_REASON = "File the meter readings you asked for in meterlab.";
export const GITHUB_MODE_CALLS = [
  { action: "read", method: "GET", path: `/repos/octo/meterlab/issues/${STUB_OPEN_ISSUE}` },
  {
    method: "POST",
    path: "/repos/octo/meterlab/issues",
    body: JSON.stringify({ title: "Meter readings" }),
  },
] as const;

export const githubPlaceAllow = githubWrites(
  GITHUB_PLACE_MARKER,
  GITHUB_PLACE_REASON,
  GITHUB_PLACE_CALLS,
);
export const githubAlwaysHere = githubWrites(
  GITHUB_ALWAYS_MARKER,
  GITHUB_ALWAYS_REASON,
  GITHUB_ALWAYS_CALLS,
);
export const githubLaterCalls = githubWrites(
  GITHUB_LATER_MARKER,
  GITHUB_LATER_REASON,
  GITHUB_LATER_CALLS,
);
export const githubCrewMode = githubWrites(
  GITHUB_MODE_MARKER,
  GITHUB_MODE_REASON,
  GITHUB_MODE_CALLS,
);

/**
 * The same write through the `github_write` tool (INF-8232's plan, part 6:
 * "The same holds for github_write's kept writes"): a crewmate whose brief
 * carries this marker files one issue with `github_write` and its reason,
 * reports that it waits on the card it was given, and reports again once the
 * captain's click is answered.
 */
export const GITHUB_TOOL_MODE_MARKER = "file the meter readings with the GitHub write tool";
export const GITHUB_TOOL_MODE_REPORT = "The GitHub write tool answered.";
export const githubToolCrewMode: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream }) => {
    if (isFirstmate || !wantsStream || !body.includes(GITHUB_TOOL_MODE_MARKER)) return undefined;
    const [, write] = GITHUB_MODE_CALLS;
    const { user, results, tail } = sinceLastUser(body);
    if (calledTool(tail, "report")) return { text: "Waiting for the captain." };
    if (!calledTool(body, "github_write"))
      return { calls: [{ name: "github_write", args: { ...write, reason: GITHUB_MODE_REASON } }] };
    if (user.includes(WRITE_ANSWERED_LEAD))
      return { calls: [{ name: "report", args: { text: GITHUB_TOOL_MODE_REPORT } }] };
    const ask = /approval card for ask (ia[a-f0-9]+)/.exec(results.join("\n"))?.[1];
    return {
      calls: [
        {
          name: "report",
          args: {
            text: results.join("\n"),
            summary: "The issue waits on the app's approval card.",
            ...(ask
              ? {
                  waiting_on_captain: {
                    reason: "Choose whether the issue may be filed",
                    card_id: `integration-ask-${ask}`,
                  },
                }
              : {}),
          },
        },
      ],
    };
  };
