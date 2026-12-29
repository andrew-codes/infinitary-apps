import type { AppDatabase } from "./db";

/**
 * A lane's count of refusals in a row, kept on its inbox rows but counted
 * for the lane as a whole (docs/inbox.md, "The first mate stuck on a refused
 * model"). `InboxStore` owns the rows and makes this one.
 */
export class LaneRefusals {
  constructor(
    private readonly db: AppDatabase,
    private readonly changed: () => void,
    private readonly hash: (words: string) => string,
  ) {}

  /**
   * How many the lane has met in these words, whichever rows each turn
   * carried: read while the refused turn's rows are still in flight, before
   * their release writes over what they hold.
   */
  inARow(recipient: string, words: string): number {
    const row = this.db
      .prepare(
        // i18n-exempt: SQL, never shown
        "SELECT MAX(refusals) AS refusals FROM inbox WHERE recipient = ? AND escalated_at IS NULL AND refusal = ?",
      )
      .get(recipient, this.hash(words)) as { refusals: number | null };
    return row.refusals ?? 0;
  }

  /**
   * Sets the count on the lane's failing rows, or clears it for a failure in
   * no refusal's words. A row that never failed takes no count, since
   * `InboxStore.endOutage` clears only failing rows.
   */
  set(recipient: string, counted?: { words: string; inARow: number }): void {
    this.changed();
    this.db
      .prepare(
        // i18n-exempt: SQL, never shown
        `UPDATE inbox SET refusal = ?, refusals = ?
         WHERE recipient = ? AND delivered_at IS NULL AND escalated_at IS NULL AND failures > 0`,
      )
      .run(counted ? this.hash(counted.words) : null, counted?.inARow ?? 0, recipient);
  }

  /**
   * A lane its provider is refusing is due now, its count kept, since asking
   * sooner answers none of them. False when the lane holds no such count.
   */
  retry(recipient: string): boolean {
    this.changed();
    // i18n-exempt: SQL, never shown
    const due = `UPDATE inbox SET next_attempt_at = NULL
      WHERE recipient = ? AND refusals > 0 AND delivered_at IS NULL AND stuck_at IS NULL`;
    return this.db.prepare(due).run(recipient).changes > 0;
  }
}
