import { describe, expect, it } from "vitest";
import type { Forge, ForgeWorkflows, WorkflowJob, WorkflowRun } from "../forge";
import type { TaskService } from "../tasks/taskService";
import type { RepoRegistry } from "../workspace/repoRegistry";
import { WorkflowEvidenceService } from "./workflowEvidence";

/**
 * INF-18500's approved plan, part logs-once: "the home keeps a finished
 * job's log, by sign-in, project and job number", and "confirm that a rerun
 * gives a job a new number". Its rule: however reads, a job's end and reruns
 * follow each other, a read answers the log the host holds then for the
 * reader's own sign-in, project and job, and a finished log is downloaded
 * once. Every order of up to five events runs on the real reader, for a host
 * whose reruns give new job numbers and for one whose reruns keep them.
 */
const TASKS = {
  mine: { signIn: "github.com 583231 1", project: "field-notes" },
  otherSignIn: { signIn: "github.com 7310442 1", project: "field-notes" },
  otherProject: { signIn: "github.com 583231 1", project: "meter" },
} as const;
type Reader = keyof typeof TASKS;
const EVENTS = ["mine", "otherSignIn", "otherProject", "finish", "rerun"] as const;
const LONGEST = 5;

function world(rerunKeepsJobIds: boolean) {
  let attempt = 1;
  let finished = false;
  const downloads: string[] = [];
  const jobNow = () => (rerunKeepsJobIds ? 1 : attempt);
  const logNow = (reader: Reader) => {
    const { signIn, project } = TASKS[reader];
    return `${signIn} reads ${project}: attempt ${attempt} ${finished ? "ended" : "going"}`;
  };
  const conclusion = () => (finished ? "failure" : null);
  const workflows = (reader: Reader): ForgeWorkflows => ({
    ...(rerunKeepsJobIds ? { rerunKeepsJobIds } : {}),
    run: async (id) =>
      ({
        id,
        // A host that never counts its attempts still ends each at its own time.
        attempt: 1,
        conclusion: conclusion(),
        ...(finished ? { finishedAt: attempt } : {}),
      }) as WorkflowRun,
    jobLog: async (runId, jobId) => {
      downloads.push(logNow(reader));
      return {
        job: { id: jobId, runId, conclusion: conclusion() } as WorkflowJob,
        text: logNow(reader),
      };
    },
    newerRun: () => Promise.reject(new Error("not read here")),
    jobs: () => Promise.reject(new Error("not read here")),
    download: () => Promise.reject(new Error("not read here")),
  });
  const service = new WorkflowEvidenceService({
    tasks: {
      get: (id: Reader) => ({ id, repoId: id, worktreeDir: "/unused" }),
    } as unknown as TaskService,
    repos: {
      get: (id: Reader) => ({
        path: id,
        origin: `https://github.com/octo/${TASKS[id].project}.git`,
      }),
    } as unknown as RepoRegistry,
    forgeFor: (repo) => {
      const reader = repo?.path as Reader;
      return {
        workflows: workflows(reader),
        signInStamp: () => TASKS[reader].signIn,
      } as unknown as Forge;
    },
  });
  return {
    downloads,
    logNow,
    finish: () => {
      finished = true;
    },
    rerun: () => {
      if (!finished) return;
      attempt += 1;
      finished = false;
    },
    read: async (reader: Reader) =>
      JSON.parse(await service.read(reader, { runId: 10, jobId: jobNow() })).lines.join("\n"),
  };
}

function* orders(length: number): Generator<(typeof EVENTS)[number][]> {
  if (length === 0) return yield [];
  for (const rest of orders(length - 1)) for (const event of EVENTS) yield [...rest, event];
}

describe("kept job logs in every order of reads, ends and reruns", () => {
  it.each([false, true])(
    "answer each reader's own current log and download a finished one once (a rerun keeps job numbers: %s)",
    async (keeps) => {
      for (const order of orders(LONGEST)) {
        const w = world(keeps);
        for (const event of order) {
          if (event === "finish" || event === "rerun") w[event]();
          else expect(await w.read(event), order.join(", ")).toBe(w.logNow(event));
        }
        const ended = w.downloads.filter((log) => log.endsWith("ended"));
        expect(new Set(ended).size, order.join(", ")).toBe(ended.length);
      }
    },
  );
});
