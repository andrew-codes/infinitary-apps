/**
 * One wake per computer for a lost connection to the provider (docs/inbox.md,
 * "A computer that cannot reach the provider"). A computer that loses its
 * network fails every crewmate's turn there the same way, and each failure,
 * each still-down and each recovery used to wake the first mate on its own:
 * one outage sent it about 250 wakes. The host reads the class from the
 * failure's words (`isConnectionFailure`) and the computer from the task's
 * placement, both facts it holds.
 *
 * The first such failure on a computer is told, naming the other open
 * crewmates there; a later one there is told to nobody, and only the teller's
 * lane says it is still down. The first turn there that goes through ends the
 * outage and is told once, naming every crewmate that failed during it; the
 * recoveries of those crewmates' own lanes that follow are spoken for by that
 * wake and stay quiet.
 *
 * Kept in memory, as `AccountRefusals` is: after a restart the next such
 * failure is told once more, and a recovery the lost record spoke for is told
 * on its own.
 */
export class ComputerOutages {
  /** The outage standing on each computer: who it was told for, and who failed during it. */
  private readonly outages = new Map<string, { teller: string; failed: Set<string> }>();
  /** Tasks whose recovery a back wake already named: their own lane's end wakes nobody. */
  private readonly spokenFor = new Set<string>();

  /**
   * A turn on the computer failed to reach the provider. Answers whether this
   * is the outage's first failure there, which alone is told.
   */
  failed(computer: string, taskId: string): { first: boolean } {
    this.spokenFor.delete(taskId);
    const outage = this.outages.get(computer);
    if (outage) {
      outage.failed.add(taskId);
      return { first: false };
    }
    this.outages.set(computer, { teller: taskId, failed: new Set([taskId]) });
    return { first: true };
  }

  /**
   * Whether the task's own lane wakes nobody while it waits: an outage on
   * some computer counts it, and another task's wake told it.
   */
  quiet(taskId: string): boolean {
    for (const outage of this.outages.values())
      if (outage.failed.has(taskId) && outage.teller !== taskId) return true;
    return false;
  }

  /**
   * A turn on the computer went through. Answers the outage it ends, if one
   * stood there - the other tasks that failed during it - and whether this
   * task's own recovery is spoken for, by that outage's back wake or an
   * earlier one.
   */
  answered(computer: string, taskId: string): { ended?: string[]; spokenFor: boolean } {
    const outage = this.outages.get(computer);
    if (!outage) return { spokenFor: this.spokenFor.delete(taskId) };
    this.outages.delete(computer);
    this.spokenFor.delete(taskId);
    const ended = [...outage.failed].filter((id) => id !== taskId);
    for (const id of ended) this.spokenFor.add(id);
    return { ended, spokenFor: true };
  }
}
