import {
  FIRSTMATE_SUMMARY_REOPEN_TOKENS,
  firstmateCompaction,
  summaryCompaction,
} from "../session/compaction";
import type { SessionCompaction } from "../session/session";
import type { FirstmateReload, SettingsStore } from "../storage/settingsStore";
import { FIRSTMATE_MAX_OUTPUT_TOKENS } from "./seat";

/**
 * Where the first mate's conversation summarizes (INF-17701's plan;
 * docs/firstmate-runaway-hardening.md, "Conversation length"). Under
 * Automatic the point follows the reload: what the conversation held at the
 * first request that carried the whole context after a summary or a fresh
 * start. The seat tells it what happens to the conversation; the session
 * reads the rule from it.
 *
 * Only a summary or a fresh start is measured. A whole context is also sent
 * after a restart or a rewrite of the conversation's files, on top of all the
 * conversation already holds, and that size is no reload.
 *
 * A lower reload than the last one takes effect only while the conversation
 * is still under the point it gives, so a smaller crew never makes an open
 * conversation summarize sooner; past it, the earlier point holds until the
 * next summary.
 */
export class SeatSummaryPoint {
  /** The whole context was read since the summary: the next request holds it. */
  private wholeRead = false;
  /** What the conversation's last request held; unknown after a start or a summary. */
  private held: number | undefined;
  /** The rule the open session last read, and Automatic's floor it was read with. */
  private given: { floor: SessionCompaction; rule: SessionCompaction } | undefined;

  constructor(
    private readonly settings: Pick<
      SettingsStore,
      "getSummaryPoint" | "getFirstmateReload" | "setFirstmateReload"
    >,
  ) {}

  /**
   * A session opened on `conversation`; `resumed` when it carries on one that
   * already held turns. The crew is the same in another conversation, so its
   * last reload stands until this one is measured: a large crew's first turn
   * never runs at the floor. Only with none measured yet does the floor stand.
   */
  opened(conversation: string, resumed: boolean): void {
    const saved = this.settings.getFirstmateReload();
    if (saved?.conversation === conversation) return;
    this.start(conversation, saved, !resumed);
  }

  /** The conversation was folded into a summary: its next whole context is a new reload. */
  folded(): void {
    const saved = this.settings.getFirstmateReload();
    if (saved) this.start(saved.conversation, saved, true);
  }

  /**
   * The conversation goes on under another id, in its cut copy. That is no
   * new start: what was measured, and what is still to be, stays.
   */
  carried(conversation: string): void {
    const saved = this.settings.getFirstmateReload();
    if (saved) this.settings.setFirstmateReload({ ...saved, conversation });
  }

  /** A new stretch starts from the newest reload known, a smaller one not yet taken included. */
  private start(conversation: string, last: FirstmateReload | null, measuring: boolean): void {
    this.wholeRead = false;
    this.held = undefined;
    const tokens = last?.lower ?? last?.tokens;
    this.settings.setFirstmateReload({
      conversation,
      ...(tokens === undefined ? {} : { tokens }),
      ...(measuring ? { measuring } : {}),
    });
  }

  /** The conversation read an input that carried the whole context. */
  wholeContextRead(): void {
    if (this.settings.getFirstmateReload()?.measuring) this.wholeRead = true;
  }

  requestHeld(tokens: number): void {
    this.held = tokens;
    if (!this.wholeRead) return;
    this.wholeRead = false;
    const saved = this.settings.getFirstmateReload();
    if (!saved) return;
    const { conversation, tokens: before } = saved;
    this.settings.setFirstmateReload(
      before === undefined || tokens >= before
        ? { conversation, tokens }
        : { conversation, tokens: before, lower: tokens },
    );
  }

  /** The rule as it stands, which the session that asks now runs under. */
  rule(floor: SessionCompaction): SessionCompaction {
    const rule = this.now(floor);
    this.given = { floor, rule };
    return rule;
  }

  /**
   * The point is now far enough from the one the open session runs under to
   * be worth opening it again. A Claude client takes a new window only at its
   * start; Pi reads the rule at each prompt, so its session is never behind.
   */
  moved(): boolean {
    if (!this.given) return false;
    const point = (rule: SessionCompaction) => rule.maxContextTokens ?? Number.POSITIVE_INFINITY;
    const from = point(this.given.rule);
    const to = point(this.now(this.given.floor));
    return from !== to && Math.abs(from - to) >= FIRSTMATE_SUMMARY_REOPEN_TOKENS;
  }

  private now(floor: SessionCompaction): SessionCompaction {
    this.settle(floor);
    const reload = this.settings.getFirstmateReload()?.tokens;
    return summaryCompaction(this.settings.getSummaryPoint(), firstmateCompaction(reload, floor));
  }

  private settle(floor: SessionCompaction): void {
    const saved = this.settings.getFirstmateReload();
    if (saved?.lower === undefined || this.held === undefined) return;
    const point = firstmateCompaction(saved.lower, floor).maxContextTokens;
    // The last answer's own words are in the conversation too, past what its request held.
    if (point === undefined || this.held + FIRSTMATE_MAX_OUTPUT_TOKENS >= point) return;
    this.settings.setFirstmateReload({ conversation: saved.conversation, tokens: saved.lower });
  }
}
