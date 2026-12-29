/**
 * A crewmate held on a computer that runs work is reached while it waits on a
 * command as one here is (INF-17878's approved plan, "on work computers too"):
 * the home asks that computer to move the command, and never asks one that does
 * not list the order (`background-commands.md`).
 */
import type { WorkOrderChannel } from "@shared/work";
import { describe, expect, it } from "vitest";
import { CLAUDE_CONTROL_PROFILE } from "../claude/claudeQueryCore";
import { PlacedSession, type PlacedSessionLink } from "./placedSession";

function session(there: { lists: boolean; reach?: boolean; answer?: () => Promise<unknown> }) {
  const orders: { channel: WorkOrderChannel; args: unknown }[] = [];
  const link: PlacedSessionLink = {
    task: "t-1",
    backend: "claude",
    recordDir: "/tmp/t-1",
    callbacks: undefined,
    order: async (channel, args) => {
      orders.push({ channel, args });
      return (await (there.answer ?? (async () => ({ moved: true })))()) as never;
    },
    inReach: () => there.reach ?? true,
    takesIdleLetGo: () => false,
    takesFirstSteer: () => false,
    takesBackgroundCommands: () => there.lists,
    copy: async () => {},
    interrupted: () => "",
    unheard: () => "",
    released: () => {},
  };
  const placed = new PlacedSession(link, CLAUDE_CONTROL_PROFILE, {
    sessionId: "0f3a2c1e-5b6d-4e7f-8a9b-0c1d2e3f4a5b",
    backend: "claude",
    controlProfile: CLAUDE_CONTROL_PROFILE,
    streaming: true,
  });
  return { placed, orders };
}

describe("a command waited on, on a computer that runs work", () => {
  it("is moved there, and the home hears whether it was", async () => {
    const there = session({ lists: true });
    expect(await there.placed.backgroundCommands()).toBe(true);
    expect(there.orders).toEqual([
      {
        channel: "inf:session:background",
        args: [{ orderId: expect.stringMatching(/^background:/), task: "t-1" }],
      },
    ]);
    const none = session({ lists: true, answer: async () => ({ moved: false }) });
    expect(await none.placed.backgroundCommands()).toBe(false);
  });

  it("is never asked of an older computer or one out of reach, and a refusal reads as not moved", async () => {
    for (const there of [session({ lists: false }), session({ lists: true, reach: false })]) {
      expect(await there.placed.backgroundCommands()).toBe(false);
      expect(there.orders).toEqual([]);
    }
    const refused = session({ lists: true, answer: () => Promise.reject(new Error("closed")) });
    expect(await refused.placed.backgroundCommands()).toBe(false);
  });
});
