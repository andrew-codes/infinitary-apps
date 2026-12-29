import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type LimitedRequest,
  noteProgress,
  noteStep,
  progressCounter,
  REQUEST_QUIET_MS,
  RequestLimit,
  requestAbort,
  requestSignal,
  throwIfGivenUp,
  underSignal,
  untilLimit,
} from "./requestLimit";

// INF-7527 part B: a check_change and a show_merge_card each waited over
// eleven hours on the home's read of main's checks, which never finished.
// The home answers every crewmate request within five minutes without
// progress, and a handler that names its steps keeps its request alive.

const START = Date.parse("2026-11-28T23:09:27Z");

function limit() {
  const limited: LimitedRequest[] = [];
  const requests = new RequestLimit({ now: () => Date.now(), onLimit: (l) => limited.push(l) });
  return { requests, limited };
}

/** A request's outcome as the crewmate would hear it: its answer or the error's words. */
function heard(request: Promise<unknown>): { value?: unknown; error?: string } {
  const out: { value?: unknown; error?: string } = {};
  request.then(
    (value) => {
      out.value = value;
    },
    (caught: unknown) => {
      out.error = caught instanceof Error ? caught.message : String(caught);
    },
  );
  return out;
}

const never = () => new Promise<string>(() => {});

describe("RequestLimit", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(START);
  });
  afterEach(() => vi.useRealTimers());

  it("answers a change that never finishes with the unknown-outcome warning at five minutes, naming its step", async () => {
    const { requests, limited } = limit();
    const out = heard(
      requests.run("t1", "check_change", "inf:work:check-change", () => {
        noteStep("reading the default branch's run of each failed check");
        return never();
      }),
    );
    await vi.advanceTimersByTimeAsync(REQUEST_QUIET_MS - 1);
    expect(out).toEqual({});
    expect(requests.steps("t1")).toEqual([
      {
        tool: "check_change",
        step: "reading the default branch's run of each failed check",
        since: START,
      },
    ]);
    await vi.advanceTimersByTimeAsync(1);
    expect(out.error).toBe(
      "The computer where your first mate lives had no progress for 5 minutes while checking this change (its last step: reading the default branch's run of each failed check), so its results may already be recorded. Check your task with infinitary-task-axi tasks before checking the change again.",
    );
    expect(limited).toEqual([
      {
        taskId: "t1",
        tool: "check_change",
        step: "reading the default branch's run of each failed check",
        since: START,
        waitedMs: REQUEST_QUIET_MS,
        again: false,
      },
    ]);
    expect(requests.steps("t1")).toEqual([]);
  });

  it("answers a read that never finishes 'ask again', saying nothing was changed", async () => {
    const { requests } = limit();
    const out = heard(requests.run("t1", "github_read", "inf:work:github-read", never));
    await vi.advanceTimersByTimeAsync(REQUEST_QUIET_MS);
    expect(out.error).toBe(
      "The computer where your first mate lives had no progress on this github_read call for 5 minutes (its last step: starting), so it stopped waiting. It is a read, so nothing was changed. Ask for it again if you still need it.",
    );
  });

  it("keeps a request that names a step every few minutes, and one whose transfer moves bytes", async () => {
    const { requests, limited } = limit();
    const minute = () => new Promise((resolve) => setTimeout(resolve, 60_000));
    const steps = heard(
      requests.run("t1", "show_merge_card", "inf:work:show-merge-card", async () => {
        noteStep("preparing the story");
        await new Promise((resolve) => setTimeout(resolve, 4 * 60_000));
        noteStep("reading the change's checks");
        await new Promise((resolve) => setTimeout(resolve, 4 * 60_000));
        return "shown";
      }),
    );
    // A slow artifact: one piece a minute for eight minutes, never a named step.
    const bytes = heard(
      requests.run("t1", "download_artifact", "inf:work:download-artifact", async () => {
        for (let piece = 0; piece < 8; piece++) {
          await minute();
          noteProgress();
        }
        return "kept";
      }),
    );
    await vi.advanceTimersByTimeAsync(8 * 60_000);
    expect(steps.value).toBe("shown");
    expect(bytes.value).toBe("kept");
    expect(limited).toEqual([]);
  });

  it("frees a marker held around the work at the limit, not when the stuck work ends", async () => {
    const { requests } = limit();
    let marked = false;
    void requests
      .run("t1", "show_merge_card", "inf:work:show-merge-card", async () => {
        marked = true;
        try {
          return await untilLimit(never);
        } finally {
          marked = false;
        }
      })
      .catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(marked).toBe(true);
    await vi.advanceTimersByTimeAsync(REQUEST_QUIET_MS);
    expect(marked).toBe(false);
  });

  it("says a tool reached the limit again only when nothing of it answered in between", async () => {
    const { requests, limited } = limit();
    const stuck = () =>
      requests.run("t1", "check_change", "inf:work:check-change", never).catch(() => undefined);
    void stuck();
    await vi.advanceTimersByTimeAsync(REQUEST_QUIET_MS);
    void stuck();
    await vi.advanceTimersByTimeAsync(REQUEST_QUIET_MS);
    await requests.run("t1", "check_change", "inf:work:check-change", () => "overall: pending");
    void stuck();
    await vi.advanceTimersByTimeAsync(REQUEST_QUIET_MS);
    expect(limited.map((l) => l.again)).toEqual([false, true, false]);
  });

  it("keeps a request whose upload's chunks are counted outside its async context", async () => {
    const { requests, limited } = limit();
    let count: () => void = () => undefined;
    const upload = heard(
      requests.run("t1", "github_write", "inf:work:github-write", async () => {
        count = progressCounter();
        await new Promise((resolve) => setTimeout(resolve, 8 * 60_000));
        return "uploaded";
      }),
    );
    // A body pump reads the file's chunks from its own callbacks, one a minute.
    const pump = () =>
      setTimeout(() => {
        count();
        pump();
      }, 60_000);
    pump();
    await vi.advanceTimersByTimeAsync(8 * 60_000);
    expect(upload.value).toBe("uploaded");
    expect(limited).toEqual([]);
  });

  it("aborts the signal its fetches join at the limit, and stops a late write", async () => {
    const { requests } = limit();
    const own = new AbortController();
    let joined: AbortSignal | undefined;
    let wrote = false;
    void requests
      .run("t1", "show_merge_card", "inf:work:show-merge-card", async () => {
        joined = requestSignal(own.signal);
        await new Promise((resolve) => setTimeout(resolve, REQUEST_QUIET_MS + 60_000));
        throwIfGivenUp();
        wrote = true;
      })
      .catch(() => undefined);
    await vi.advanceTimersByTimeAsync(REQUEST_QUIET_MS - 1);
    expect(joined?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(joined?.aborted).toBe(true);
    expect(own.signal.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(wrote).toBe(false);
  });

  it("joins the check watch's own signal under underSignal, and leaves a fetch alone outside any work", async () => {
    const own = new AbortController().signal;
    expect(requestSignal(own)).toBe(own);
    expect(requestAbort()).toEqual({});
    const watch = new AbortController();
    const joined = await underSignal(watch.signal, async () => requestSignal(own));
    expect(joined.aborted).toBe(false);
    const given = await underSignal(watch.signal, async () => requestAbort().signal);
    watch.abort();
    expect(joined.aborted).toBe(true);
    expect(given?.aborted).toBe(true);
  });
});
