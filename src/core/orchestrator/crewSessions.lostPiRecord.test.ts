/**
 * INF-19193: a crewmate on Pi whose saved conversation file was gone reopened
 * blank, with no brief and no word that its earlier conversation was lost.
 * Pi opens a new file when the recorded one is gone (`recordedSession`), and
 * a Pi open under another file name is a conversation that could not be
 * reopened, told why with the brief as any other is.
 */
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  fakeCrewmate,
  fakeCrewTimersEachTest,
  setup,
  tick,
} from "../../../tests/helpers/crewHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedTask } from "../tasks/seedTask";
import { crewmateRestartText } from "./crewSession";

fakeCrewTimersEachTest();

const UNOPENABLE_NOTE = "its earlier conversation could not be reopened, so it starts a fresh one";

describe("a Pi crewmate's recorded conversation", () => {
  it.each([
    { case: "Pi opened a new file in its place", folder: "here", name: "s-new.jsonl", lost: true },
    { case: "Pi reopened the recorded file", folder: "here", name: "s-old.jsonl", lost: false },
    // A computer that runs work reopens the file from its own sessions folder.
    {
      case: "a computer that runs work reopened the file from its own folder",
      folder: "there",
      name: "s-old.jsonl",
      lost: false,
    },
  ])(
    "is announced as new with the brief only when it did not reopen: $case",
    async ({ folder, name, lost }) => {
      const dir = scratchDir("infinitary-pi-record-");
      const from = join(dir, "here", "s-old.jsonl");
      const opened = join(dir, folder, name);
      const crewmate = fakeCrewmate({ resume: { backend: "pi", sessionFile: opened } });
      const { supervisor, tasks } = setup(crewmate);
      seedTask(tasks, {
        id: "t-pi",
        title: "Old task",
        prompt: "old work",
        repoId: null,
        repoDir: "/tmp/repo",
        worktreeDir: "/tmp/wt",
        branch: "fm/task-t-pi",
        sessionFile: from,
        status: "idle",
        createdAt: Date.now(),
      });
      tasks.recordBrief("t-pi", ["Goal: count the rivets."]);

      await supervisor.steer.steerCrewmate("t-pi", "carry on");
      await tick();

      const notes = tasks
        .timeline("t-pi")
        .filter((event) => event.kind === "note")
        .map((event) => event.text);
      const notice =
        crewmateRestartText({
          restart: { from, changed: "unopenable" },
          taskKey: tasks.get("t-pi")?.key ?? "",
          brief: "Goal: count the rivets.",
        }).split("\n\n")[0] ?? "";
      expect(crewmate.promptCalls[0]).toMatch(/carry on$/);
      if (lost) {
        expect(notes).toContain(UNOPENABLE_NOTE);
        expect(tasks.get("t-pi")?.sessionFile).toBe(opened);
        expect(crewmate.promptCalls[0]).toContain(notice);
        expect(crewmate.promptCalls[0]).toContain("Goal: count the rivets.");
      } else {
        expect(notes).not.toContain(UNOPENABLE_NOTE);
        expect(crewmate.promptCalls[0]).not.toContain(notice);
        expect(crewmate.promptCalls[0]).not.toContain("Goal: count the rivets.");
      }
    },
  );
});
