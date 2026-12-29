import { describe, expect, it } from "vitest";
import { withdrawPausePermission } from "./macPauseMark";

// INF-17278's approved plan, piece 1: "Read the mark back … and write the
// result to run.log. A failed call changes nothing else." 0x400 is the mark
// the running server and the project's Electron carried there.
describe("withdrawing macOS's permission to pause the server", () => {
  it("says macOS may still pause the server when the mark stays, whatever the call answered", async () => {
    const line = await withdrawPausePermission(async () => ({
      mark: () => 0x400,
      withdraw: () => 0,
    }));
    expect(line).toBe(
      "[pause] macOS may still pause this server when memory runs out (mark 0x400 before, 0x400 after, the call answered 0)",
    );
  });

  it("answers a line, never an error, when the system library does not bind", async () => {
    const line = await withdrawPausePermission(() =>
      Promise.reject(new Error("Failed to load shared library")),
    );
    expect(line).toBe(
      "[pause] could not ask macOS not to pause this server: Failed to load shared library",
    );
  });
});
