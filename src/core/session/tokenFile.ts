import { pathRulesOf } from "../folderMove/pathRules";

/**
 * A Pi resume token is its session file's path on the computer that runs the
 * session, so it is read by that computer's path rules, never this one's: a
 * Windows path under a Mac or Linux home is still a path (#1083).
 */
export function isFileToken(token: string): boolean {
  return pathRulesOf(token).isAbsolute(token);
}

/** The file name a path-shaped token ends in; any other token is its own name. */
export function tokenFileName(token: string): string {
  return pathRulesOf(token).basename(token);
}

/** The conversation a token names, the same on every computer: a Pi file's name without its suffix. */
export function conversationOf(token: string): string {
  return tokenFileName(token).replace(/\.jsonl$/, "");
}
