import { SECRETS_GIVE_ENDED_LEAD } from "../../../src/core/orchestrator/deliveryWakes";
import { SECRETS_COMMAND } from "../../../src/core/secrets/commandWords";
import type { SecretGiveRequest } from "../../../src/core/secrets/give";
import type { Scenario } from "../mockProvider";
import { calledTool, sinceLastUser } from "../providerRequest";

export const GIVE_GOAL = "Connect the notes with the key Secrets keeps, from the Mac mini.";
export const GIVE_REPORT = "The notes connection has its key.";

const quote = (word: string) => `'${word.replaceAll("'", "'\\''")}'`;

/**
 * INF-17632's "every crewmate": one on a computer that runs work asks by
 * command to hand a kept secret to a connection of the home's, and reports
 * once the wake says it was given. Only the model's choices stand in: the
 * command, the way home, the card and the wake are the app's own.
 * `give` is read when the crewmate starts, since the secret's reference
 * exists only once the home is up; `words` are the task's own goal and report.
 */
export function giveElsewhere(
  give: () => SecretGiveRequest,
  words = { goal: GIVE_GOAL, report: GIVE_REPORT },
): Scenario {
  return () => {
    let asked = false;
    return ({ body, isFirstmate, wantsStream, latestUserTail }) => {
      if (isFirstmate || !wantsStream || !body.includes(words.goal)) return undefined;
      if (!asked) {
        asked = true;
        const { id, reason, secret, to } = give();
        return {
          calls: [
            {
              name: "bash",
              args: {
                command: `${SECRETS_COMMAND} give ${secret} --to ${quote(JSON.stringify(to))} --reason ${quote(reason)} --id ${id}`,
                description: "Hand over the kept key",
              },
            },
          ],
        };
      }
      const { user } = sinceLastUser(body);
      if (!user.includes(`${SECRETS_GIVE_ENDED_LEAD} ${give().id}`))
        return { text: "The give waits for its card; its end arrives as a wake." };
      if (!calledTool(latestUserTail, "report"))
        return { calls: [{ name: "report", args: { text: words.report, summary: words.report } }] };
      return { text: "Reported the give." };
    };
  };
}
