import { type CaptureStop, computerLoadReadingSchema } from "@shared/load";
import type { ComputerResourcesView, ResourceObservation } from "@shared/resources";
import { expect, it } from "vitest";
import { freshDatabase } from "../../../tests/helpers/database";
import type { TypedWake } from "../orchestrator/wakes";
import { InboxStore } from "../storage/inboxStore";
import { seedTask } from "../tasks/seedTask";
import { TaskService } from "../tasks/taskService";
import { attachComputerNotices } from "./computerNotices";

// INF-17679: "the app names it and stops it at once". The watch on the Mac that
// stopped a program sends it in that Mac's load reading; the home names it.
const observation: Extract<ResourceObservation, { status: "sampled" }> = {
  epoch: "5e2d7a90-31c4-4b8f-a6e2-0c9d8b7f1a34",
  sequence: 1,
  status: "sampled",
  sampleMs: 2000,
  cpu: { logicalCpus: 10, idleFraction: 0.62 },
  memory: {
    totalBytes: 17_179_869_184,
    freeBytes: 1_288_490_188,
    availableBytes: 6_442_450_944,
    memoryPressure: "normal",
  },
};
const stop: CaptureStop = {
  id: "mfz3k1-1",
  taskId: "795ec4ec",
  device: "microphone",
  program: "recorder",
  agoMs: 1_200,
};

function attach(tasks: TaskService, inbox: InboxStore) {
  const steered: { taskId: string; wake: TypedWake }[] = [];
  const general: string[] = [];
  let observe!: (view: ComputerResourcesView) => void;
  attachComputerNotices(
    {
      computerResources: { acknowledgeDisk: () => {} },
      computerResourceFeed: { snapshot: () => ({ computers: [] }) },
      attachPressure: (full) => {
        observe = full;
      },
    },
    {
      tasks,
      inbox,
      here: { list: async () => ({ stops: [], programs: [], runs: [], kept: [] }) },
      moves: {
        readMoveOptions: async () => ({ ok: false as const, text: "" }),
        eligibility: { moveWouldWaitFor: () => [] },
      },
      work: { ask: async () => undefined, inReach: () => false, takesCurrentWork: () => false },
      notify: () => null,
      steer: () => undefined,
      steerOverAsk: () => undefined,
      steerProgram: (taskId, wake) => steered.push({ taskId, wake }),
      broadcast: (event) => {
        if (event.type === "firstmate_note") general.push(event.text);
      },
    },
  );
  return {
    steered,
    general,
    observe: (captureStops: CaptureStop[]) =>
      observe({
        computers: [
          {
            computerId: "studio-mac",
            label: "Studio Mac",
            reading: { status: "fresh", observation, ageMs: 0 },
            load: computerLoadReadingSchema.parse({ status: "fresh", runs: [], captureStops }),
          },
        ],
      }),
  };
}

it("names a stopped program once on its task and once to its crewmate, also after a restart", () => {
  const db = freshDatabase();
  try {
    const tasks = new TaskService({ db, strict: true });
    const inbox = new InboxStore(db);
    seedTask(tasks, { id: "795ec4ec", title: "Cut the interview", status: "running" });
    const lines = () =>
      tasks
        .timeline("795ec4ec")
        .filter((entry) => entry.kind === "note")
        .map((entry) => entry.text);
    const home = attach(tasks, inbox);
    home.observe([stop]);
    home.observe([stop]);
    expect(lines()).toEqual(["Infinitary stopped recorder: it tried to use the microphone"]);
    expect(home.steered).toEqual([
      {
        taskId: "795ec4ec",
        wake: {
          facts: {
            kind: "capture-stopped",
            label: "Studio Mac",
            device: "microphone",
            program: "recorder",
          },
        },
      },
    ]);
    expect(home.general).toEqual([]);
    const restarted = attach(tasks, inbox);
    restarted.observe([stop]);
    expect(restarted.steered).toEqual([]);
    expect(lines()).toHaveLength(1);
  } finally {
    db.close();
  }
});

it("names a stop no open task owns in the general Activity, and passes over a device it does not know", () => {
  const db = freshDatabase();
  try {
    const tasks = new TaskService({ db, strict: true });
    const inbox = new InboxStore(db);
    seedTask(tasks, { id: "0d0e0f10", title: "Dropped work", status: "cancelled" });
    const home = attach(tasks, inbox);
    const { taskId: _none, ...unowned } = stop;
    home.observe([
      { ...unowned, id: "mfz3k1-2" },
      { ...stop, id: "mfz3k1-3", taskId: "0d0e0f10", program: "" },
      { ...stop, id: "mfz3k1-4", device: "a-later-device" },
    ]);
    expect(home.general).toEqual([
      "Infinitary stopped recorder: it tried to use the microphone",
      "Infinitary stopped a program: it tried to use the microphone",
    ]);
    expect(home.steered).toEqual([]);
  } finally {
    db.close();
  }
});
