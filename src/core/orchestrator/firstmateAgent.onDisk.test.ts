import { expect, it } from "vitest";
import { deferred } from "../../../tests/helpers/deferred";
import { fakeClockEachTest, setup, tick, toolsOf } from "../../../tests/helpers/firstmateHarness";

fakeClockEachTest();

// INF-19703's ask: "Once the app answers a write as saved ... that write is on disk and survives
// a power cut."
it("answers the first mate's change only once the disk holds it, and its read at once", async () => {
  const disk = deferred<void>();
  let synced = false;
  const { agent, specs, tasks } = setup({
    onDisk: async () => {
      await disk.promise;
      synced = true;
    },
  });
  await agent.converse("File it.");
  const tools = toolsOf(specs);
  let answeredAfterSync: boolean | undefined;
  const filing = tools
    .get("create_task")
    ?.execute("file", { title: "Fix the footer", goal: "It lines up.", user_words: "File it." })
    .then(() => {
      answeredAfterSync = synced;
    });
  await tick();
  expect(tasks.list().map((task) => task.title)).toContain("Fix the footer");
  expect(answeredAfterSync).toBeUndefined();
  const read = await tools.get("tasks")?.execute("read", {});
  expect(JSON.stringify(read?.content)).toContain("Fix the footer");
  expect(answeredAfterSync).toBeUndefined();
  disk.resolve();
  await filing;
  expect(answeredAfterSync).toBe(true);
});
