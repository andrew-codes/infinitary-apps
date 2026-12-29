import { randomUUID } from "node:crypto";

/** One secret an allowance covers, at the exact record the captain allowed. */
export type TaskUseSecret = { ref: string; version: number; revision: string };

/**
 * One task's allowance (docs/secrets.md, "Allow for this task"): the exact
 * secrets, for that one task, on the computer its programs run on: this one
 * when `computer` is absent, or a computer that runs work by its device id
 * (`label` is only for Settings). It binds no program: any program the task
 * runs may use these secrets. `program` names the program whose card granted
 * it, only for an older window's Settings row, which still reads one.
 */
export type TaskUse = {
  id: string;
  task: string;
  computer?: { id: string; label: string };
  program: string;
  secrets: TaskUseSecret[];
  since: number;
};

/**
 * The task allowances held now, owned by ProtectedSecrets as ReadAccess owns
 * bounded reads. Each one was granted by a fresh confirmation of the person on
 * this computer. This answers from memory; its owner saves each change
 * (`SavedTaskUses`) and starts with the saved ones. The task is the app's own
 * channel's word for who asked, never the request's, and it organizes no
 * other authority: a same-user program holding that task's channel can use it
 * (docs/secrets.md, "Threat model and the accepted boundary").
 *
 * A task holds at most one allowance on each computer: a later yes in the same
 * task there adds its secrets to it, keeping its id, so a run waiting under it
 * keeps waiting, and a secret's newer record replaces the older one.
 */
export class TaskUses {
  private readonly allowances = new Map<string, TaskUse>();

  constructor(
    private readonly now: () => number,
    saved: readonly TaskUse[] = [],
  ) {
    for (const kept of saved) this.allowances.set(kept.id, structuredClone(kept));
  }

  grant(facts: Omit<TaskUse, "id" | "since">): string {
    const kept = this.kept(facts.task, facts.computer?.id);
    if (kept) {
      const added = facts.secrets.map((one) => ({ ...one }));
      kept.secrets = [
        ...kept.secrets.filter((one) => !added.some((other) => other.ref === one.ref)),
        ...added,
      ];
      return kept.id;
    }
    const id = randomUUID();
    this.allowances.set(id, { ...structuredClone(facts), id, since: this.now() });
    return id;
  }

  /**
   * Whether the task's allowance on this computer (`computer` absent) or on
   * that computer names every one of these secrets, at whatever record.
   */
  holds(task: string, refs: readonly string[], computer?: string): boolean {
    const kept = this.kept(task, computer);
    return (
      !!kept && refs.length > 0 && refs.every((ref) => kept.secrets.some((one) => one.ref === ref))
    );
  }

  /**
   * The allowance that covers a run: the same task, on the same computer
   * (`computer` absent for this one, so an allowance from a computer that
   * runs work never covers a run here, nor the reverse), naming every secret
   * the run names at the same record. The run may name fewer secrets than the
   * allowance does. A secret's version and revision change when it is
   * replaced, so a replaced secret matches none.
   */
  find(
    task: string,
    computer: string | undefined,
    secrets: readonly TaskUseSecret[],
  ): TaskUse | undefined {
    const kept = this.kept(task, computer);
    return kept && covers(kept, secrets) ? structuredClone(kept) : undefined;
  }

  /** Whether that allowance is still held and still covers these exact secrets. */
  stillCovers(id: string, secrets: readonly TaskUseSecret[]): boolean {
    const kept = this.allowances.get(id);
    return !!kept && covers(kept, secrets);
  }

  has(id: string): boolean {
    return this.allowances.has(id);
  }

  list(): TaskUse[] {
    return [...this.allowances.values()].map((kept) => structuredClone(kept));
  }

  /**
   * Ends one allowance, every allowance of one task, one secret in every
   * allowance naming it (an allowance left naming none ends), or all; true
   * when it ended at least one allowance or secret.
   */
  end(which?: { id: string } | { task: string } | { ref: string }): boolean {
    let ended = false;
    if (!which) {
      ended = this.allowances.size > 0;
      this.allowances.clear();
    } else if ("id" in which) ended = this.allowances.delete(which.id);
    else
      for (const kept of [...this.allowances.values()]) {
        if ("task" in which) {
          if (kept.task === which.task) ended = this.allowances.delete(kept.id) || ended;
          continue;
        }
        const left = kept.secrets.filter((secret) => secret.ref !== which.ref);
        if (left.length === kept.secrets.length) continue;
        ended = true;
        if (left.length === 0) this.allowances.delete(kept.id);
        else kept.secrets = left;
      }
    return ended;
  }

  private kept(task: string, computer: string | undefined): TaskUse | undefined {
    return [...this.allowances.values()].find(
      (kept) => kept.task === task && kept.computer?.id === computer,
    );
  }
}

function covers(kept: TaskUse, secrets: readonly TaskUseSecret[]): boolean {
  return (
    secrets.length > 0 &&
    secrets.every((one) =>
      kept.secrets.some(
        (other) =>
          other.ref === one.ref && other.version === one.version && other.revision === one.revision,
      ),
    )
  );
}
