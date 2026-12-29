import type { ScriptedArgs, ScriptedCall } from "../../helpers/scriptedCalls";
import type { Scenario, ScenarioAnswer } from "../mockProvider";
import { calledTool, sinceLastUser } from "../providerRequest";

/**
 * A crewmate that goes on reporting while the first mate holds its task and a
 * job of its own runs (issue #2004). Each steer has it report one way: twice
 * with a check-back while its job runs, then, after the app's restart ends
 * that job, plainly, and last with a wait on the captain and no card up. The
 * captain's words name the one hold the first mate sets.
 */
export const UNHEARD_TITLE = "Ask the vendor about the meter";
export const SETUP_REPORT = "The ticket is sent; the vendor has to answer it.";
export const HOLD_REASON = "the vendor answers the ticket";

/**
 * The steers, and what the crewmate says on each. A steer's words carry no
 * colon or quote: the stand-in first mate reads the message after the task's
 * title and its colon.
 */
export const MAIL_STEP = {
  steer: "Mail arrived, so read it",
  report: "The mail refuses our plan, so the ticket needs the plan's owner.",
} as const;
export const SECOND_MAIL_STEP = {
  steer: "A second mail arrived, so read it too",
  report: "The second mail only confirms the ticket's number.",
} as const;
export const AFTER_RESTART_REPORT = "The meter suite stopped with the app; the ticket stands.";
export const WAIT_STEP = {
  steer: "Start the meter suite again and say what you wait for",
  report: "Someone has to choose who owns the vendor's plan.",
  wait: "choose who owns the vendor's plan",
} as const;

/** The captain's words for the hold, which the stand-in first mate reads. */
export const askHold = (key: string, until: string) => `Hold ${key} until ${until}.`;

const CHECK_BACK = { minutes: 60, waiting_for: "the meter suite" };

export const unheardReportsScenario: Scenario = () => (request) => {
  const { body, isFirstmate, wantsStream, hasToolResults } = request;
  if (!wantsStream) return undefined;
  const turn = sinceLastUser(body);
  if (isFirstmate) {
    const hold = /Hold ([A-Z][A-Z0-9]*-\d+) until (\S+Z)\./.exec(turn.user);
    if (!hold) return undefined;
    if (hasToolResults) return { text: "Held." };
    const args = { task: hold[1] ?? "", hold: { until: hold[2] ?? "", reason: HOLD_REASON } };
    return { calls: [{ name: "update_task", args }] };
  }
  if (!body.includes(UNHEARD_TITLE)) return undefined;
  const done = turn.results.length;
  if (turn.user.includes(MAIL_STEP.steer))
    return [
      suite(),
      report({ text: MAIL_STEP.report, check_back: CHECK_BACK }),
      { text: "Reported." },
    ][Math.min(done, 2)];
  if (turn.user.includes(SECOND_MAIL_STEP.steer))
    return done
      ? { text: "Reported." }
      : report({ text: SECOND_MAIL_STEP.report, check_back: CHECK_BACK });
  if (turn.user.includes(WAIT_STEP.steer))
    return [
      suite(),
      report({ text: WAIT_STEP.report, waiting_on_captain: { reason: WAIT_STEP.wait } }),
      { text: "Reported." },
    ][Math.min(done, 2)];
  if (!calledTool(body, "report")) return report({ text: SETUP_REPORT });
  if (done) return { text: "Reported." };
  // What is left is the restart's own message that the quit stopped its job.
  return body.includes(AFTER_RESTART_REPORT)
    ? { text: "Nothing changed." }
    : report({ text: AFTER_RESTART_REPORT });
};

/** The job outlives each launch: the app's quit stops it. */
function suite(): ScenarioAnswer {
  return {
    calls: [
      {
        name: "bash",
        args: { command: "sleep 300", background: true, description: "Run the meter suite" },
      },
    ],
  };
}

function report(args: ScriptedArgs<"report">): { calls: ScriptedCall[] } {
  return { calls: [{ name: "report", args }] };
}
