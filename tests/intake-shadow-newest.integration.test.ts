/**
 * The steps that fetch the day's ledger, the list's cursor and the previous hand-off, run for real
 * (docs/outside-intake.md, "On GitHub" and "The hand-off"): the workflow's own shell, against GitHub's own
 * list of 2026-12-24 and its own artifact files. The intent is INF-17291: a run that read a ledger
 * GitHub listed above a newer one counted its batches from the older; and INF-17319: any run can
 * upload an artifact by these names, an outside pull request's included.
 */

import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { type ListedRun, OUTSIDE_RUN, OWN_RUN } from "./helpers/intakeArtifacts";
import { loadYamlFile } from "./helpers/releaseWorkflows";

type Workflow = { jobs: Record<string, { steps: { run?: string }[] }> };
const { jobs } = loadYamlFile(".github/workflows/intake-shadow.yml") as Workflow;
const handoffJobs = (loadYamlFile(".github/workflows/intake-handoff.yml") as Workflow).jobs;
const REPOSITORY = "infinitary-labs/infinitary-apps";

const artifact = (id: number, created_at: string, run: number) => ({
  id,
  created_at,
  expired: false,
  workflow_run: { id: run },
});
// GitHub's answers at 08:28 UTC, in its order: each list's newest is not its first.
const LISTED = {
  "intake-shadow-ledger": [
    artifact(17750446348, "2026-12-24T08:10:08Z", 51542565612),
    artifact(17750298306, "2026-12-24T08:13:44Z", 51543115996),
    artifact(17749266430, "2026-12-24T07:55:28Z", 51540246865),
    artifact(17748869322, "2026-12-24T08:04:21Z", 51541590290),
  ],
  "intake-shadow-cursor": [
    artifact(17748971689, "2026-12-24T07:52:20Z", 51539737629),
    artifact(17748559947, "2026-12-24T07:55:40Z", 51540246865),
    artifact(17748008614, "2026-12-24T07:53:24Z", 51539745952),
  ],
};
// Those runs, by id. The newest ledger's run failed, and the batches it started still count.
const FAILED: ListedRun = { ...OWN_RUN, event: "issues", conclusion: "failure" };
const OPENED: ListedRun = { ...OWN_RUN, event: "issues" };
const HANDOFF_RUN: ListedRun = {
  ...OWN_RUN,
  path: ".github/workflows/intake-handoff.yml",
  event: "workflow_dispatch",
};
const RUNS: Record<number, ListedRun> = {
  51539737629: OPENED,
  51539745952: OPENED,
  51540246865: OWN_RUN,
  51541590290: FAILED,
  51542565612: FAILED,
  51543115996: FAILED,
  51544172370: FAILED,
  // Two hand-off runs: 51541000001 was started again after 51541000002 had finished.
  51541000001: HANDOFF_RUN,
  51541000002: HANDOFF_RUN,
  // An outside pull request at its most alike: from its fork's main, with its own copy of this workflow.
  51492174363: { ...OUTSIDE_RUN, path: OWN_RUN.path, head_branch: "main" },
};
// The files GitHub gave for the two newest, byte for byte.
const FILES: Record<number, string> = {
  17750298306:
    "UEsDBBQACAAIALVBmF0AAAAAAAAAAAAAAAALAAAAbGVkZ2VyLmpzb26rVkpJrFSyUjIyMDLTNTTSNTJR0lFKSixJzkgtVrIyNajlAgBQSwcI8yq2wSQAAAAiAAAAUEsBAi0DFAAIAAgAtUGYXfMqtsEkAAAAIgAAAAsAAAAAAAAAAAAgAKSBAAAAAGxlZGdlci5qc29uUEsFBgAAAAABAAEAOQAAAF0AAAAAAA==",
  17748559947:
    "UEsDBBQACAAIAPM+mF0AAAAAAAAAAAAAAAALAAAAY3Vyc29yLmpzb26rVkpJrFSyUjIyMDLTNTTSNTJW0lEqzsxLTlWyyivNydFRKkpNTFGyqq6t5QIAUEsHCO0xdXQuAAAALAAAAFBLAQItAxQACAAIAPM+mF3tMXV0LgAAACwAAAALAAAAAAAAAAAAIACkgQAAAABjdXJzb3IuanNvblBLBQYAAAAAAQABADkAAABnAAAAAAA=",
};

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

/** The shell of the one step that asks for the newest artifact whose name starts with `name`. */
const stepOf = (job: Workflow["jobs"][string], name: string) =>
  job.steps.find((s) => s.run?.includes("newest-artifact.mjs") && s.run.includes(name))!.run!;

