import { describe, expect, it } from "vitest";
import { WATCH_SLOW_MS, WatchGate } from "./watchGate";

/**
 * Outside request #422 (INF-16089): with under a fifth of its hourly calls
 * left, a sign-in's watches look every 15 minutes. Bitbucket Cloud names no
 * count left; it says NearLimit under 20% (`HostReading.low`).
 */
describe("a sign-in its host says is near its limit", () => {
  it("looks once in 15 minutes per watch", () => {
    const gate = new WatchGate();
    const start = Date.parse("2026-12-20T10:00:00Z");
    gate.started("bitbucket", "rule-1", start);
    gate.ended("bitbucket");
    gate.answered("bitbucket", { low: true }, start);
    expect(gate.held("bitbucket", "rule-1", start + WATCH_SLOW_MS - 1)).toBe("slowed");
    expect(gate.held("bitbucket", "rule-1", start + WATCH_SLOW_MS)).toBeUndefined();
    // A sign-in that said nothing of its limit is not slowed.
    gate.started("github", "rule-2", start);
    gate.ended("github");
    gate.answered("github", {}, start);
    expect(gate.held("github", "rule-2", start + 60_000)).toBeUndefined();
  });
});
