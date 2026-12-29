/**
 * Each secret's own count of writes and removals, so a use bound to it sees one
 * at once, even one that reuses a version (docs/secrets.md, "The vault").
 */
export class SecretWrites {
  private readonly counts = new Map<string, number>();
  /**
   * Secrets whose write or removal began and has not settled. Their count rose
   * before the file lands, so a use reading it meanwhile could still find the
   * old record and keep matching its count; while a secret is here, no reading
   * of it matches another.
   */
  private readonly writing = new Set<string>();
  private readsWhileWriting = 0;

  /** A reading of these secrets' counts, compared whole by the uses bound to them. */
  of(refs: readonly string[]): string {
    if (refs.some((ref) => this.writing.has(ref))) return `writing:${++this.readsWhileWriting}`;
    return refs.map((ref) => this.counts.get(ref) ?? 0).join();
  }

  /** Runs one secret's write or removal, which ends every use of it read before it settles. */
  async write<T>(ref: string, work: () => Promise<T>): Promise<T> {
    this.writing.add(ref);
    this.counts.set(ref, (this.counts.get(ref) ?? 0) + 1);
    try {
      return await work();
    } finally {
      this.writing.delete(ref);
    }
  }
}
