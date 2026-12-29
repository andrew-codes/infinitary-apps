import type { SelfSourceFacts } from "../selfSource/resolve";

/**
 * The app's own source facts for the first mate's context
 * (`self_source_facts`, docs/architecture.md "Self-source"). A read walks
 * every indexed file of the install, a few hundred milliseconds, so a
 * captain's message does not wait on it while the source's stamp
 * (`selfSourceStamp`) is the one the newest read was taken under: its turn
 * carries that read's facts, and a new read starts when the turn ends, for
 * the next one, so the walk never competes with the turn's own request.
 * With no read yet, a changed stamp or no stamp to compare, a turn waits for
 * a read.
 *
 * One walk runs at a time per stamp: a read asked while a walk taken under
 * the same stamp is under way joins it. Walks share the disk threads, so
 * starting one per drain or message made each finish later (INF-16825: a
 * drain every 2 s piled about two dozen walks before the first turn).
 */
export class SourceFactsRead {
  private latest: { facts: SelfSourceFacts; stamp: string | undefined } | undefined;
  private started = 0;
  private kept = 0;
  private inFlight: { walk: Promise<SelfSourceFacts>; stamp: string } | undefined;
  /** A captain's turn carried the newest facts as they were: read again when it ends. */
  private due = false;

  constructor(
    private readonly read: (() => Promise<SelfSourceFacts>) | undefined,
    private readonly stamp?: () => string,
  ) {}

  /** Facts of a walk under the current stamp, waited for: an operational drain, which nobody is watching. */
  fresh(): Promise<SelfSourceFacts | undefined> {
    return this.read ? this.start(this.read) : Promise.resolve(undefined);
  }

  /** Facts for a captain's turn: the newest read's at once while its stamp holds, else a read's. */
  forCaptain(): Promise<SelfSourceFacts | undefined> {
    if (!this.read) return Promise.resolve(undefined);
    const latest = this.latest;
    if (!latest || latest.stamp === undefined || latest.stamp !== this.stamp?.())
      return this.start(this.read);
    this.due = true;
    return Promise.resolve(latest.facts);
  }

  /** A turn ended: the read a captain's turn put off starts now. */
  turnEnded(): void {
    if (!this.due || !this.read) return;
    this.due = false;
    void this.start(this.read);
  }

  private start(read: () => Promise<SelfSourceFacts>): Promise<SelfSourceFacts> {
    // Taken before the walk, so a change during it shows at the next turn.
    const stamp = this.stamp?.();
    // Joining ends no later than a new walk would, so a drain still never
    // waits behind a read asked after it (INF-2373's order). Without a stamp
    // nothing says the walk under way still holds, so each read walks.
    const running = this.inFlight;
    if (running && stamp !== undefined && running.stamp === stamp) return running.walk;
    // A walk under an older stamp may finish after a newer one: the read
    // started last keeps its facts, whichever finishes first.
    const started = ++this.started;
    const walk = read().then(
      (facts) => {
        if (started >= this.kept) {
          this.kept = started;
          this.latest = { facts, stamp };
        }
        if (this.inFlight?.walk === walk) this.inFlight = undefined;
        return facts;
      },
      (error: unknown) => {
        if (this.inFlight?.walk === walk) this.inFlight = undefined;
        throw error;
      },
    );
    if (stamp !== undefined) this.inFlight = { walk, stamp };
    return walk;
  }
}
