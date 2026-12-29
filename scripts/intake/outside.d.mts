export type Account = { user?: { login?: string; type?: string } | null; author?: string };
/** Collaborator permissions that can write. */
export const WRITES: ReadonlySet<string>;
/** The login of an item or comment, as GitHub's API or a saved read names it. */
export function loginOf(thing: Account): string;
/** Whether an item or comment comes from a bot or a dependency updater. */
export function isAutomation(thing: Account): boolean;
/** The account a workflow of this repository comments as. */
export const WORKFLOW_BOT: string;
/** Whether a comment's words open with the crewmate line. */
export function opensAsCrew(body: string | null | undefined, crewmateLine: string): boolean;
/** Whether a comment is a reply GitHub's side of intake posted. */
export function isBotCrewReply(comment: Account & { body?: string | null }, crewmateLine: string): boolean;
/** Whether the collaborator permission of an item's or comment's author has to be read to know if they can write. */
export function mayWrite(thing: Account & { author_association?: string }): boolean;
/** Why intake leaves an item alone, or null when it answers it. */
export function leftAlone(
  item: Account,
  facts: { labels: readonly string[]; canWrite: boolean; base?: string },
): "registry" | "automation" | "canWrite" | null;
/** Whether an item's author is an outside person, from GitHub's collaborator permission for that login. */
export function isOutside(thing: Account, permission: string): boolean;
