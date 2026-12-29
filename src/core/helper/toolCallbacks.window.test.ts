import { workRequests } from "@shared/work";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { PlacedTasks } from "./placedTasks";
import { type TaskAsks, toolCallbacks } from "./toolCallbacks";

// INF-16678's approved plan, part review-window-reads: both review window
// reads "answer from the home's record on any computer". A computer that
// runs work forwards them home; a home without `review-window-reads`
// would drop the window and list tasks outside it, so the read is refused
// with words saying what passes.

const TASK = "task-review";
const SINCE = Date.parse("2026-12-14T09:00:00.000Z");
const UNTIL = Date.parse("2026-12-21T09:00:00.000Z");

function computer(homeChanges: string[]) {
  const tasks = new PlacedTasks(scratchDir("infinitary-window-callbacks-"));
  const folders = tasks.ensure(TASK);
  const asked: { channel: string; fields: Record<string, unknown> }[] = [];
  const asks: TaskAsks = {
    task: TASK,
    call: async (channel, fields) => {
      asked.push({ channel, fields: fields as Record<string, unknown> });
      return channel === "inf:work:conversation"
        ? {
            rounds: [
              {
                id: "a:0000000041",
                at: "2026-12-15T10:00:00.000Z",
                kind: "message",
                words: "plan it",
              },
            ],
            more: false,
          }
        : { rows: [], total: 0, summary: { tasks: 0 } };
    },
    withDeadline: (_channel, run, toolSignal) => run(toolSignal ?? new AbortController().signal),
    log: () => {},
  };
  return {
    asked,
    callbacks: toolCallbacks(asks, folders, { tasks, homeChanges: () => homeChanges }),
  };
}

describe("a review window's reads on a computer that runs work", () => {
  it("sends the window and the conversation read to a home that answers them", async () => {
    const { asked, callbacks } = computer(["review-window-reads"]);
    const tasks = await callbacks.onQueryTasks?.(
      { since: SINCE, until: UNTIL, snapshot: true },
      new AbortController().signal,
    );
    expect(tasks).toMatchObject({ rows: [], total: 0, summary: { tasks: 0 } });
    const page = await callbacks.onReadConversation?.(
      { since: SINCE, until: UNTIL, limit: 5, before: { at: UNTIL, id: "~" } },
      new AbortController().signal,
    );
    expect(page?.rounds).toHaveLength(1);
    expect(asked.map(({ channel }) => channel)).toEqual([
      "inf:work:tasks",
      "inf:work:conversation",
    ]);
    // What the home parses from each request: the window as sent.
    const [query] = workRequests["inf:work:tasks"].request.parse([
      { task: TASK, ...asked[0]?.fields },
    ]);
    expect(query.input).toMatchObject({ since: SINCE, until: UNTIL });
    const [read] = workRequests["inf:work:conversation"].request.parse([
      { task: TASK, ...asked[1]?.fields },
    ]);
    expect(read.input).toEqual({
      since: SINCE,
      until: UNTIL,
      limit: 5,
      before: { at: UNTIL, id: "~" },
    });
  });

  it("refuses both reads to a home without the change, saying what passes, and sends nothing", async () => {
    const { asked, callbacks } = computer(["story-sections"]);
    await expect(async () =>
      callbacks.onQueryTasks?.({ since: SINCE, until: UNTIL }, new AbortController().signal),
    ).rejects.toThrow(
      "the computer where your first mate lives runs an older Infinitary that cannot read a review window. Update Infinitary there, or list tasks without since and until.",
    );
    await expect(async () =>
      callbacks.onReadConversation?.(
        { since: SINCE, until: UNTIL, limit: 5 },
        new AbortController().signal,
      ),
    ).rejects.toThrow(
      "Update Infinitary there, or ask the first mate with report --needs-firstmate",
    );
    expect(asked).toEqual([]);
    // A list without a window still goes to that home.
    await callbacks.onQueryTasks?.({ status: "live" }, new AbortController().signal);
    expect(asked.map(({ channel }) => channel)).toEqual(["inf:work:tasks"]);
  });
});
