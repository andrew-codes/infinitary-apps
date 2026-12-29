import { cpSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { standInGit } from "../../../tests/helpers/batchHost";
import {
  AT,
  dropCalls,
  everyDrop,
  type Host,
  host,
  run,
  write,
} from "../../../tests/helpers/combineHost";
import {
  approvalOf,
  branchOf,
  type Change,
  EXPORT,
  home,
  LEGEND,
  PARSER,
  REPO,
} from "../../../tests/helpers/ownBatchesHome";
import { insertTask } from "../../../tests/helpers/prCiHarness";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { seedDelivery } from "../../../tests/helpers/taskDelivery";
import { combine, LEFT_OUT_WORDS } from "../batches/combine";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("../utilityQos", async (importOriginal) =>
  (await import("../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// Integration budget (docs/test-cohorts/dropped-branch-reads.md): 16 lines and their batches to a
// test, on real git against a bare host.
vi.setConfig({ testTimeout: 60_000 });

/**
 * Intent: INF-19887's goal: "when a batch forms, a fetch that drops while the app reads what a
 * waiting change is built on is tried again or ends that combine, as a timed-out one does, so the
 * batch never takes another task's work in as the change's own."
 *
 * As one rule: whichever calls to the place the project lives drop, no batch ever carries a waiting
 * change together with the work of the other task it is built on, and once the calls answer, the
 * change waits behind that task, or is left out as moved when its branch is gone, holding up no
 * other change.
 *
 * Bounded check: every set of drops among the first four calls, enough for a pass and the combine it
 * starts to both give up on that branch, for a branch at its approved version and one that is gone,
 * on a project folder that does not hold that version yet, through the app's own wiring, line and
 * combine over real git. The host's pull request is a stand-in.
 */
const STATES = ["approved", "gone"] as const;
type State = (typeof STATES)[number];
const CALLS = 4;
const ORIGIN = "https://github.com/acme/meter.git";

let project: { at: Host; parser: Change; panel: Change; csv: Change };
beforeAll(() => {
  const at = host();
  const push = (change: Change, from: string, path: string, text: string) => {
    run(at.work, "checkout", "--quiet", "--detach", from);
    write(at.work, path, text);
    run(at.work, "add", "-A");
    run(at.work, "commit", "--quiet", "-m", `wip: write ${path}`);
    run(at.work, "push", "--quiet", "origin", `HEAD:refs/heads/${branchOf(change)}`);
    return { ...change, head: run(at.work, "rev-parse", "HEAD") };
  };
  const parser = push(PARSER, "origin/main", "src/parser.ts", "export const parse = Date.parse;\n");
  const panel = push(LEGEND, parser.head, "src/panel.ts", "export const p = 1;\n");
  const csv = push(EXPORT, "origin/main", "src/export.ts", "export const csv = 1;\n");
  // This folder holds the other change already, so the first calls all read the moved one's branch.
  run(at.home, "fetch", "--quiet", "origin", branchOf(csv));
  project = { at, parser, panel, csv };
});

/** The line with the moved change ahead of one of its own, after each pass until a batch forms. */
async function passes(state: State, drops: readonly number[]) {
  const { parser, panel, csv } = project;
  // Each run starts from a folder that fetched nothing yet.
  const folder = join(scratchDir("infinitary-dropped-base-"), "home");
  cpSync(project.at.home, folder, { recursive: true });
  const lives = { ...project.at, home: folder };
  const gone = `refs/heads/${branchOf(panel)}`;
  if (state === "gone") run(lives.bare, "update-ref", "-d", gone);
  try {
    dropCalls(lives, drops);
    const answering = run(folder, "remote", "get-url", "origin");
    run(folder, "config", `url.${answering}.insteadOf`, ORIGIN);
    const at = home(
      (forge) => {
        // The app's own reading of what a branch sits on, in place of the stand-in's.
        const { unnamedBase: _none, ...standIn } = standInGit(forge);
        return { ...standIn, combine };
      },
      { path: folder, startsAt: AT },
    );
    for (const change of [parser, panel, csv]) {
      insertTask(at.tasks, { id: change.id, repoId: REPO, branch: branchOf(change) });
      seedDelivery(at.tasks, change.id, {
        mode: "direct-pr",
        headSha: change.head,
        mergeAuthorization: approvalOf(change),
      });
    }
    // In one write, so no pass runs between the two joining.
    const inLine = [panel, csv].map((change, turn) => ({
      taskId: change.id,
      branch: branchOf(change),
      head: change.head,
      title: change.title,
      body: "",
      at: turn + 1,
    }));
    const record = at.record();
    at.repos.recordBatch(REPO, { ...record, line: inLine });
    const names: Record<string, string> = {
      [parser.id]: "parser",
      [panel.id]: "panel",
      [csv.id]: "export",
    };
    const seen: string[] = [];
    while (!at.members() && seen.length < CALLS) {
      await at.pass();
      await at.batches().fitted(REPO);
      const { open, line, leftOut } = at.record();
      seen.push(
        [
          ...(open?.members ?? []).map(({ taskId, commit }) => {
            const files = run(folder, "diff", "--name-only", `${commit}^`, commit);
            return `carries ${names[taskId]}: ${files.split("\n").join(" ")}`;
          }),
          ...line.map(
            ({ taskId, after }) => `${names[taskId]} waits${after ? ` on ${names[after]}` : ""}`,
          ),
          ...leftOut.map(({ taskId, reason }) => `${names[taskId]} left out: ${reason}`),
        ].join(", "),
      );
    }
    return seen;
  } finally {
    if (state === "gone") run(lives.bare, "update-ref", gone, panel.head);
  }
}

describe("what a waiting change sits on, read over a connection that drops", () => {
  it.each(STATES)("puts no other task's work in a batch, its branch %s", async (state) => {
    const settled = {
      approved: "carries export: src/export.ts, panel waits on parser",
      gone: `carries export: src/export.ts, panel left out: ${LEFT_OUT_WORDS.moved}`,
    }[state];
    const wrong: { drops: string; seen: string[] }[] = [];
    let ended = 0;
    for (const drops of everyDrop(CALLS)) {
      const seen = await passes(state, drops);
      if (seen.at(-1) !== settled) wrong.push({ drops: drops.join(" "), seen });
      if (seen[0] === "panel waits, export waits") ended += 1;
    }
    expect(wrong).toEqual([]);
    // Some drops ended the combine, so no run passed for want of a drop that bit.
    expect(ended).toBeGreaterThan(0);
  });
});
