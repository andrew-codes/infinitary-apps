import type { ScriptedCall } from "../../helpers/scriptedCalls";
import type { Scenario } from "../mockProvider";
import { contextRepos, sinceLastUser } from "../providerRequest";

/**
 * Hermetic replay of a project's work while its folder moves (#1808), not a
 * claim that a live model obeys. One prompt has the first mate start a
 * crewmate in a working copy of its own, start one in the project's folder
 * itself, and file a task that waits. The first leaves a commit, a staged
 * edit, an unstaged one and a new file, then its turn is kept open until the
 * journey lets it go (`releaseThreadAnswer`), so the folder moves in the
 * middle of it; it then keeps git's own answer in the git folder it finds.
 * The second keeps where it works in the git folder there. `GO_ON` with a
 * task's key has the first mate send that crewmate on for one more turn.
 */
export const START_WORK = "set three tasks going in ";
export const COPY_TASK = "Read the meter in its own copy";
export const FOLDER_TASK = "Look after the folder itself";
export const WAITING_TASK = "Read the second meter later";
export const GO_ON = "have them go on with ";
const ONE_MORE = "Do the next part of it.";
const FOLDER_ANSWER = "That is where I work.";

/** Where each crewmate keeps what its shell found, in the git folder of the place it works in. */
export const MID_TURN_FILE = "mid-turn.txt";
export const WHERE_FILE = "where.txt";
export const NEXT_COMMIT = "feat: read the meter twice";

const COPY_WORK = [
  "printf 'read once\\n' > reading.txt",
  "git add reading.txt",
  "git commit -q -m 'feat: read the meter'",
  "printf 'staged\\n' > staged.txt",
  "git add staged.txt",
  "printf 'read twice\\n' > reading.txt",
  "printf 'loose\\n' > loose.txt",
].join(" && ");

const bash = (command: string): ScriptedCall => ({ name: "bash", args: { command } });

export const movedFolder: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream }) => {
    if (!wantsStream) return undefined;
    const { user, results } = sinceLastUser(body);
    if (isFirstmate) {
      const key = user.split(GO_ON)[1]?.match(/^\S+/)?.[0];
      if (key)
        return results.length === 0
          ? { calls: [{ name: "steer_crewmate", args: { task_id: key, message: ONE_MORE } }] }
          : { text: "Sent on." };
      if (!user.includes(START_WORK)) return undefined;
      const project = contextRepos(body).find(([name]) => user.includes(`${START_WORK}${name}`));
      const work = (title: string) => ({
        title,
        goal: title,
        user_words: title,
        repo_id: project?.[1],
      });
      const skipped = {
        rigor_ask: "quick",
        skipped_plan_because: "A folder move's fixture",
      } as const;
      const calls: ScriptedCall[] = [
        { name: "spawn_crewmate", args: { ...work(COPY_TASK), shape: skipped } },
        {
          name: "spawn_crewmate",
          args: { ...work(FOLDER_TASK), shape: { ...skipped, in_folder: true } },
        },
        { name: "create_task", args: { ...work(WAITING_TASK), start_policy: "on-request" } },
      ];
      const next = calls[results.length];
      return next ? { calls: [next] } : { text: "Under way." };
    }
    const more = user.includes(ONE_MORE);
    if (body.includes(COPY_TASK)) {
      if (more)
        return results.length === 0
          ? { calls: [bash(`git commit -q -a -m '${NEXT_COMMIT}'`)] }
          : { text: "Kept both readings." };
      if (results.length === 0) return { calls: [bash(COPY_WORK)] };
      if (results.length === 1)
        return {
          threadHeld: [
            bash(`git log -1 --format=%s > "$(git rev-parse --git-dir)/${MID_TURN_FILE}"`),
          ],
        };
      return { text: "The meter reads twice." };
    }
    if (body.includes(FOLDER_TASK)) {
      if (results.length > 0) return { text: FOLDER_ANSWER };
      // A second turn without the first one's answer is another conversation.
      const goesOn = !more || body.includes(FOLDER_ANSWER);
      return {
        calls: [bash(`${goesOn ? "pwd -P" : "echo a new conversation"} >> .git/${WHERE_FILE}`)],
      };
    }
    return undefined;
  };
