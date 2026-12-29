import { describe, expect, it, vi } from "vitest";
import { seedAccountRegistry, seedAccountStore } from "../../../tests/e2e/accountFixtures";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor } from "../paths";
import { AccountVault } from "./accountVault";

/**
 * What OpenCode's answers say of an account's credits, kept on the account
 * (the approved plan for OpenCode Go's credits): the feed says once that
 * the balance pays, a restart included, and what was learned reads as
 * unknown again once it no longer holds.
 */

const GO = "acct_go";
const NOW = Date.parse("2026-12-24T18:00:00Z");
const RESET = NOW + 20 * 24 * 3_600_000;

function world() {
  const dir = scratchDir("infinitary-learned-credits-");
  seedAccountStore(dir, "opencode-go", GO);
  seedAccountRegistry(dir, [
    {
      id: GO,
      providerId: "opencode-go",
      kind: "api_key",
      label: "Go",
      enabled: true,
      createdAt: NOW,
    },
  ]);
  const facts = { now: NOW };
  const open = () => {
    const vault = AccountVault.create(appPathsFor(dir), { now: () => facts.now });
    // A cut-off also has the key's health read again, on a model runtime no case here uses.
    vi.spyOn(vault, "health").mockRejectedValue(new Error("Not read here."));
    return vault;
  };
  return { facts, open };
}

describe("an OpenCode Go account's learned credits", () => {
  it("are in use from the first paid answer past the allowance, over a restart, until allowance is left", () => {
    const { open } = world();
    const vault = open();
    expect(vault.noteServedOnCredits(GO)).toBe(false);
    vault.setKeepGoingOnCredits(GO, true);
    expect(vault.learnedCredits(GO)).toBeUndefined();
    expect(vault.noteServedOnCredits(GO)).toBe(true);
    const restarted = open();
    expect(restarted.noteServedOnCredits(GO)).toBe(false);
    expect(restarted.learnedCredits(GO)).toEqual({ state: "available", inUse: true });
    restarted.noteReading(GO, 40);
    expect(restarted.learnedCredits(GO)).toBeUndefined();
  });

  it("are what the held refusal said, over a restart, and unknown again once the allowance resets", () => {
    const { facts, open } = world();
    const vault = open();
    vault.setKeepGoingOnCredits(GO, true);
    vault.noteCutOff(GO, { class: "no_headroom", resetsAt: RESET, creditsState: "off" });
    vault.noteCutOff(GO, { class: "no_headroom", resetsAt: RESET, creditsState: "spent" });
    const restarted = open();
    expect(restarted.learnedCredits(GO)).toEqual({ state: "spent" });
    expect(restarted.servesOnCredits(GO)).toBe(false);
    facts.now = RESET + 1;
    expect(restarted.learnedCredits(GO)).toBeUndefined();
    expect(restarted.servesOnCredits(GO)).toBe(true);
  });
});
