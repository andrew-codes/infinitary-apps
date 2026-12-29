import { PROGRESS_TOOL_NAMES } from "@shared/events";
import { z } from "zod";
import type { SessionEvent } from "../session/session";
import type { InboxRow } from "../storage/inboxStore";

/**
 * What the first mate was doing when the person interrupted it
 * (docs/firstmate-runaway-hardening.md, "The person's stop"): the next turn
 * opens with it, and the message the stopped turn was on keeps it until the
 * person presses Try again.
 */
export const interruptedRunSchema = z.object({
  /** An app command, another tool of the client, the model's reply, or the conversation still opening. */
  on: z.enum(["command", "tool", "model", "opening"]),
  /** The command or tool. */
  name: z.string().optional(),
  /** How long that had run. */
  seconds: z.number(),
  /** How long the whole turn had run. */
  turnSeconds: z.number(),
});
export type InterruptedRun = z.infer<typeof interruptedRunSchema>;

/** The messages an interrupt set aside, waiting on these lane rows for their Try again. */
export function setAsideAsks(rows: readonly Pick<InboxRow, "facts">[]): string[] {
  return rows.flatMap(({ facts }) =>
    facts?.kind === "captain-turn" && facts.interrupted && facts.askId ? [facts.askId] : [],
  );
}

/** What an interrupt did: `over` when the turn it named had already ended, which changes nothing. */
export type InterruptResult = "interrupted" | "over";

/** What a person's stop can end now, named so a late press cannot end a later turn. */
export type Interruptible = { id: string; startedAt: number };

// i18n-exempt: served to the first mate in English
export const INTERRUPTED_CALL_REFUSAL =
  "Nothing was run: the captain interrupted the turn this call belongs to.";

function secondsSince(since: number, now: number): number {
  return Math.max(0, Math.round((now - since) / 1000));
}

/** An opening the person stopped. */
export function openingRun(startedAt: number, now: number): InterruptedRun {
  const seconds = secondsSince(startedAt, now);
  return { on: "opening", seconds, turnSeconds: seconds };
}

/** What the running turn has open, read from its session's events. */
export class TurnActivity {
  private startedAt = 0;
  private requestAt = 0;
  private readonly tools = new Map<string, { name: string; since: number }>();

  began(now: number): void {
    this.startedAt = now;
    this.requestAt = now;
    this.tools.clear();
  }

  get since(): number {
    return this.startedAt;
  }

  heard(event: SessionEvent, now: number): void {
    if (event.type === "request_started") this.requestAt = now;
    else if (event.type === "tool_start") {
      // A shortening of the conversation reports itself as a tool, and is the model's own request.
      if (!(PROGRESS_TOOL_NAMES as readonly string[]).includes(event.toolName))
        this.tools.set(event.callId, { name: event.toolName, since: now });
    } else if (event.type === "tool_end") {
      this.tools.delete(event.callId);
      // A backend that sends no request_started asks the model again from here.
      this.requestAt = now;
    }
  }

  /** `command` is the app command the turn waits on, which the client only knows as a tool of its own. */
  run(now: number, command: { name: string; since: number } | undefined): InterruptedRun {
    const turnSeconds = secondsSince(this.startedAt, now);
    const [tool] = this.tools.values();
    const open = command ?? tool;
    if (!open) return { on: "model", seconds: secondsSince(this.requestAt, now), turnSeconds };
    return {
      on: command ? "command" : "tool",
      name: open.name,
      seconds: secondsSince(open.since, now),
      turnSeconds,
    };
  }
}
