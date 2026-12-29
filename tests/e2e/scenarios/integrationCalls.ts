import { INTEGRATIONS_COMMAND } from "../../../src/core/integrations";
import { WRITE_ANSWERED_LEAD } from "../../../src/core/orchestrator/deliveryWakes";
import { browserShellMessages } from "../browserScript";
import type { Scenario, ScenarioAnswer } from "../mockProvider";
import { calledTool, providerMessages, sinceLastUser } from "../providerRequest";

/** One call a crewmate makes through the integrations command. */
export type IntegrationCall = {
  integration: string;
  action: string;
  input: Record<string, unknown>;
  /** A value of `input` no other call of the script holds, which tells this call was made. */
  mark: string;
};

/** The call's shell line; the input sits between single quotes, so it may hold none. */
function commandOf(call: IntegrationCall, reason: string): string {
  return `${INTEGRATIONS_COMMAND} call ${call.integration} ${call.action} '${JSON.stringify(call.input)}' --reason '${reason}'`;
}

/**
 * Whether the conversation already carries this call. Its command sits in the
 * request escaped once or twice, so the mark is found by the quote that ends
 * it: one mark may be the start of the next.
 */
function issued(body: string, call: IntegrationCall): boolean {
  const mark = call.mark.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`${mark}\\\\*"`).test(body);
}

/**
 * A crewmate whose brief carries `marker` makes `calls` in order, each in its
 * own shell. A call kept for the captain makes it report that it waits on the
 * card; the captain's answer, or a call that ran or was refused, moves it to
 * the next. After the last it reports what it heard after `report`.
 */
export function integrationCalls(script: {
  marker: string;
  reason: string;
  report: string;
  calls: readonly IntegrationCall[];
}): Scenario {
  const { marker, reason, report, calls } = script;
  return () =>
    ({ body, isFirstmate, wantsStream }) => {
      if (isFirstmate || !wantsStream || !body.includes(marker)) return undefined;
      const current = sinceLastUser(body);
      if (calledTool(current.tail, "report")) return { text: "Waiting for the captain." };
      const next = (heard: string): ScenarioAnswer => {
        const call = calls.find((one) => !issued(body, one));
        if (!call) return { calls: [{ name: "report", args: { text: `${report}${heard}` } }] };
        return { calls: [{ name: "bash", args: { command: commandOf(call, reason) } }] };
      };
      const answered =
        current.user.includes(WRITE_ANSWERED_LEAD) ||
        current.user.startsWith("[fm-op] the captain's click on ask");
      if (answered && !calledTool(current.tail, "bash")) return next(current.user);
      if (!calledTool(body, "bash")) return next("");
      // The shell can answer before the app does: read its kept answer with the
      // bare command, as the Notes scenarios do (INF-3046).
      const shell = browserShellMessages(providerMessages(body));
      if (shell.pending) return { text: "The integrations command is still running." };
      const answer = shell.readings.findLast((message) => message.role === "tool")?.text ?? "";
      if (/^running: /m.test(answer) || /^code: BUSY$/m.test(answer))
        return { calls: [{ name: "bash", args: { command: INTEGRATIONS_COMMAND } }] };
      const ask = /approval card for ask (ia[a-f0-9]+)/.exec(answer)?.[1];
      if (ask)
        return {
          calls: [
            {
              name: "report",
              args: {
                text: "The app is asking for this action.",
                summary: "The app is asking for this action.",
                waiting_on_captain: {
                  reason: "Choose whether the action may run",
                  card_id: `integration-ask-${ask}`,
                },
              },
            },
          ],
        };
      return next(answer);
    };
}
