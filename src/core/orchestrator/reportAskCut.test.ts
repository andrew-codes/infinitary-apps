// INF-8592 finding 2: a crewmate's needs_firstmate was cut at 300 characters
// with no mark, and the first mate said it "couldn't read its third request
// because the report text was cut off". The captain's words: "the bound should
// be much higher. like 4000 chars. when anything is truncated, the full content
// should be stored in the task record somewhere that's discoverable and
// retrievable by both parties".
import { describe, expect, it, vi } from "vitest";
import { fakeClockEachTest, setup, toolsOf } from "../../../tests/helpers/firstmateHarness";

fakeClockEachTest();

const REQUESTS = [
  "First request: start the address bar design task the captain asked for under the audit card, with his written answer as its brief. ",
  "Second request: file the reproduce step for the outside issue about the paused browser, naming the reporter's handle and the build they ran. ",
];
const THIRD = "Third request: move this task to the app's own repository, key kept.";

describe("a report's ask longer than its delivered copy", () => {
  it("delivers the first 4,000 characters marked with its counts and keeps the whole ask on the report", async () => {
    const { session, supervisor, crewSpecs, crewSessions, tasks } = setup({});
    const { taskId } = await supervisor.intake.commission({
      title: "Relay three requests",
      intent: { goal: "relay the captain's requests", userWords: "relay them" },
    });
    await vi.waitFor(() => expect(crewSpecs).toHaveLength(1));
    let ask = "";
    while (ask.length < 4200) ask += REQUESTS.join("");
    ask = `${ask}${THIRD}`;
    const key = tasks.get(taskId)?.key ?? "";
    const tools = toolsOf(crewSpecs);
    const receipt = await tools.get("report")?.execute("call-1", {
      text: "Three requests for the first mate.",
      summary: "Three requests for the first mate.",
      needs_firstmate: ask,
    });
    const answer = receipt?.content[0]?.text ?? "";
    expect(answer).toContain(`needs_firstmate (${ask.length} characters)`);
    expect(answer).toContain(`tasks key ${key} field reports`);
    crewSessions[0]?.emit({ type: "turn_end", taskId });
    crewSessions[0]?.settle();
    await vi.waitFor(() => expect(tasks.get(taskId)?.delivery?.needsFirstmate).toBeDefined());
    const delivered = tasks.get(taskId)?.delivery?.needsFirstmate?.request ?? "";
    expect(delivered).toBe(
      `${ask.slice(0, 4000)} [cut: needs_firstmate shows 4000 of its ${ask.length} characters; the whole is on this report: infinitary-task-axi tasks key ${key} field reports]`,
    );
    expect(delivered).not.toContain(THIRD);
    await vi.waitFor(() => expect(session.prompts.join("\n")).toContain("[cut: needs_firstmate"));
    const read = await tools.get("tasks")?.execute("call-2", { key, field: "reports" });
    const page = read?.content[0]?.text ?? "";
    const reports = JSON.parse(page.slice(page.indexOf("\n") + 1));
    expect(reports.at(-1).needs_firstmate).toBe(ask);
  });
});
