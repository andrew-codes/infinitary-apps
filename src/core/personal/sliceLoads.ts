/**
 * Each panel slice's load in progress. A server's background work starts as
 * its module loads, before the load has recorded the panel, so the panel's
 * first asks wait here for that record rather than read no panel at all
 * (INF-18128).
 */
export class SliceLoads {
  private readonly loads = new Map<string, Promise<void>>();

  /** Holds `slice`'s asks while `load` runs; a newer load of the same slice replaces it. */
  async run(slice: string, load: Promise<void>): Promise<void> {
    this.loads.set(slice, load);
    try {
      await load;
    } finally {
      if (this.loads.get(slice) === load) this.loads.delete(slice);
    }
  }

  /** Resolves once `slice`'s load in progress, if any, has ended, whether or not it loaded. */
  settled(slice: string): Promise<void> {
    return (this.loads.get(slice) ?? Promise.resolve()).catch(() => undefined);
  }
}
