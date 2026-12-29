import { INTEGRATIONS_COMMAND } from "../../../src/core/integrations";
import { WRITE_ANSWERED_LEAD } from "../../../src/core/orchestrator/deliveryWakes";
import type { ScriptedCall } from "../../helpers/scriptedCalls";
import { browserShellMessages } from "../browserScript";
import type { Scenario, ScenarioAnswer } from "../mockProvider";
import { calledTool, providerMessages, providerToolCalls, sinceLastUser } from "../providerRequest";

/**
 * The first mate uses what a person's own panel offers
 * (`panel-offers.spec.ts`; docs/integrations.md, "A panel's own actions").
 * Each marker is one captain message; its steps are the calls the first mate
 * makes in order, and `seen` keeps every answer the app gave them.
 */
export const MEALS_REASON = "You asked me to plan the week's dinners.";
/** With no apostrophe, since a crewmate's shell quotes it. */
export const CREW_REASON = "Put the dinner you picked on the plan.";
export const MEAL = { day: "Tuesday", meal: "Leek soup" };

const use = (action: string, input: Record<string, unknown>): ScriptedCall => ({
  name: "use_integration",
  args: { name: "Meals", action, input, reason: MEALS_REASON },
});

const TURNS = {
  "put leek soup on Tuesday in my meals panel": [
    { name: "integrations", args: {} },
    { name: "integrations", args: { name: "Meals" } },
    use("add_meal", MEAL),
  ],
  "read me this week's meals": [use("list_meals", {})],
  "swap Tuesday for a roast": [use("add_meal", { day: "Tuesday", meal: "Roast" })],
  "clear the week and add a meal with no day": [
    use("clear_week", {}),
    use("add_meal", { meal: "Roast" }),
  ],
  "read the meals while my panels are off": [use("list_meals", {})],
} satisfies Record<string, readonly ScriptedCall[]>;

export type MealsAsk = keyof typeof TURNS;
export type MealsSeen = Partial<Record<MealsAsk, string[]>>;

export function panelOffers(seen: MealsSeen): Scenario {
  return () =>
    ({ body, isFirstmate, wantsStream }): ScenarioAnswer | undefined => {
      if (!isFirstmate || !wantsStream) return undefined;
      const { user, results } = sinceLastUser(body);
      const ask = (Object.keys(TURNS) as MealsAsk[]).find((words) => user.includes(words));
      if (!ask) return undefined;
      const steps: readonly ScriptedCall[] = TURNS[ask];
      const next = steps[results.length];
      if (next) return { calls: [next] };
      seen[ask] = results;
      return { text: "That is what the panel answered." };
    };
}

/**
 * A crewmate uses the same panel from its own shell: a brief with this
 * marker lists the integrations, shows the panel, calls `add_meal` and
 * reports that it waits on the app's approval card, then what it heard.
 * `seen` keeps the newest of each command's answers and what it heard last.
 */
export const MEALS_CREW_MARKER = "plan Tuesday's dinner in my meals panel";
export type MealsCrewSeen = { listed?: string; shown?: string; heard?: string };

const SHOW = `${INTEGRATIONS_COMMAND} show Meals`;
const CALL = `${INTEGRATIONS_COMMAND} call Meals add_meal`;

export function panelOffersCrew(seen: MealsCrewSeen): Scenario {
  return () =>
    ({ body, isFirstmate, wantsStream }): ScenarioAnswer | undefined => {
      if (isFirstmate || !wantsStream || !body.includes(MEALS_CREW_MARKER)) return undefined;
      const { user, tail } = sinceLastUser(body);
      if (calledTool(tail, "report")) return { text: "Waiting for the captain." };
      const run = (command: string): ScenarioAnswer => ({
        calls: [{ name: "bash", args: { command } }],
      });
      if (user.includes(WRITE_ANSWERED_LEAD)) {
        seen.heard = user;
        return { calls: [{ name: "report", args: { text: "The dinner is planned." } }] };
      }
      const ran = (command: string) =>
        providerToolCalls(body).some((call) => String(call.args.command ?? "").startsWith(command));
      if (!ran(INTEGRATIONS_COMMAND)) return run(INTEGRATIONS_COMMAND);
      // The shell can answer before the app does: its kept answer is read with
      // the bare command, never by a second call.
      const shell = browserShellMessages(providerMessages(body));
      if (shell.pending) return { text: "The integrations command is still running." };
      const answer = shell.readings.findLast((message) => message.role === "tool")?.text ?? "";
      if (/^running: /m.test(answer) || /^code: BUSY$/m.test(answer))
        return run(INTEGRATIONS_COMMAND);
      if (!ran(SHOW)) {
        seen.listed = answer;
        return run(SHOW);
      }
      if (!ran(CALL)) {
        seen.shown = answer;
        return run(`${CALL} '${JSON.stringify(MEAL)}' --reason '${CREW_REASON}'`);
      }
      const ask = /approval card for ask (ia[a-f0-9]+)/.exec(answer)?.[1];
      if (!ask) {
        seen.heard = answer;
        return { calls: [{ name: "report", args: { text: "The call was answered at once." } }] };
      }
      return {
        calls: [
          {
            name: "report",
            args: {
              text: "The app is asking for this action.",
              summary: "The app is asking for this action.",
              waiting_on_captain: {
                reason: "Choose whether the meal goes on the plan",
                card_id: `integration-ask-${ask}`,
              },
            },
          },
        ],
      };
    };
}
