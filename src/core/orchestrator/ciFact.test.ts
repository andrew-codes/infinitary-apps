import { BATCH_CHECK } from "@shared/batches";
import { type CheckItem, currentCheckSummary } from "@shared/checkSnapshot";
import { setCurrentLanguage } from "@shared/i18n/current";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import { loadLanguage } from "@shared/i18n/load";
import { CATALOG_LANGUAGES } from "@shared/i18n/messages.generated";
import { afterEach, describe, expect, it } from "vitest";
import type { TaskDelivery } from "../storage/taskRecords";
import { ciFactOf, ciFactWords } from "./ciFact";

describe("the recorded CI reading the Firstmate reads", () => {
  it("reports actual failures without a separate readiness verdict (INF-1555 F12)", () => {
    const fact = ciFactOf(
      {
        mode: "direct-pr",
        ci: "red",
        ciAt: 0,
        headSha: "pr604-version",
        checks: {
          headSha: "pr604-version",
          absenceDeclared: false,
          items: [{ name: "unit-tests", state: "failure" }],
        },
      },
      0,
    )!;
    expect(fact).toMatchObject({ overall: "red", checksWords: "failed" });
    expect(ciFactWords(fact)).toContain("recorded checks: failed");
    expect(fact).not.toHaveProperty("crewVerdict");
    expect(ciFactWords(fact)).not.toContain("Crew verdict:");
  });

  const now = Date.UTC(2026, 9, 9, 12, 0, 0);

  it("carries the overall, when, how old and the head the reading saw", () => {
    const fact = ciFactOf(
      { mode: "direct-pr", ci: "green", ciAt: now - 3 * 60_000, headSha: "abcdef1234567" },
      now,
    );
    expect(fact).toEqual({
      overall: "green",
      readAt: "2026-10-09T11:57:00.000Z",
      ageMinutes: 3,
      head: "abcdef1234567",
    });
    expect(fact && ciFactWords(fact)).toBe(
      " The app's recorded checks: green (read 3 min ago, head abcdef1); a merge rechecks them fresh.",
    );
  });

  it("says nothing before any reading is recorded, and never a negative age", () => {
    expect(ciFactOf(undefined, now)).toBeUndefined();
    expect(ciFactOf({ mode: "direct-pr" }, now)).toBeUndefined();
    expect(ciFactOf({ mode: "direct-pr", ci: "pending" }, now)).toBeUndefined();
    expect(ciFactOf({ mode: "direct-pr", ci: "red", ciAt: now + 60_000 }, now)).toMatchObject({
      overall: "red",
      ageMinutes: 0,
    });
  });
});

// Intent: text served to a model stays English whatever the captain's language
// (docs/i18n.md, "What stays English"), and crew_status and a report wake serve this fact
// (INF-16706); a person's views keep reading the same checks in their language.
describe("the recorded checks words while the app speaks another language", () => {
  afterEach(() => setCurrentLanguage(SOURCE_LANGUAGE));

  const now = Date.UTC(2026, 11, 22, 18, 0, 0);
  const reading = (items: CheckItem[]): TaskDelivery => ({
    mode: "queue-pr",
    ci: "pending",
    ciAt: now - 60_000,
    headSha: "5f0c2e9a41d7",
    checks: { headSha: "5f0c2e9a41d7", absenceDeclared: false, items },
  });
  const waitingForBatch = reading([
    { name: "unit-tests", state: "success" },
    { name: BATCH_CHECK, state: "pending" },
  ]);
  const requiredUnreported = reading([
    { name: "unit-tests", state: "success" },
    { name: "CodeQL", state: "neutral", manual: true, expected: true },
  ]);

  it.each(CATALOG_LANGUAGES)("serves them in English in %s", async (tag) => {
    await loadLanguage(tag);
    setCurrentLanguage(tag);
    const batch = ciFactOf(waitingForBatch, now);
    expect(batch?.checksWords).toBe("waiting for its batch · 1 passed");
    expect(batch && ciFactWords(batch)).toBe(
      " The app's recorded checks: waiting for its batch · 1 passed (read 1 min ago, head 5f0c2e9); a merge rechecks them fresh.",
    );
    expect(ciFactOf(requiredUnreported, now)?.checksWords).toBe(
      "1 passed · 1 required, not reported",
    );
  });

  it("leaves the app speaking the person's language once it serves them", async () => {
    await loadLanguage("de");
    setCurrentLanguage("de");
    ciFactOf(waitingForBatch, now);
    expect(currentCheckSummary(waitingForBatch)?.words).toBe("wartet auf sein Bündel · 1 passed");
    expect(currentCheckSummary(requiredUnreported)?.words).toBe(
      "1 passed · 1 erforderlich, nicht gemeldet",
    );
  });
});
