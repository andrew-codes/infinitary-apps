/** What each disposition does: labels to add and take off, whether and why it closes, and which kind of item it applies to. */
export const DISPOSITIONS: Readonly<
  Record<
    string,
    {
      add: readonly string[];
      remove?: readonly string[];
      close?: "not_planned" | "completed";
      only?: "issue" | "pull";
    }
  >
>;
/** The disposition a comment's mark names, or null for none or one not on the list. */
export function readMark(body: string | null | undefined): string | null;
/** Sets a disposition's labels on an item and closes it or opens it again, leaving on the hand-off labels `keep` names. */
export function applyDisposition(target: {
  github: unknown;
  owner: string;
  repo: string;
  issue: {
    number: number;
    state?: string;
    state_reason?: string | null;
    labels?: readonly { name: string }[];
    pull_request?: unknown;
  };
  disposition: string;
  keep?: readonly string[];
}): Promise<string>;
/** Runs for one new comment and says what it decided. */
export function applyMark(script: {
  github: unknown;
  context: unknown;
  core: { info(text: string): void };
}): Promise<string>;
