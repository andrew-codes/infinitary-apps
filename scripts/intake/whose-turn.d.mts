export type Turn = "us" | "author" | "anyone";
export type Mark = { disposition: string; at: number };
/** What happened on one open item, every time in milliseconds; the last four are a pull request's. */
export type TurnFacts = {
  kind: "issue" | "pull";
  createdAt: number;
  marks?: readonly Mark[];
  authorActs?: readonly number[];
  requiredFails?: boolean;
  versionAt?: number;
  crewUpdateAt?: number | null;
  note?: { waits: "author" | "main" | "none"; labeled: boolean; at: number; editedAt: number } | null;
};
/** Why it is that turn, in the words the run's index carries to the intake list. */
export const WHY: Readonly<
  Record<"requiredFails" | "checksFailed" | "asked" | "answered" | "welcome" | "unanswered", string>
>;
/** The reasons a pull request waits on its author whatever anyone says on it. */
export const CHECK_FAILS: ReadonlySet<string>;
export function whoseTurn(facts: TurnFacts): { turn: Turn; why: string; since: number };
export function lastAct(facts: Pick<TurnFacts, "authorActs">): number | null;
export function turnOfLabels(labels: readonly string[]): Turn | null;
export function labelChanges(labels: readonly string[], turn: Turn): { add: string[]; remove: string[] };
