import { describe, expect, it } from "vitest";
import { automationCostWords, reviewFacts } from "./automationWords";

const NOT_CHANGED = "Each run is a first mate turn, even when nothing changed.";

/**
 * INF-11295 part 2: Setup's When caption and the Turn on review say what a
 * rule costs in first mate turns, from its schedule alone. Fixtures are the
 * schedules Settings saves, and a watch's cadences as the integrations
 * declare them: GitHub's every minute and Bitbucket's every 5.
 */
describe("what a rule costs in first mate turns", () => {
  it("counts a clock rule's runs a day, a week or once", () => {
    expect(automationCostWords({ kind: "every", minutes: 15 }, undefined)).toBe(
      `Runs about 96 times a day. ${NOT_CHANGED}`,
    );
    expect(automationCostWords({ kind: "every", minutes: 50 }, undefined)).toBe(
      `Runs about 29 times a day. ${NOT_CHANGED}`,
    );
    expect(automationCostWords({ kind: "every", minutes: 1440 }, undefined)).toBe(
      `Runs about once a day. ${NOT_CHANGED}`,
    );
    expect(automationCostWords({ kind: "every", minutes: 2880 }, undefined)).toBe(
      `Runs about 4 times a week. ${NOT_CHANGED}`,
    );
    expect(
      automationCostWords(
        { kind: "daily", hour: 9, minute: 0, alsoAt: [{ hour: 14, minute: 0 }] },
        undefined,
      ),
    ).toBe(`Runs about 2 times a day. ${NOT_CHANGED}`);
    expect(
      automationCostWords(
        { kind: "weekly", days: [1, 3, 5], hour: 9, minute: 0, timeZone: "America/Los_Angeles" },
        undefined,
      ),
    ).toBe(`Runs about 3 times a week. ${NOT_CHANGED}`);
    expect(automationCostWords({ kind: "once", at: 0 }, undefined)).toBe(
      "Runs once, as one first mate turn.",
    );
  });

  it("says a watch's looks cost nothing and caps its turns by its burst", () => {
    const watch = (burst?: string) => ({
      kind: "event" as const,
      integration: "github",
      event: "answer_changed",
      filter: { path: "/repos/o/r/pulls", ...(burst ? { burst } : {}) },
    });
    expect(automationCostWords(watch(), { every: 1 })).toBe(
      "Looks every minute at no cost to your plan. Each change is one first mate turn, at most 4 an hour.",
    );
    expect(automationCostWords(watch("every"), { every: 1 })).toBe(
      "Looks every minute at no cost to your plan. Each change is one first mate turn, at most 60 an hour.",
    );
    expect(automationCostWords(watch("every"), { every: 5 })).toBe(
      "Looks every 5 minutes at no cost to your plan. Each change is one first mate turn, at most 12 an hour.",
    );
    // Not listened to, no cadence to say.
    expect(automationCostWords(watch(), undefined)).toBeNull();
  });

  it("leaves another event rule's words as they were", () => {
    expect(
      automationCostWords(
        { kind: "event", integration: "google", event: "message_received" },
        { every: 5 },
      ),
    ).toBeNull();
  });

  it("puts a clock rule's cost in the review under its next runs", () => {
    const facts = reviewFacts(
      { spec: { kind: "every", minutes: 15 }, dates: [0], prompt: "Check the build." },
      [],
      null,
    );
    const at = facts.findIndex((fact) => fact.term === "Cost");
    expect(facts[at - 1]?.term).toBe("Next runs");
    expect(facts[at]?.value).toBe(`Runs about 96 times a day. ${NOT_CHANGED}`);
  });
});
