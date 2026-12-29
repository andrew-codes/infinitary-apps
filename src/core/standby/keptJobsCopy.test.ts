import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { StandbyOrderChannel, StandbyView } from "@shared/standby";
import { expect, it, onTestFinished, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { openDatabase } from "../storage/db";
import { keptJobsAt } from "../tasks/keptJobs";
import { STANDBY_COPY, STANDBY_DIR, StandbyKeeper } from "./keeper";
import { StandbyStream } from "./stream";

/**
 * Outside request #2057: Kept running lists every kept job under the
 * computer it runs on. The record of kept jobs names the jobs the home runs
 * itself as its own, which a computer taking over from its copy does not
 * run, so only a move carries it (docs/leftover-programs.md, "A first
 * mate's move").
 */
it("leaves the record of kept jobs out of a copy, in its full copy and as it changes", async () => {
  const userData = scratchDir("infinitary-kept-copy-home-");
  const workDir = scratchDir("infinitary-kept-copy-there-");
  const db = openDatabase(userData);
  onTestFinished(() => {
    db.close();
  });
  const task = join(userData, "crewmates", "t1");
  mkdirSync(task, { recursive: true });
  writeFileSync(join(task, "transcript.jsonl"), '{"line":1}\n');
  const jobs = keptJobsAt(join(userData, "crewmates"));
  const keep = (id: string, label: string) =>
    jobs.record(
      [
        {
          id: "s1",
          label,
          check: "true",
          remove: "true",
          folder: join(userData, "kept", `${id}-s1`),
          account: "someone",
        },
      ],
      { computer: null, task: id, key: id.toUpperCase() },
    );
  keep("t1", "nightly photo backup");

  const keeper = new StandbyKeeper({ workDir, log: () => {} });
  let views: StandbyView[] = [];
  const stream = new StandbyStream({
    userData,
    claudeDir: null,
    stagingDir: join(scratchDir("infinitary-kept-copy-staging-"), "standby-stream"),
    pagesDatabases: () => [{ path: "firstmate.db", connection: () => db }],
    // As over the connection: the order and its answer cross as JSON.
    ask: async (_deviceId, channel, args) =>
      JSON.parse(
        JSON.stringify(
          await keeper.answer(channel as StandbyOrderChannel, JSON.parse(JSON.stringify(args))),
        ),
      ),
    inReach: () => true,
    speaksCopy: () => true,
    speaksPacks: () => true,
    onReach: () => () => {},
    emit: (next) => {
      views = next;
    },
    log: () => {},
    watchApart: false,
  });
  onTestFinished(() => stream.dispose());
  const copy = join(workDir, STANDBY_DIR, STANDBY_COPY);
  const holds = (...path: string[]) => existsSync(join(copy, ...path));
  const inSync = () =>
    vi.waitFor(() => expect(views[0]?.state).toBe("in-sync"), { timeout: 8_000 });

  stream.start();
  stream.name("mac-mini", true);
  await inSync();
  expect(holds("crewmates", "t1", "transcript.jsonl")).toBe(true);
  expect(holds("kept", "jobs.json")).toBe(false);

  keep("t2", "weekly sync");
  writeFileSync(join(task, "card.html"), "<p>after the keep</p>");
  await stream.rescan();
  stream.flush();
  await vi.waitFor(() => expect(holds("crewmates", "t1", "card.html")).toBe(true), {
    timeout: 8_000,
  });
  await inSync();
  expect(holds("kept", "jobs.json")).toBe(false);
}, 20_000);