/** Runs `step`'s own shell, with GitHub answering `listed` and handing out only `FILES`. */
function fetchStep(
  listed: Record<string, object[]>,
  step = stepOf(jobs.list!, "intake-shadow-$kind"),
) {
  const temp = mkdtempSync(join(tmpdir(), "intake-newest-"));
  dirs.push(temp);
  const github = join(temp, "github.mjs");
  writeFileSync(
    github,
    `const listed = ${JSON.stringify(listed)};
const runs = ${JSON.stringify(RUNS)};
globalThis.fetch = async (url) => {
  const { pathname, searchParams } = new URL(url);
  const run = pathname.match(/\\/actions\\/runs\\/(\\d+)$/)?.[1];
  return Response.json(run ? runs[run] : { artifacts: listed[searchParams.get("name")] });
};\n`,
  );
  for (const [id, zip] of Object.entries(FILES))
    writeFileSync(join(temp, id), Buffer.from(zip, "base64"));
  writeFileSync(
    join(temp, "gh"),
    `#!/bin/sh\nid="\${2#repos/${REPOSITORY}/actions/artifacts/}"\nexec cat "${temp}/\${id%/zip}"\n`,
    { mode: 0o755 },
  );
  // A pipe from Node is a socket, on which bash reads the person's rc file and drops this PATH.
  const ran = spawnSync("bash", ["--norc", "-e", "-c", step], {
    encoding: "utf8",
    env: {
      PATH: [temp, dirname(process.execPath), process.env.PATH].join(delimiter),
      NODE_OPTIONS: `--import=${pathToFileURL(github)}`,
      GITHUB_REPOSITORY: REPOSITORY,
      RUNNER_TEMP: temp,
    },
  });
  const kept = (file: string) =>
    existsSync(join(temp, file)) ? JSON.parse(readFileSync(join(temp, file), "utf8")) : null;
  return {
    ran,
    ledger: kept("ledger-in/ledger.json"),
    cursor: kept("cursor-in/cursor.json"),
    // The hand-off's file stands in for its list: the zip is a cursor GitHub really gave.
    previous: kept("previous/cursor.json"),
  };
}

describe("the list step's ledger and cursor", { timeout: 20_000 }, () => {
  it("are the newest GitHub made, wherever its list puts them", () => {
    const { ran, ledger, cursor } = fetchStep(LISTED);
    expect(ran.stderr).toContain("intake-shadow-ledger: 17750298306");
    expect(ran.stderr).toContain("intake-shadow-cursor: 17748559947");
    expect(ran.status).toBe(0);
    expect(ledger).toEqual({ day: "2026-12-24", batches: 50 });
    expect(cursor).toEqual({ day: "2026-12-23", since: null, read: {} });
  });

  it("are left out before any run kept one, and stop the list when GitHub does not hand one over", () => {
    const none = fetchStep({ "intake-shadow-ledger": [], "intake-shadow-cursor": [] });
    expect(none.ran.status).toBe(0);
    expect([none.ledger, none.cursor]).toEqual([null, null]);
    const gone = artifact(17750914296, "2026-12-24T08:28:25Z", 51544172370);
    const refused = fetchStep({ ...LISTED, "intake-shadow-ledger": [gone] });
    expect(refused.ran.status).not.toBe(0);
  });

  it("are never what an outside pull request's run uploaded by their names, however new", () => {
    const planted = artifact(17750914297, "2026-12-24T08:28:26Z", 51492174363);
    const beside = fetchStep({
      "intake-shadow-ledger": [planted, ...LISTED["intake-shadow-ledger"]],
      "intake-shadow-cursor": [planted, ...LISTED["intake-shadow-cursor"]],
    });
    expect(beside.ran.status).toBe(0);
    expect(beside.ledger).toEqual({ day: "2026-12-24", batches: 50 });
    expect(beside.cursor).toEqual({ day: "2026-12-23", since: null, read: {} });
    const alone = fetchStep({
      "intake-shadow-ledger": [planted],
      "intake-shadow-cursor": [planted],
    });
    expect(alone.ran.status).toBe(0);
    expect([alone.ledger, alone.cursor]).toEqual([null, null]);
  });
});

describe("the hand-off step's previous list", { timeout: 20_000 }, () => {
  const step = stepOf(handoffJobs["hand-off"]!, "intake-handoff");
  const older = artifact(17748971689, "2026-12-24T07:52:20Z", 51541000002);
  const newer = artifact(17748559947, "2026-12-24T07:55:40Z", 51541000001);

  // Intent: an issue keeps its digest while it waits (docs/outside-intake.md, "The hand-off").
  it("is the newest its own workflow made, and none before the first", () => {
    const planted = artifact(17750914297, "2026-12-24T08:28:26Z", 51540246865);
    const { ran, previous } = fetchStep({ "intake-handoff": [planted, older, newer] }, step);
    expect(ran.stderr).toContain("intake-handoff: 17748559947");
    expect(ran.status).toBe(0);
    expect(previous).toEqual({ day: "2026-12-23", since: null, read: {} });
    const none = fetchStep({ "intake-handoff": [] }, step);
    expect([none.ran.status, none.previous]).toEqual([0, null]);
  });
});
