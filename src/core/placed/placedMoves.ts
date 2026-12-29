import { mkdirSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { preparedPublicationRemote } from "@shared/contributions";
import { HERE } from "@shared/deviceNames";
import type { WorkOrderChannel, WorkOrderResponse } from "@shared/work";
import type { BundledRef, ReadableRef } from "@shared/workCopies";
import { bundleRef, commitOf, sha256Of } from "../workspace/bundles";
import { git } from "../workspace/git";
import type { LandingCheck } from "../workspace/landingRehearsal";
import { landingBranch } from "../workspace/localLand";
import type { PlacedCopiesOptions, PlacedCopy } from "./placedCopies";
import { type MoveCheckInput, rehearseMoveIn } from "./placedRehearsal";
import { sendSourceFile } from "./sourceFiles";
import { workingCopyAccount, workingCopyRunsIn } from "./workingCopyAccount";

/** What `PlacedCopies` lends the moves it hands to `PlacedMoves`: its queue, its asks and its bundles. */
export type PlacedMovesHost = {
  serial<T>(key: string, run: () => Promise<T>): Promise<T>;
  ask<C extends WorkOrderChannel>(
    deviceId: string,
    channel: C,
    args: unknown,
  ): Promise<WorkOrderResponse<C>>;
  take(
    deviceId: string,
    taskId: string,
    repoDir: string,
    ref: BundledRef,
    to: string,
  ): Promise<string | null>;
  download(
    deviceId: string,
    taskId: string,
    ref: ReadableRef,
    size: number,
    dir: string,
    file: string,
  ): Promise<void>;
  seed(deviceId: string, taskId: string): Promise<string>;
  movingOrigin(
    deviceId: string,
    taskId: string,
    repoId: string | null,
  ): Promise<{
    prepared: ReturnType<typeof preparedPublicationRemote>;
    origin: string | undefined;
  }>;
};

/**
 * The home's side of moving a started task between computers (docs/helper.md,
 * "Moving a started task"): packing its work out, making its working copy on
 * the computer it moves to, rehearsing the move there, and removing what the
 * move left behind. `PlacedCopies` keeps the queue these steps run in.
 */
export class PlacedMoves {
  constructor(
    private readonly options: PlacedCopiesOptions,
    private readonly host: PlacedMovesHost,
  ) {}

  /**
   * Packs a task's work on the computer it runs on to move it elsewhere
   * (docs/helper.md, "Moving a started task"): its conversation there is let
   * go, its branch comes home as a bundle into `refs/heads/<branch>` of the
   * task's repository here, and its pack is read into `pack` here, checked
   * against the digest that computer gave. Answers the commit the checkout
   * is at and the repository here.
   */
  moveOut(
    deviceId: string,
    taskId: string,
    attempt: string,
    pack: string,
    keep: readonly string[] = [],
  ): Promise<{ head: string; branch: string; repoDir: string }> {
    return this.host.serial(taskId, async () => {
      const record = this.options.tasks.get(taskId);
      if (!record) throw new Error("The task has no record here.");
      const repoDir = await this.options.homeRepo(record.repoId ?? null);
      if (!repoDir) throw new Error(`${HERE.This} has no repository for this task's work.`);
      const out = await this.host.ask(deviceId, "inf:working-copy:move-out", [
        {
          orderId: `move-out:${taskId}:${attempt}`,
          task: taskId,
          ...(keep.length ? { keep: [...keep] } : {}),
        },
      ]);
      const ref = `refs/heads/${out.branch}`;
      const sha = await this.host.take(deviceId, taskId, repoDir, "branch", ref);
      if (!sha || !(await commitOf(repoDir, out.head)))
        throw new Error("The task's commits did not arrive here.");
      mkdirSync(join(pack, ".."), { recursive: true, mode: 0o700 });
      await this.host.download(deviceId, taskId, "move", out.pack.size, join(pack, ".."), pack);
      if ((await sha256Of(pack)) !== out.pack.sha256)
        throw new Error("The moved work that arrived is not what was packed.");
      return { head: out.head, branch: out.branch, repoDir };
    });
  }

  /** A move's rehearsal on `deviceId` (`rehearseMoveIn`, placedRehearsal.ts). */
  async rehearseMoveIn(
    deviceId: string,
    taskId: string,
    input: MoveCheckInput,
  ): Promise<LandingCheck> {
    return rehearseMoveIn(
      {
        homeRepo: this.options.homeRepo,
        movingOrigin: (repoId) => this.host.movingOrigin(deviceId, taskId, repoId),
        check: (args) => this.host.ask(deviceId, "inf:working-copy:move-check", [args]),
      },
      taskId,
      input,
    );
  }

  /**
   * Makes the working copy of a task that moves to that computer from the
   * work packed here: a task with no project sends this Mac's workspace
   * first, as its start does; the branch's commits that computer lacks
   * cross as a bundle, the pack as a source file, and that computer makes
   * the working copy at `head` and unpacks the work, checked against what
   * left. Answers the working copy there.
   */
  moveIn(
    deviceId: string,
    taskId: string,
    attempt: string,
    input: { repoId: string | null; head: string; branch: string; pack: string },
  ): Promise<PlacedCopy> {
    return this.host.serial(taskId, async () => {
      const repoDir = await this.options.homeRepo(input.repoId);
      if (!repoDir) throw new Error(`${HERE.This} has no repository for this task's work.`);
      // A project kept here only, or cloned from a folder of this Mac, has
      // no origin that computer can clone: its commits cross in the bundle,
      // only those its repository there lacks, and that repository starts on
      // this one's branch at the commit the task's branch left it at.
      const { prepared, origin } = await this.host.movingOrigin(deviceId, taskId, input.repoId);
      const seed = input.repoId ? undefined : await this.host.seed(deviceId, taskId);
      const account = origin ? workingCopyAccount(this.options, deviceId, input.repoId) : {};
      const base = {
        task: taskId,
        ...(origin
          ? {
              project: {
                origin,
                ...(prepared?.pushOrigin ? { pushOrigin: prepared.pushOrigin } : {}),
                ...account,
              },
            }
          : input.repoId
            ? {
                project: {
                  local: input.repoId,
                  base: await integrationBase(
                    repoDir,
                    input.head,
                    this.options.workingBranch?.(input.repoId, taskId),
                  ),
                },
              }
            : {}),
        ...(seed ? { seed } : {}),
        head: input.head,
        branch: input.branch,
        ...workingCopyRunsIn(this.options, deviceId, taskId),
      };
      const asked = await this.host.ask(deviceId, "inf:working-copy:move-in", [
        { orderId: `move-in:${taskId}:${attempt}:ask`, ...base },
      ]);
      if (asked.outcome !== "need") throw new Error("The moved work was not asked for.");
      const dir = join(this.options.paths.crewmatesDir, taskId, "move");
      const bundleFile = join(dir, `move-${attempt}.bundle`);
      try {
        const made = await bundleRef(repoDir, `refs/heads/${input.branch}`, asked.have, bundleFile);
        if (made.sha !== input.head)
          throw new Error("The task's branch here is not at the moved work's commit.");
        let bundle: { name: string; size: number; sha256: string } | undefined;
        if (made.bundle) {
          const name = `move-${attempt}.bundle`;
          await sendSourceFile(this.options.devices, deviceId, taskId, name, bundleFile);
          bundle = { name, ...made.bundle };
        }
        const packName = `move-${attempt}.pack`;
        await sendSourceFile(this.options.devices, deviceId, taskId, packName, input.pack);
        const ready = await this.host.ask(deviceId, "inf:working-copy:move-in", [
          {
            orderId: `move-in:${taskId}:${attempt}`,
            ...base,
            ...(bundle ? { bundle } : {}),
            pack: { name: packName, ...(await digestOf(input.pack)) },
          },
        ]);
        if (ready.outcome !== "ready") throw new Error("The moved work was not taken there.");
        return { cwd: ready.dir, branch: ready.branch };
      } finally {
        await rm(bundleFile, { force: true });
      }
    });
  }

  /**
   * The working copy a task left on a computer it moved off, or a moved
   * copy a move that did not finish made there: once the task's work is
   * on the computer it runs on now, this one goes - its conversation there
   * closed for good, what it holds kept there as one commit only so the
   * copy can be removed, the copy removed, then the task's folder there.
   * Nothing of it comes here: the work it holds is the work that moved.
   * A task branch there with no folder beside it stays for the leftover
   * rule (`retireLeftover`). Throws while that computer is out of reach or
   * a step fails.
   *
   * `stay` names the move, the same on each try of it: that computer
   * answers a close order asked again as it answered it first, so a try
   * after an answer that never arrived still hears what its close ran and
   * kept there, which no later close can tell once its stops have run.
   */
  retireMoved(deviceId: string, taskId: string, stay: number): Promise<void> {
    return this.host.serial(taskId, async () => {
      if (!this.options.devices.inReach(deviceId))
        throw new Error(`${this.options.deviceName(deviceId)} is out of reach.`);
      await this.options.closeThere(deviceId, taskId, `move-close:${taskId}:${stay}`);
      const status = await this.host.ask(deviceId, "inf:working-copy:status", [{ task: taskId }]);
      // A branch with no folder may hold work that never moved, such as a
      // leftover a move refused to replace (`takeLeftoverBranch`): the
      // leftover rule saves its unmerged work here before it goes.
      if (status.present && status.folder !== null) {
        const stamp = this.options.now();
        const { kept } = await this.host.ask(deviceId, "inf:working-copy:keep", [
          { orderId: `move-keep:${taskId}:${stamp}`, task: taskId },
        ]);
        await this.host.ask(deviceId, "inf:working-copy:retire", [
          { orderId: `move-retire:${taskId}:${stamp}`, task: taskId, kept: kept?.sha ?? null },
        ]);
      }
      await this.host.ask(deviceId, "inf:session:remove", [
        { orderId: `move-remove:${taskId}:${this.options.now()}`, task: taskId },
      ]);
    });
  }
}

/**
 * Where a project's repository on another computer starts when it has no
 * origin there to clone: the branch a local merge lands in here
 * (`landingBranch`), at the commit the task's branch left it at, or the
 * task's commit when they share none.
 */
async function integrationBase(
  repoDir: string,
  head: string,
  workingBranch?: string | null,
): Promise<{ branch: string; sha: string }> {
  const named = workingBranch?.trim();
  const branch = named
    ? await landingBranch(repoDir, named)
    : (await landingBranch(repoDir)) || "main";
  const sha = await git(repoDir, ["merge-base", `refs/heads/${branch}`, head]).catch(() => head);
  return { branch, sha };
}

async function digestOf(file: string): Promise<{ size: number; sha256: string }> {
  return {
    size: statSync(file).size,
    sha256: await sha256Of(file),
  };
}
