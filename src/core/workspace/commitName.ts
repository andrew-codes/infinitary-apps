import { forgeOf } from "@shared/forge";
import { isForgeHostName } from "@shared/forges";
import type { TaskShell } from "../session/session";
import { APP_GIT_EMAIL, APP_GIT_NAME, configMatching, effectiveConfigValues, git } from "./git";
import { branchOfTaskFrom, TASK_MARKS } from "./taskBranches";
import { taskCloneAt } from "./taskCloneFile";

export type CommitName = { name: string; email: string };

/**
 * The name a crew commit carries when nothing else names anyone: the app's
 * own identity, whose address has no account behind it.
 */
export const CREW_FALLBACK_COMMIT_NAME: CommitName = {
  name: APP_GIT_NAME,
  email: APP_GIT_EMAIL,
};

/**
 * A git that never answers must not hold a session's open. Each git has all
 * of it: where programs start slowly, several answers that each come in time
 * can add up to more (#1770).
 */
const GIT_ANSWERS_WITHIN_MS = 10 * 1000;

/** The settings that say where a task's branch lives, with the mark that says which branch is the task's. */
const BRANCH_AND_REMOTES = `${TASK_MARKS}|^branch\\..*\\.remote$|^remote\\..*\\.url$`;

/**
 * The variables git reads a commit's author from ahead of saved settings,
 * dropped for the read: an app started from a crewmate's shell inherits
 * that shell's pair.
 */
const INHERITED_AUTHOR = { GIT_AUTHOR_NAME: undefined, GIT_AUTHOR_EMAIL: undefined };

/**
 * The name git would commit under in `cwd` from saved settings alone: the
 * repository's, then the person's, then the system's, or null where none is
 * saved. `useConfigOnly` stops git guessing one from the account and
 * computer names. A git that gave no answer fails this: its silence is not
 * a person who saved no name.
 */
async function savedCommitName(cwd: string): Promise<CommitName | null> {
  const ident = await git(cwd, ["-c", "user.useConfigOnly=true", "var", "GIT_AUTHOR_IDENT"], {
    env: INHERITED_AUTHOR,
    limitMs: GIT_ANSWERS_WITHIN_MS,
  }).catch((error: unknown) => {
    // Git's own way to end where no usable name is saved.
    if ((error as { code?: unknown }).code === 128) return "";
    throw error;
  });
  // "Name <email> 1764000000 -0800"
  const [, name, email] = /^(.+?) <([^<>]+)> \d+ [+-]\d{4}$/.exec(ident) ?? [];
  return name && email ? { name, email } : null;
}

/**
 * Git's saved name in `cwd`, else Infinitary's, with neither a connection's
 * Commits as nor an account's address: a folder repair's commits and a
 * batch's own merge commit.
 */
export async function resolveCommitName(cwd: string): Promise<CommitName> {
  return (await savedCommitName(cwd)) ?? CREW_FALLBACK_COMMIT_NAME;
}

/**
 * The names one host's sign-in gives a crew commit: the connection's
 * Commits as, and the account's private commit address.
 */
export type HostCommitNames = { commitsAs: CommitName | null; account: CommitName | null };

/** No account for the task on its host. */
export const NO_HOST_NAMES: HostCommitNames = { commitsAs: null, account: null };

/**
 * The name a crewmate session commits under (`docs/forge.md`, "Commit
 * identity on a connection"), highest first: the task's host connection's
 * Commits as, Git's saved settings, the account's private commit address,
 * then Infinitary. Git's settings outrank the address because a person who
 * saved a name there chose it, and the address only stands in for no choice.
 */
export async function sessionCommitName(
  cwd: string,
  task: { branch: string | null | undefined } | { taskId: string },
  names: (host: string) => HostCommitNames,
): Promise<CommitName> {
  // A task's own clone has settings its container can write, so its project's say who commits.
  const from = taskCloneAt(cwd)?.repoDir ?? cwd;
  const reading = configMatching(from, BRANCH_AND_REMOTES, GIT_ANSWERS_WITHIN_MS);
  // A review can detach HEAD. Attribution belongs to the assigned branch,
  // not its checkout or a URL rewritten to a transport mirror.
  const [settings, branch] = await Promise.all([
    reading,
    "branch" in task
      ? task.branch
      : branchOfTaskFrom(from, task.taskId, reading, GIT_ANSWERS_WITHIN_MS),
  ]);
  const remote = branch && settings.get(`branch.${branch}.remote`)?.at(-1);
  const url = effectiveConfigValues(settings.get(`remote.${remote || "origin"}.url`) ?? [])[0];
  if (remote && remote !== "." && !url) throw new Error("The task's saved remote has no address.");
  const host = forgeOf(url).host;
  const named = host && isForgeHostName(host) ? names(host) : NO_HOST_NAMES;
  if (named.commitsAs) return named.commitsAs;
  return (await savedCommitName(from)) ?? named.account ?? CREW_FALLBACK_COMMIT_NAME;
}

/**
 * A crewmate session's shell with its commit name laid over it. Git reads
 * these variables ahead of `-c user.name` and every saved setting, so a
 * command that passes another name that way still commits under this one;
 * a command's own `--author`, or its own `GIT_AUTHOR_*` or
 * `GIT_COMMITTER_*` prefix, still outranks them.
 */
export function withCommitName(shell: TaskShell | undefined, commit: CommitName): TaskShell {
  return {
    ...shell,
    env: {
      ...shell?.env,
      GIT_AUTHOR_NAME: commit.name,
      GIT_AUTHOR_EMAIL: commit.email,
      GIT_COMMITTER_NAME: commit.name,
      GIT_COMMITTER_EMAIL: commit.email,
    },
    path: shell?.path ?? [],
  };
}
