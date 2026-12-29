import { describe, expect, it } from "vitest";
import { execFailure } from "./execFailure";

/** An error with the fields Node's `execFile` sets for each way a program fails. */
const failed = (fields: Record<string, unknown>) =>
  Object.assign(new Error("Command failed"), fields);

describe("why a reading's program gave no answer", () => {
  it("names a program stopped at its time limit by that limit", () => {
    expect(
      execFailure(
        failed({
          name: "AbortError",
          code: "ABORT_ERR",
          cause: new DOMException("", "TimeoutError"),
        }),
        20_000,
        20_013,
      ),
    ).toBe("timed out at its 20000 ms limit");
  });

  it("names a program that exited on its own by its exit code and how long it ran", () => {
    expect(execFailure(failed({ killed: false, signal: null, code: 1 }), 20_000, 9_812.4)).toBe(
      "exited 1 after 9812 ms",
    );
  });

  it("names a program a signal from elsewhere ended", () => {
    expect(execFailure(failed({ killed: false, signal: "SIGKILL", code: null }), 5_000, 40)).toBe(
      "ended by SIGKILL after 40 ms",
    );
  });

  it("names a program that could not start by the system's error", () => {
    expect(execFailure(failed({ code: "EPERM", errno: -1, syscall: "spawn" }), 5_000, 2)).toBe(
      "could not start (EPERM)",
    );
  });

  it("names a listing past its output limit, though Node ended it", () => {
    expect(execFailure(failed({ code: "ERR_CHILD_PROCESS_STDIO_MAXBUFFER" }), 20_000, 300)).toBe(
      "listed past its output limit after 300 ms",
    );
  });
});
