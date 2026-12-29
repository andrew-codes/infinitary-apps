import { describe, expect, it, vi } from "vitest";
import { STATUS } from "../scripts/journey-status.ts";
import { statusProject, statusStep } from "./helpers/statusProject";

// INF-10364's review (finding f2, settled by docs/testing.md's "That holds
// across a repair and across bringing the branch up to date"): a proof at an
// earlier version survives a rebase onto main commits that reach none of the
// proved journeys, and is dropped by one that reaches a proved journey.

vi.setConfig({ testTimeout: 60_000 });

const SCRIPTS = [
  "affected-journeys.ts",
  "change-status.ts",
  "journey-status.ts",
  "screen-journeys.ts",
  "window-messages.ts",
];
const JOURNEY = "tests/e2e/meter-reading.spec.ts";

/** A project with one journey reading one product module, its main and a branch that edits the journey. */
function project() {
  const made = statusProject(SCRIPTS, {
    "src/meter.ts": "export function reading(): number {\n  return 1;\n}\n",
    "docs/meter.md": "# Meter\n",
    [JOURNEY]: 'import { reading } from "../../src/meter";\n\ntest("reads", () => reading());\n',
  });
  made.git("checkout", "-q", "-b", "inf/meter");
  const proved = made.write({
    [JOURNEY]:
      'import { reading } from "../../src/meter";\n\ntest("reads the meter", () => reading());\n',
  });
  made.git("checkout", "-q", "main");
  return { ...made, proved };
}

function step(at: ReturnType<typeof project>, args: string[], proved?: string) {
  return statusStep(at, "journey-status.ts", args, {
    context: STATUS,
    proved,
    workflow: "journeys.yml",
  });
}

/** Rebase the branch onto main, then run the code checks' step on it as ci.yml does. */
async function stepAfterRebase(at: ReturnType<typeof project>) {
  at.git("update-ref", "refs/remotes/origin/main", "main");
  at.git("checkout", "-q", "inf/meter");
  at.git("rebase", "-q", "main");
  const head = at.git("rev-parse", "HEAD");
  const ran = await step(
    at,
    ["branch", "--base", at.git("merge-base", "origin/main", "HEAD")],
    at.proved,
  );
  return { head, ...ran };
}

describe("an earlier journey proof across a rebase (scripts/journey-status.ts)", () => {
  it("keeps the proof after a rebase onto a main change that reaches no proved journey", async () => {
    const at = project();
    at.write({ "docs/meter.md": "# Meter\n\nHow to read it.\n" });
    const { head, code, posted, outputs } = await stepAfterRebase(at);
    expect(code).toBe(0);
    expect(head).not.toBe(at.proved);
    expect(outputs).toBe("");
    expect(posted).toEqual([
      {
        sha: head,
        state: "success",
        context: STATUS,
        description: `1 journeys proved at ${at.proved.slice(0, 7)}; later files reach none of them`,
        target_url: "https://github.test/runs/7",
      },
    ]);
  });

  it("drops the proof after a rebase onto a main change that reaches the proved journey", async () => {
    const at = project();
    at.write({ "src/meter.ts": "export function reading(): number {\n  return 2;\n}\n" });
    const { head, code, posted, outputs } = await stepAfterRebase(at);
    expect(code).toBe(0);
    // ci.yml's last job posts the failure from the first two once the other jobs pass,
    // and its `journeys` job requests the rest beside the branch check; the branch edits
    // the journey, so the request adds the Mac's every-test round.
    expect(posted).toEqual([]);
    const base = at.git("merge-base", "main", head);
    expect(outputs).toBe(
      `hold=1\nhead=${head}\nfiles=${JOURNEY}\nplatforms=both\nmac-once=true\nbase=${base}\n`,
    );
  });
});

// INF-11579: a branch built on another change's approved version, a practice
// or batch version its own check measures it from ("Checked on its own" in
// docs/testing.md, "A pushed branch"), was held red after the journeys its
// branch check requested passed, because journeys.yml's chooser read the list
// from main, where the version's other changes reach more journeys.
describe("a branch built on a practice version (scripts/journey-status.ts)", () => {
  const DIAL = "tests/e2e/dial-reading.spec.ts";

  it("proves the change by the journeys its branch check listed from that version", async () => {
    const at = project();
    at.write({
      "src/dial.ts": "export function turn(): number {\n  return 1;\n}\n",
      [DIAL]: 'import { turn } from "../../src/dial";\n\ntest("turns", () => turn());\n',
    });
    at.git("update-ref", "refs/remotes/origin/main", "main");
    // Another change's approved version, carried by the practice version the
    // branch is built on, reaches the dial journey.
    at.git("checkout", "-q", "-b", "inf/dial");
    const practice = at.write({
      "src/dial.ts": "export function turn(): number {\n  return 2;\n}\n",
    });
    at.git("checkout", "-q", "-b", "inf/meter-on-dial");
    at.write({ "src/meter.ts": "export function reading(): number {\n  return 3;\n}\n" });

    // ci.yml's code checks, with the base its change-base step found.
    const hold = await step(at, ["branch", "--base", practice]);
    expect(hold.code).toBe(0);
    const outputs = Object.fromEntries(
      hold.outputs
        .trim()
        .split("\n")
        .map((line) => line.split(/=(.*)/s).slice(0, 2)),
    );
    expect(outputs).toMatchObject({ hold: "1", files: JOURNEY, base: practice });

    // journeys.yml's chooser in the request ci.yml's `journeys` job makes with those outputs.
    const covers = await step(at, [
      "covers",
      "--files",
      outputs.files ?? "",
      "--platforms",
      outputs.platforms ?? "",
      "--base",
      outputs.base ?? "",
    ]);
    expect(covers.code).toBe(0);
    expect(covers.outputs).toBe("proves=true\njourneys=1\n");
  });
});
