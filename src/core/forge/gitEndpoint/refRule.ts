import { isZeroOid, type RefCommand } from "./pktLine";

/**
 * Which refs a push through the endpoint may move (`docs/forge.md`, "Crew
 * git through the app"). The rule, in one sentence each:
 *
 * - A crewmate's push may create, update, force or delete only a branch
 *   (`refs/heads/`), never the repository's default branch or a project's
 *   working branch, and only one its task owns: its recorded branch, a
 *   branch it declared through the app, or one it created through the
 *   endpoint in this repository, here or on the computer it moved from;
 *   a branch that does not exist yet may be created.
 * - A key that only fetches pushes nothing.
 * - The app's own git pushes the refs its one operation names.
 * - A push moves nothing unless every ref it names may move: each refused
 *   ref says why, and the rest say another ref was refused. A rule that
 *   checked only the first ref of a push let the rest through in another
 *   git proxy (CVE-2025-54583); every ref is read here.
 */

export type PushRights =
  | {
      kind: "task";
      /** Branch names the task owns anywhere on this host: recorded and declared. */
      owned: ReadonlySet<string>;
      /** Branch names the task created in this repository, through this endpoint or one a move carried them from. */
      createdHere: ReadonlySet<string>;
    }
  | { kind: "app"; refs: ReadonlySet<string> | "any" }
  | { kind: "fetch" };

export type RepositoryFacts = {
  /**
   * The repository's default branch as the host names it; "" for an empty
   * repository that names none yet; null where it could not be read, which
   * refuses every crew ref.
   */
  defaultBranch: string | null;
  /** The working branches of the projects the app manages, which only a merge moves. */
  workingBranches: ReadonlySet<string>;
};

export type RefVerdict = { ref: string; allowed: boolean; reason: string; creates: boolean };

const BRANCH = "refs/heads/";

/** Why a ref may not move, or undefined when it may, judged alone. */
function refusalOf(
  command: RefCommand,
  rights: PushRights,
  repo: RepositoryFacts,
): string | undefined {
  // i18n-exempt: git's report for a refused ref, read by crewmates and in English
  if (rights.kind === "fetch") return "refused: this key fetches only, it pushes nothing";
  if (rights.kind === "app") {
    return rights.refs === "any" || rights.refs.has(command.ref)
      ? undefined
      : // i18n-exempt: git's report for a refused ref, read by crewmates and in English
        "refused: not a ref this operation of the app pushes";
  }
  if (command.ref.startsWith("refs/tags/"))
    // i18n-exempt: git's report for a refused ref, read by crewmates and in English
    return "refused: a tag is made through a write the person approves, never a crewmate's push";
  // i18n-exempt: git's report for a refused ref, read by crewmates and in English
  if (!command.ref.startsWith(BRANCH)) return "refused: a crewmate pushes branches only";
  const branch = command.ref.slice(BRANCH.length);
  if (repo.defaultBranch === null)
    // i18n-exempt: git's report for a refused ref, read by crewmates and in English
    return "refused: the endpoint could not read this repository's default branch";
  if (branch === repo.defaultBranch)
    return `refused: ${branch} is the default branch; changes reach it through the merge card`;
  if (repo.workingBranches.has(branch))
    return `refused: ${branch} is a working branch; changes reach it through the merge card`;
  if (rights.owned.has(branch) || rights.createdHere.has(branch)) return undefined;
  if (isZeroOid(command.old) && !isZeroOid(command.new)) return undefined;
  return `refused: this task did not create or declare ${branch}; push a new branch, or open your change from it through the app first`;
}

/** The verdict on each ref of one push, in the order the push names them. */
export function pushVerdicts(
  commands: readonly RefCommand[],
  rights: PushRights,
  repo: RepositoryFacts,
): RefVerdict[] {
  const alone = commands.map((command) => ({ command, refusal: refusalOf(command, rights, repo) }));
  const anyRefused = alone.some(({ refusal }) => refusal !== undefined);
  return alone.map(({ command, refusal }) => ({
    ref: command.ref,
    allowed: !anyRefused,
    // i18n-exempt: git's report for a refused ref, read by crewmates and in English
    reason: refusal ?? (anyRefused ? "not pushed: another ref in this push was refused" : ""),
    creates: isZeroOid(command.old) && !isZeroOid(command.new),
  }));
}
