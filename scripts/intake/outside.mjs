/**
 * Who counts as an outside account: not automation, and without write or admin permission on the
 * project; and which items intake answers. Intake's list (owed-items.mjs), the recheck of whose turn
 * each item is (turn-facts.mjs) and the stable release card's contributor row
 * (scripts/release-card.ts) share the bot test and the write permissions; intake's writer test also
 * requires an owner, member, collaborator or contributor association, while the card judges by permission alone.
 */

import { isRegistryItem, REGISTRY_BRANCH } from "../intake-labels.mjs";

/** The collaborator permission answers that can write; GitHub's `permission` field folds maintain into write and triage into read. */
export const WRITES = new Set(["admin", "write"]);
const AUTOMATION = new Set(["dependabot", "renovate"]);

/** The login of an item or comment, as GitHub's API or a saved read names it. */
export const loginOf = (thing) => thing.user?.login ?? thing.author ?? "";

/** Whether an item or comment comes from a bot or a dependency updater. */
export const isAutomation = (thing) =>
  thing.user?.type === "Bot" || /\[bot\]$/.test(loginOf(thing)) || AUTOMATION.has(loginOf(thing));

/** The account a workflow of this repository comments as. */
export const WORKFLOW_BOT = "github-actions[bot]";

/** Whether a comment's words open with the crewmate line, alone on the first line. */
export const opensAsCrew = (body, crewmateLine) =>
  String(body ?? "").replace(/\r\n/g, "\n").trim().split("\n", 1)[0].trim() === crewmateLine;

/**
 * Whether a comment is a reply GitHub's side of intake posted, marked or a first reply, which counts
 * as the crew's; every other comment of the same bot, such as a check's note, does not.
 */
export const isBotCrewReply = (comment, crewmateLine) =>
  loginOf(comment) === WORKFLOW_BOT && opensAsCrew(comment.body, crewmateLine);

/**
 * GitHub's author associations that may hold write access; any other cannot write. A workflow's own
 * token cannot see a private organization membership, so there a member who has committed reads as
 * CONTRIBUTOR; the collaborator permission then decides, as for the others.
 */
const MAY_WRITE = new Set(["OWNER", "MEMBER", "COLLABORATOR", "CONTRIBUTOR"]);

/** Whether the collaborator permission of an item's or comment's author has to be read to know if they can write. */
export const mayWrite = (thing) => !isAutomation(thing) && MAY_WRITE.has(thing.author_association);

/** On an item filed with /feedback, which intake answers whoever filed it. */
const FEEDBACK_LABEL = "from-app";

/**
 * Why intake leaves an item alone, or null when it answers it. `labels` are the item's label names,
 * `canWrite` whether its author can write, and `base` a pull request's base branch, which names a
 * listing before its label does.
 */
export function leftAlone(item, { labels, canWrite, base }) {
  if (isRegistryItem(labels) || base === REGISTRY_BRANCH) return "registry";
  if (isAutomation(item)) return "automation";
  return canWrite && !labels.includes(FEEDBACK_LABEL) ? "canWrite" : null;
}

/** Whether an item's author is an outside person, from GitHub's collaborator permission for that login. */
export const isOutside = (thing, permission) => !isAutomation(thing) && !WRITES.has(permission);
