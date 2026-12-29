import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import { deferred } from "../../../tests/helpers/deferred";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { appPathsFor, crewmatePlacedDir } from "../paths";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { PlacedRequests, type RequestsReach } from "./placedRequests";
import { loadPlaced } from "./placedState";
import { WorkDevices } from "./workDevices";

// INF-19703's ask: "Once the app answers a write as saved ... that write is on disk and survives
// a power cut." A kept answer is given again whenever its ask is repeated, so one that outlived
// the change it answers for would call a lost change done.
it("keeps a work computer's answer only once the change it answers for is on the disk", async () => {
  const paths = appPathsFor(join(scratchDir("infinitary-kept-answer-"), "home"));
  const tasks = new TaskService({ db: freshDatabase(), now: () => 0 });
  seedTask(tasks, {
    id: "t-placed",
    title: "Footer",
    status: "running",
    deviceId: "work-computer",
  });
  const answers = join(crewmatePlacedDir(paths, "t-placed"), "calls.jsonl");
  const disk = deferred<void>();
  const steps: string[] = [];
  const host = { jobExit: () => steps.push("saved") };
  const home = {
    paths,
    devices: new WorkDevices(),
    now: () => 0,
    onDisk: () => {
      steps.push("asked the disk");
      return disk.promise;
    },
  };
  const known = new Map();
  const requests = new PlacedRequests({ tasks, ...home }, {
    host: () => host,
    callbackReach: { paths, host: () => host },
    load: (task: string, deviceId: string) =>
      loadPlaced(known, task, deviceId, home, () => {}, tasks.placement.stayOf(task).stay),
  } as unknown as RequestsReach);

  const answering = requests
    .answer("work-computer", "inf:work:job-exit", {
      task: "t-placed",
      callId: "exit-1",
      exit: {
        jobId: "job-1",
        command: "pnpm build",
        exitCode: 0,
        durationMs: 41_200,
        tail: "Built in 41 s.",
      },
    })
    .then(() => steps.push("answered"));
  await expect.poll(() => steps).toEqual(["saved", "asked the disk"]);
  expect(existsSync(answers) ? readFileSync(answers, "utf8") : "").not.toContain("exit-1");
  disk.resolve();
  await answering;
  expect(steps).toEqual(["saved", "asked the disk", "answered"]);
  expect(readFileSync(answers, "utf8")).toContain("exit-1");
});
