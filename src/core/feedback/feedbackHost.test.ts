import { describe, expect, it } from "vitest";
import type { TaskRecord } from "../storage/taskRecordTypes";
import { diagnosticsLines } from "./diagnostics";
import { type FeedbackHostDeps, homeFeedbackHost, systemVersion } from "./feedbackHost";
import { guardMatches } from "./guard";

/**
 * Intent: the approved /feedback plan's guard reads the computer's name as
 * the person writes it (the captain: "it should not send any personal
 * identifiable information"). A Mac's network name is held as name.local,
 * while a draft writes the bare name; both are refused.
 */
function deps(): FeedbackHostDeps {
  const none = () => [];
  return {
    repository: "infinitary-labs/infinitary-apps",
    app: { version: "0.8.6", channel: () => "alpha", install: () => "app", language: () => "en" },
    system: { name: "macOS", version: "26.1", chip: "arm64" },
    computerNames: () => ["Maria’s MacBook Pro", "Marias-MacBook-Pro.local"],
    devices: none,
    models: none,
    repos: none,
    forgeLogins: none,
    secretLabels: async () => [],
    integrations: none,
    macStart: () => null,
    task: () => undefined,
    policies: () => null,
    timeline: none,
    signedIn: () => true,
    login: () => null,
    getJson: async () => ({ status: 200, body: "{}" }),
    keep: () => "ask",
  };
}

describe("the identifiers the home holds for the guard", () => {
  it("holds a computer's network name bare as well", async () => {
    const held = await homeFeedbackHost(deps()).held();
    expect(guardMatches("It only happens on Marias-MacBook-Pro.", held)).toContainEqual({
      kind: "computer name",
      text: "Marias-MacBook-Pro",
    });
    expect(guardMatches("It only happens on Maria's MacBook Pro.", held)).toContainEqual({
      kind: "computer name",
      text: "Maria's MacBook Pro",
    });
  });
});

describe("the facts the home reads for a report", () => {
  it("carries a task's delivery, care and each check's state, never a check's name", () => {
    const record = {
      id: "task-1",
      key: "INF-812",
      kind: "work",
      status: "active",
      closedReason: null,
      createdAt: 0,
      startedAt: 0,
      shape: { kind: "work" },
      delivery: {
        ci: "red",
        checks: {
          headSha: "0".repeat(40),
          absenceDeclared: false,
          items: [
            { name: "Push · harbor-ledger build", state: "failure" },
            { name: "Push · harbor-ledger tests", state: "success" },
          ],
        },
      },
    } as unknown as TaskRecord;
    const facts = homeFeedbackHost({
      ...deps(),
      task: () => record,
      policies: () => ({ delivery: "queue-pr", care: "careful" }),
    }).diagnostics("INF-812");
    expect(facts).toMatchObject({
      system: { name: "macOS", release: "26.1" },
      task: { delivery: "queue-pr", care: "careful", ci: "red", checks: ["failure", "success"] },
    });
    expect(JSON.stringify(facts)).not.toContain("harbor-ledger");
  });

  // The captain's choice on INF-7426's review: a report says how this computer's background first
  // mate last started on a Mac, as typed facts with no job name, path or launchd answer.
  it("carries the latest Mac start of the background first mate as typed facts", () => {
    const lines = (read: FeedbackHostDeps["macStart"]) => {
      const facts = homeFeedbackHost({ ...deps(), macStart: read }).diagnostics();
      if ("unknownTask" in facts) throw new Error("a report about no task names none");
      return diagnosticsLines(facts);
    };
    expect(lines(() => ({ outcome: "never-ran", runs: 0, directStart: true }))).toContain(
      "- Background first mate's latest start (this computer): never ran · runs 0 · direct start asked",
    );
    expect(lines(() => null).join("\n")).not.toContain("latest start");
  });

  it("names a kernel's version as the kernel's where the system's own is unknown", () => {
    expect(systemVersion("linux")).toMatch(/^kernel \d/);
  });
});

/**
 * Intent: outside report #517. A Custom API connection's providerId is its own
 * app-generated identity, so a report names it by its kind (docs/feedback.md,
 * "model connections by provider kind"), and the guard holds its chosen name
 * and identity as connection names. The row is a saved vault account's shape
 * from the reproduction lab.
 */
describe("a Custom API connection in a report (#517)", () => {
  const custom = {
    providerId: "fm-custom-0315b0e8f9e9cb34",
    label: "Acme team gateway",
  };
  const host = () =>
    homeFeedbackHost({
      ...deps(),
      models: () => [{ providerId: "anthropic-claude", label: "Claude" }, custom],
    });

  it("names the connection by its kind, never its identity", () => {
    const facts = host().diagnostics();
    if ("unknownTask" in facts) throw new Error("a report about no task names none");
    const lines = diagnosticsLines(facts);
    expect(lines).toContain("- Model connections: anthropic-claude, custom API");
    expect(lines.join("\n")).not.toContain("fm-custom-0315b0e8f9e9cb34");
  });

  it("refuses words naming the connection's chosen name or identity", async () => {
    const held = await host().held();
    expect(guardMatches("It stops after I connected Acme team gateway.", held)).toContainEqual({
      kind: "connection name",
      text: "Acme team gateway",
    });
    expect(
      guardMatches("It stops after I connected fm-custom-0315b0e8f9e9cb34.", held),
    ).toContainEqual({
      kind: "connection name",
      text: "fm-custom-0315b0e8f9e9cb34",
    });
    expect(guardMatches("It stops after I connected Claude.", held)).toEqual([]);
  });
});
