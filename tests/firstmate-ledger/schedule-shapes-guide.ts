import type { LedgerEntry } from "../helpers/firstmateLedger";

export default [
  // The trim that moved how each way of timing is written out of schedule_prompt's description
  // into the schedules guide, which the first mate reads before calling it.
  {
    rule: "each way of timing a schedule names its format and its smallest interval",
    home: { guide: "schedules" },
    says: "every_minutes is at least 15; daily_at is HH:MM, or several comma-separated for one rule that runs at each, with optional days and IANA time_zone (default local); at_time is ISO 8601; on_event is integration/event, with event_filter from integrations;",
  },
  {
    rule: "a schedule's prompt carries its whole context, and one with open details is a draft",
    home: { guide: "schedules" },
    says: "Put all context in prompt. Draft if details open.",
  },
  {
    rule: "a schedule names exactly one way of timing",
    home: { tool: "schedule_prompt" },
    says: "exactly one of every_minutes, daily_at, at_time or on_event.",
  },
] satisfies LedgerEntry[];
