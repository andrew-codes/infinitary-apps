import type { RepoView } from "@shared/repos";
import type { Forge } from "../forge";
import type { BatchesOptions } from "./batches";
import {
  batchVersionIn,
  type CombineInput,
  combine,
  generatedOnTop,
  landedCommits,
  missingCredit,
  pushBatch,
} from "./combine";
import { removeLeftovers } from "./leftovers";
import { outsideTurn, turnEffect, turnGitRead, turnRead } from "./turns";

type Call<T> = Extract<T, (...args: never[]) => Promise<unknown>>;

/** Each call of a host that a turn waits on. */
type ForgeCall = {
  [K in keyof Forge]-?: [Call<NonNullable<Forge[K]>>] extends [never] ? never : K;
}[keyof Forge];

/**
 * Whether each call only reads the host, so a pass offers its turn meanwhile, or changes
 * something there, so it keeps the turn until the answer is saved.
 */
const FORGE_CALLS: Record<ForgeCall, "read" | "effect"> = {
  storyDestination: "read",
  listProjects: "read",
  listProjectsPaged: "read",
  findProject: "read",
  projectAccess: "read",
  defaultBranch: "read",
  branchHead: "read",
  branchPage: "read",
  branchChecks: "read",
  changeFor: "read",
  checks: "read",
  branchesAt: "read",
  holdsCommit: "read",
  inHostQueue: "read",
  mergeWays: "read",
  mergeTaskRefused: "read",
  mergeTaskFailed: "read",
  teamQueueLeftovers: "read",
  checksReadRecord: "read",
  runsRunning: "read",
  watchedRuns: "read",
  watchedChecks: "read",
  pull: "read",
  pullComments: "read",
  commitFiles: "read",
  ownComments: "read",
  branchRules: "read",
  reviewRequired: "read",
  openChange: "effect",
  updateChangeBody: "effect",
  markReady: "effect",
  putIn: "effect",
  putInSkippingRules: "effect",
  deleteBranch: "effect",
  cancelChecks: "effect",
  close: "effect",
  closeWithNote: "effect",
  approveChange: "effect",
  writeComment: "effect",
  deleteComment: "effect",
};

/** The host as a turn calls it. Its own calls to itself are part of the one it is answering. */
function forgeInTurn(repo: RepoView, forge: Forge): Forge {
  return new Proxy(forge, {
    get(target, name) {
      const value: unknown = Reflect.get(target, name);
      if (typeof value !== "function") return value;
      const call = (...args: unknown[]) => value.apply(target, args);
      const kind = (FORGE_CALLS as Partial<Record<PropertyKey, "read" | "effect">>)[name];
      if (kind === "effect") return (...args: unknown[]) => turnEffect(() => call(...args));
      if (kind === "read")
        return (...args: unknown[]) =>
          turnRead(
            () => call(...args),
            () => JSON.stringify([repo.origin, name, args]),
          );
      return call;
    },
  });
}

/** `owner` with each of its functions run outside the turn that calls it. */
function calledOutside<T extends object>(owner: T): T {
  return new Proxy(owner, {
    get(target, name) {
      const value: unknown = Reflect.get(target, name);
      return typeof value === "function"
        ? (...args: unknown[]) => outsideTurn(() => value.apply(target, args))
        : value;
    },
  });
}

/**
 * Everything a combine's answer comes from: what it is given, and what its questions of the
 * record and the tasks answer for these changes. The commits' date is left out, and each
 * change's own time with it, since the same changes combined a minute later are the same batch.
 */
export function combineKey({ at: _at, changes, fixTasks, ...input }: CombineInput): string {
  const carriers = [
    ...(input.versions ?? []),
    ...changes.flatMap(({ onBatch }) => (onBatch ? [onBatch] : [])),
  ];
  const carried = new Set(
    carriers.flatMap(({ members }) => members.map((member) => member.taskId)),
  );
  return JSON.stringify([
    input,
    changes.map(({ at: _when, ...change }) => change),
    [...(fixTasks ?? [])],
    changes.map((change) => [
      change.after && input.merged?.(change.after),
      input.unmergedBase?.(change),
      input.mergedBase?.(change),
      input.parentVersions?.(change),
      changes
        .filter((parent) => parent.taskId === change.after)
        .map((parent) => input.stackReplay?.(change, parent)),
    ]),
    [...carried].map((taskId) => input.mergedWith?.(taskId)),
  ]);
}

/**
 * The owner's options as a project's turns use them (`BatchTurns`): each read of git or the
 * host offers the turn, each push and host write keeps it until its answer is saved, and what
 * the owner's callbacks start is no part of it. Outside a turn, as in a try on the waiting
 * batch's tip, every one of them is called as it is.
 */
export function turnOptions(options: BatchesOptions): BatchesOptions {
  const { unnamedBase, comments } = options;
  const combineNow = options.combine ?? combine;
  const builtOnVersion = options.builtOnVersion ?? batchVersionIn;
  const landed = options.landed ?? landedCommits;
  const creditLost = options.creditLost ?? missingCredit;
  const generated = options.generated ?? generatedOnTop;
  const push = options.push ?? pushBatch;
  const leftovers = options.leftovers ?? removeLeftovers;
  /** The versions the project's line and open batch hold, any of which a change can sit on. */
  const versions = (repoId: string) => {
    const batch = options.repos.get(repoId)?.batch;
    return [...(batch?.open?.members ?? []), ...(batch?.line ?? [])].map(({ taskId, head }) => [
      taskId,
      head,
    ]);
  };
  return {
    ...calledOutside(options),
    repos: calledOutside(options.repos),
    forgeFor: (repo) => forgeInTurn(repo, options.forgeFor(repo)),
    combine: (input) =>
      turnGitRead(
        () => combineNow(input),
        () => `combine:${combineKey(input)}`,
      ),
    builtOnVersion: (input) =>
      turnGitRead(
        () => builtOnVersion(input),
        () => `built-on:${JSON.stringify(input)}`,
      ),
    landed: (input) =>
      turnGitRead(
        () => landed(input),
        () => `landed:${JSON.stringify(input)}`,
      ),
    creditLost: (input) =>
      turnGitRead(
        () => creditLost(input),
        () => `credit:${JSON.stringify({ ...input, landed: [...input.landed] })}`,
      ),
    generated: (input) =>
      turnGitRead(
        () => generated(input),
        () => `generated:${JSON.stringify({ ...input, at: undefined })}`,
      ),
    ...(unnamedBase
      ? {
          unnamedBase: (change, repo) =>
            turnGitRead(
              () => unnamedBase(change, repo),
              () =>
                `unnamed-base:${JSON.stringify([repo.origin, change.taskId, change.head, versions(repo.id)])}`,
            ),
        }
      : {}),
    ...(comments
      ? {
          comments: (input) =>
            turnRead(
              () => comments(input),
              () =>
                `comments:${JSON.stringify([input.repo.origin, input.open.branch, input.pull])}`,
            ),
        }
      : {}),
    push: (input) => turnEffect(() => push(input)),
    // It deletes branches, so it is one effect whole, its own look at the host included.
    leftovers: (input) => turnEffect(() => leftovers(input)),
  };
}
