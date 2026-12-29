import { describe, expect, it } from "vitest";
import { requestMark } from "../.github/actions/replace-older-request/request-mark.mjs";
import { AFFECTED_REQUEST_TITLE } from "../scripts/phone-last-pass";
import {
  type Check,
  type GuardEnv,
  guardRequest,
  type RequestRun,
  type RunJob,
  refusalLines,
  repeatRefusal,
} from "../scripts/phone-repeat-request";
import { jobStarts, loadYamlFile, workflowValue } from "./helpers/releaseWorkflows";

// Fix 4 of the Dec 22 daily velocity review, the captain's pick "Repo rule: phone requests refuse a repeat whole
// request after a failure": a tmp/ branch's phone or Android request of no named parts is refused while the branch's
// newest such request failed in a check job (docs/testing.md, "A retry after a failed phone request").
// Fix 3 of the Dec 23 daily velocity review, the captain's pick "Repo rule: refuse a same-head whole phone request on
// any branch": on every branch but main, a whole request is refused when the branch's earlier request of the same
// inputs at the same version passed or failed in a check job.

type Step = {
  id?: string;
  if?: string;
  env?: Record<string, string>;
  run?: string;
};
type Workflow = {
  "run-name": string;
  jobs: Record<
    string,
    {
      steps: Step[];
      permissions?: Record<string, string>;
      if?: string;
      name?: string;
    }
  > & {
    "replace-older-request": {
      steps: (Step & { uses?: string; with?: Record<string, string> })[];
    };
  };
};
const workflows = {
  phone: loadYamlFile(".github/workflows/phone.yml") as Workflow,
  android: loadYamlFile(".github/workflows/android.yml") as Workflow,
};
const requestJob = (check: Check) => workflows[check].jobs.request!;
const PHONE_WHOLE = "phone · whole request";
const ANDROID_AFFECTED = "android · affected request";
const ANDROID_WHOLE = "android · whole request";

// A run as GitHub's run list gives it, its title what the workflow's run-name made of the request's inputs.
const run = (
  id: number,
  sha: string,
  display_title: string,
  conclusion: string | null,
): RequestRun => ({
  id,
  head_sha: sha,
  display_title,
  status: conclusion ? "completed" : "in_progress",
  conclusion,
});
const jobsOf = (table: Record<number, RunJob[]>) => async (id: number) => table[id] ?? [];
const job = (name: string, conclusion: string): RunJob => ({
  name,
  conclusion,
});

describe("a tmp/ branch's repeat whole phone request", () => {
  // tmp/check-phone-full-screen-cards's phone runs on Dec 22: run 1668 (51000583458) failed in one iPhone job, and the
  // affected requests 1670, 1671, 1673, 1676 and 1678 each repeated the whole selection at a repaired version and
  // failed; 1679 (51034670458) named parts.
  const runs = [
    run(51034670458, "05471b2524eac6b9811176b3eafa367dff690a25", "phone", "failure"),
    run(51031183460, "e47aa177c67cf3effff03f42f32a0dd654f0630d", AFFECTED_REQUEST_TITLE, "failure"),
    run(51027751439, "9606d3acbc74e497398b81db540fe8f9d23d51ed", AFFECTED_REQUEST_TITLE, "failure"),
    run(51011716519, "2fc85704af4c634e228d1499b9b149351c65f59d", AFFECTED_REQUEST_TITLE, "failure"),
    run(51008003324, "f0b04e23c46699d18a6c4fba43a766b08f583225", AFFECTED_REQUEST_TITLE, "failure"),
    run(51005194953, "aa81405f505e3e9001abd2cd8d3b62157e3da3cb", AFFECTED_REQUEST_TITLE, null),
    run(51000583458, "8a0b831252784ac5dc69a716976b952cded16444", AFFECTED_REQUEST_TITLE, "failure"),
  ];
  // Run 1668's jobs that did not end cancelled or skipped.
  const jobs1668 = [
    job("Manual request · Replace an older request of the same phone check", "success"),
    job("Manual request · Check phone check request", "success"),
    job("Manual request · Phone checks (job 10 of 12: iPhone)", "failure"),
  ];

  it("refuses run 1670, the first repeat, naming run 1668's failed job", async () => {
    const refusal = await repeatRefusal(
      "phone",
      runs,
      51005194953,
      jobsOf({ 51000583458: jobs1668 }),
    );
    expect(refusal?.run.id).toBe(51000583458);
    expect(refusal?.failed.map((one) => one.name)).toEqual([
      "Manual request · Phone checks (job 10 of 12: iPhone)",
    ]);
    const lines = refusalLines("phone", refusal!, "infinitary-labs/infinitary-apps").join(" ");
    expect(lines).toContain("run 51000583458 at 8a0b831252");
    expect(lines).toContain('{"parts":"<the failed part>","device":"<the device it failed on>"}');
    expect(lines).toContain(
      "POST /repos/infinitary-labs/infinitary-apps/actions/runs/51000583458/rerun-failed-jobs",
    );
  });

  it("reads a named-part run after the failure as no pass, so a later whole request is still refused", async () => {
    const later = run(
      51040000000,
      "05471b2524eac6b9811176b3eafa367dff690a25",
      AFFECTED_REQUEST_TITLE,
      null,
    );
    const refusal = await repeatRefusal(
      "phone",
      [later, ...runs],
      later.id,
      jobsOf({
        51031183460: [job("Manual request · Phone checks (job 3 of 14: iPad)", "failure")],
      }),
    );
    expect(refusal?.run.id).toBe(51031183460);
  });

  it("passes over a run refused in its request job, so the failure before it stays in force", async () => {
    const refused = run(
      51040000000,
      "05471b2524eac6b9811176b3eafa367dff690a25",
      PHONE_WHOLE,
      "failure",
    );
    const next = run(51040000001, "05471b2524eac6b9811176b3eafa367dff690a25", PHONE_WHOLE, null);
    const refusal = await repeatRefusal(
      "phone",
      [next, refused, ...runs],
      next.id,
      jobsOf({
        [refused.id]: [job("Manual request · Check phone check request", "failure")],
        51031183460: [job("Manual request · Phone checks (job 3 of 14: iPad)", "failure")],
      }),
    );
    expect(refusal?.run.id).toBe(51031183460);
  });

  it("lets a request through once the branch's newest whole request passed", async () => {
    // tmp/check-phone-draw-d608: 1665 (50971144134) failed, 1672 (51008148303) passed, and 1747 is the next request.
    const draw = [
      run(51155849842, "67986e109935f0fe2c8327b1cb3378135a977966", AFFECTED_REQUEST_TITLE, null),
      run(
        51008148303,
        "0d4829edd60cf170642f614d7d49ea962911da14",
        AFFECTED_REQUEST_TITLE,
        "success",
      ),
      run(
        50971144134,
        "300e6b52591c347e4315efd667c0f960c657619b",
        AFFECTED_REQUEST_TITLE,
        "failure",
      ),
    ];
    const failed1665 = {
      50971144134: [
        job("Manual request · Phone checks (job 2 of 11: iPhone, iPhone Duo)", "failure"),
      ],
    };
    expect(await repeatRefusal("phone", draw, 51155849842, jobsOf(failed1665))).toBeUndefined();
    expect((await repeatRefusal("phone", draw, 51008148303, jobsOf(failed1665)))?.run.id).toBe(
      50971144134,
    );
  });

  it("lets a request through on a branch whose only failures named parts", async () => {
    // tmp/check-phone-full-screen-diag's runs 1683 to 1699 all named parts.
    const diag = [
      run(51068097917, "e269bc0870cce7f2a06615562648ff33e43684c4", "phone", "success"),
      run(51065341751, "37193f334bd78f5e5e31a8171ea1cbcb9ee8d934", "phone", "failure"),
      run(51062110512, "32d89c24ee4bc06341c4bde8b537ac0f322b074e", "phone", "failure"),
    ];
    expect(await repeatRefusal("phone", diag, 51070000000, jobsOf({}))).toBeUndefined();
  });
});

describe("a tmp/ branch's repeat whole Android request", () => {
  // tmp/check-phone-full-screen-cards's Android runs: 2296 (51005199140) failed, 2299 (51009395637) was cancelled, and
  // 2300 (51011721908) repeated the affected request.
  const runs = [
    run(51011721908, "2fc85704af4c634e228d1499b9b149351c65f59d", ANDROID_AFFECTED, null),
    run(51009395637, "bd852b10138399a46750bf2223de0d67fd902407", ANDROID_AFFECTED, "cancelled"),
    run(51005199140, "aa81405f505e3e9001abd2cd8d3b62157e3da3cb", ANDROID_AFFECTED, "failure"),
  ];
  const jobs2296 = [
    job("Manual request · Choose the Android journeys (Linux)", "success"),
    job("Manual request · Android build, JVM tests and pictures (Linux)", "failure"),
    ...[5, 6, 9, 2, 11].map((n) =>
      job(`Manual request · Android journeys (emulator; job ${n}/22)`, "failure"),
    ),
    job("Manual request · Android journeys (emulator; job 17/22)", "success"),
  ];

  it("passes over the cancelled run and refuses 2300, naming the first four failed jobs and how many more", async () => {
    const refusal = await repeatRefusal(
      "android",
      runs,
      51011721908,
      jobsOf({ 51005199140: jobs2296 }),
    );
    expect(refusal?.run.id).toBe(51005199140);
    expect(refusal?.failed).toHaveLength(6);
    const lines = refusalLines("android", refusal!, "infinitary-labs/infinitary-apps");
    expect(lines[0]).toBe(
      "This tmp/ branch's last whole android request, run 51005199140 at aa81405f50, failed in: " +
        "Manual request · Android build, JVM tests and pictures (Linux); Manual request · Android journeys (emulator; job 5/22); " +
        "Manual request · Android journeys (emulator; job 6/22); Manual request · Android journeys (emulator; job 9/22); " +
        "and 2 more jobs.",
    );
    expect(lines[1]).toContain('{"parts":"<the failed part>"}');
    expect(lines[1]).not.toContain("device");
  });

  it("reads a phone run's title as no Android request", async () => {
    const mixed = [
      run(
        51005194953,
        "aa81405f505e3e9001abd2cd8d3b62157e3da3cb",
        AFFECTED_REQUEST_TITLE,
        "failure",
      ),
    ];
    expect(await repeatRefusal("android", mixed, 51011721908, jobsOf({}))).toBeUndefined();
  });
});

describe("a same-head repeat of a whole phone request on any branch", () => {
  const BRANCH = "inf/app-change-cards-read-nearly-full-screen-on-the-a072";
  // That task branch's phone requests as GitHub listed them on Dec 23: affected request 51214190918 failed at
  // 850bddfd85 after 5.7 hours, and 51268465521 repeated it at the same version, holding phone Macs for another 2.6
  // hours; 51268469547 named the failed part at that version beside it and passed.
  const runs = [
    run(51363873509, "431a3fb233c2e026a8c6f67251a727aa7cd5d88f", AFFECTED_REQUEST_TITLE, "failure"),
    run(51324578039, "6d9d1798829731cbe84219cb277998b7ab2c2361", AFFECTED_REQUEST_TITLE, "failure"),
    run(51298875071, "0c3ecaf6490fbf71e27e686cd9ca8cc026b2424b", AFFECTED_REQUEST_TITLE, "failure"),
    run(
      51296754633,
      "1f2d5f8a90d00cb23a978128efd566b2819069f0",
      AFFECTED_REQUEST_TITLE,
      "cancelled",
    ),
    run(51268469547, "850bddfd85b0a7b31fe5aaccb08c45a019729be2", "phone", "success"),
    run(51268465521, "850bddfd85b0a7b31fe5aaccb08c45a019729be2", AFFECTED_REQUEST_TITLE, "failure"),
    run(51214190918, "850bddfd85b0a7b31fe5aaccb08c45a019729be2", AFFECTED_REQUEST_TITLE, "failure"),
    run(
      51210333082,
      "8ea4834c646d38b673ca3f292685026bbb1b7c45",
      AFFECTED_REQUEST_TITLE,
      "cancelled",
    ),
    run(
      51169742867,
      "728deb266cd1f75b4c5b907e1b30d119ca23cf4d",
      AFFECTED_REQUEST_TITLE,
      "cancelled",
    ),
    run(
      51155942898,
      "da019aa5ccff78b9b270389564f703fe4eb29f18",
      AFFECTED_REQUEST_TITLE,
      "cancelled",
    ),
    run(51125764902, "375e8af54c1aac3e997e99127641ae15fda8cef4", AFFECTED_REQUEST_TITLE, "failure"),
    run(
      51105902828,
      "396b8ced0bf1fa2c3a566d5123c5a638a4705d43",
      AFFECTED_REQUEST_TITLE,
      "cancelled",
    ),
  ];
  // The inputs each run's replace-older-request job saved in its mark artifact, and the mark GitHub kept them under.
  const affected = {
    affected: true,
    base: "origin/main",
    starve: false,
    waits: false,
    tools: false,
    perf: false,
    recording: false,
    guest_observer: false,
    site_visit: false,
  };
  const joinRead = { ...affected, affected: false, parts: "join-read" };
  const AFFECTED_MARK =
    "phone-request-b6017e35e0b8b9cbe1aff21223d56a01b05005ac17474d74e705ab4a84ab5dd8";
  const JOIN_READ_MARK =
    "phone-request-0d116855731ef59224b3595a963d974d30f76c07436c9c4ea46d0df002fbf79d";
  // GitHub's artifacts under each mark, by the run that uploaded them.
  const marks: Record<string, number[]> = {
    [AFFECTED_MARK]: [
      51363873509, 51324578039, 51298875071, 51296754633, 51268465521, 51214190918, 51210333082,
      51169742867, 51155942898, 51105902828,
    ],
    [JOIN_READ_MARK]: [51268469547],
  };
  const jobs: Record<number, RunJob[]> = {
    51214190918: [
      job("Manual request · Replace an older request of the same phone check", "success"),
      job("Manual request · Check phone check request", "success"),
      job("Manual request · Phone checks (job 4 of 14: iPad)", "cancelled"),
      job("Manual request · Phone checks (job 6 of 14: iPhone)", "failure"),
      job("Manual request · Phone checks (job 11 of 14: iPhone)", "cancelled"),
    ],
    51268465521: [
      job("Manual request · Check phone check request", "success"),
      job("Manual request · Phone checks (job 9 of 14: iPhone)", "success"),
      job("Manual request · Phone checks (job 4 of 14: iPad)", "failure"),
    ],
  };

  /** GitHub's answers to the guard's reads, each path it read recorded. */
  const github = (listed: RequestRun[], byMark = marks, jobTable = jobs) => {
    const paths: string[] = [];
    const read = async <T>(path: string): Promise<T> => {
      paths.push(path);
      const url = new URL(path, "https://api.github.com");
      if (url.pathname.endsWith("/runs")) return { workflow_runs: listed } as T;
      if (url.pathname === "/actions/artifacts")
        return {
          artifacts: (byMark[url.searchParams.get("name") ?? ""] ?? []).map((id) => ({
            workflow_run: { id },
          })),
        } as T;
      const jobsOf = /^\/actions\/runs\/(\d+)\/jobs$/.exec(url.pathname);
      if (jobsOf) return { jobs: jobTable[Number(jobsOf[1])] ?? [] } as T;
      throw new Error(`no recorded answer for ${path}`);
    };
    return { read, paths };
  };
  const envOf = (
    runId: number,
    sha: string,
    inputs: Record<string, unknown>,
    branch = BRANCH,
  ): GuardEnv => ({
    BRANCH: branch,
    GITHUB_REF: `refs/heads/${branch}`,
    GITHUB_SHA: sha,
    GITHUB_RUN_ID: String(runId),
    SELECTION: JSON.stringify(inputs),
    LEAVE_OUT: "task reason priority",
  });

  it("names a request by the mark its replace job uploaded, task and reason left out", () => {
    const ref = `refs/heads/${BRANCH}`;
    expect(requestMark("phone", ref, affected, "task reason")).toBe(AFFECTED_MARK);
    expect(requestMark("phone", ref, joinRead, "task reason")).toBe(JOIN_READ_MARK);
    expect(
      requestMark("phone", ref, { ...affected, task: "INF-1", reason: "again" }, "task reason"),
    ).toBe(AFFECTED_MARK);
  });

  it("refuses 51268465521 on a task branch, naming 51214190918's failed job and its rerun", async () => {
    const { read } = github(runs);
    const refusal = await guardRequest(
      "phone",
      envOf(51268465521, "850bddfd85b0a7b31fe5aaccb08c45a019729be2", affected),
      read,
    );
    expect(refusal?.rule).toBe("same-head");
    expect(refusal?.run.id).toBe(51214190918);
    expect(refusal?.failed.map((one) => one.name)).toEqual([
      "Manual request · Phone checks (job 6 of 14: iPhone)",
    ]);
    const lines = refusalLines("phone", refusal!, "infinitary-labs/infinitary-apps").join(" ");
    expect(lines).toContain(
      "run 51214190918 already checked 850bddfd85 with the same inputs and failed in: Manual request · Phone checks (job 6 of 14: iPhone).",
    );
    expect(lines).toContain(
      "POST /repos/infinitary-labs/infinitary-apps/actions/runs/51214190918/rerun-failed-jobs",
    );
    expect(lines).toContain('{"parts":"<the failed part>","device":"<the device it failed on>"}');
  });

  it("lets the named-part request 51268469547 at the same version run", async () => {
    const { read } = github(runs);
    expect(
      await guardRequest(
        "phone",
        envOf(51268469547, "850bddfd85b0a7b31fe5aaccb08c45a019729be2", joinRead),
        read,
      ),
    ).toBeUndefined();
  });

  it("lets 51298875071 at a new version run on a task branch, after a failure, without reading marks", async () => {
    const { read, paths } = github(runs);
    expect(
      await guardRequest(
        "phone",
        envOf(51298875071, "0c3ecaf6490fbf71e27e686cd9ca8cc026b2424b", affected),
        read,
      ),
    ).toBeUndefined();
    expect(paths.some((path) => path.startsWith("/actions/artifacts"))).toBe(false);
  });

  it("passes over a cancelled request at the same version", async () => {
    // 51296754633 was cancelled at 1f2d5f8a90; a repeat there is the first decided request of that version.
    const repeat = run(
      51296800000,
      "1f2d5f8a90d00cb23a978128efd566b2819069f0",
      AFFECTED_REQUEST_TITLE,
      null,
    );
    const { read } = github([repeat, ...runs], {
      ...marks,
      [AFFECTED_MARK]: [...marks[AFFECTED_MARK]!, repeat.id],
    });
    expect(
      await guardRequest("phone", envOf(repeat.id, repeat.head_sha, affected), read),
    ).toBeUndefined();
  });

  it("refuses a repeat of a request that passed at the same version, naming the pass as the proof", async () => {
    // tmp/check-phone-draw-d608's affected request 1672 (51008148303) passed at 0d4829edd6.
    const branch = "tmp/check-phone-draw-d608";
    const passed = run(
      51008148303,
      "0d4829edd60cf170642f614d7d49ea962911da14",
      AFFECTED_REQUEST_TITLE,
      "success",
    );
    const repeat = run(51008200000, passed.head_sha, AFFECTED_REQUEST_TITLE, null);
    const mark = requestMark("phone", `refs/heads/${branch}`, affected, "task reason");
    const { read } = github([repeat, passed], {
      [mark]: [passed.id, repeat.id],
    });
    const refusal = await guardRequest(
      "phone",
      envOf(repeat.id, repeat.head_sha, affected, branch),
      read,
    );
    expect(refusal).toMatchObject({
      rule: "same-head",
      run: { id: passed.id },
      failed: [],
    });
    expect(refusalLines("phone", refusal!, "infinitary-labs/infinitary-apps")[0]).toBe(
      "This branch's whole phone request run 51008148303 already passed 0d4829edd6 with the same inputs, so it is this version's proof and nothing runs again.",
    );
  });

  it("keeps the tmp/ rule on a tmp/ branch: a whole request at a new version after a failure is refused", async () => {
    // tmp/check-phone-full-screen-cards: 1668 (51000583458) failed at 8a0b831252, and 1670 (51005194953) asked again at
    // a repaired version.
    const branch = "tmp/check-phone-full-screen-cards";
    const failed = run(
      51000583458,
      "8a0b831252784ac5dc69a716976b952cded16444",
      AFFECTED_REQUEST_TITLE,
      "failure",
    );
    const next = run(
      51005194953,
      "aa81405f505e3e9001abd2cd8d3b62157e3da3cb",
      AFFECTED_REQUEST_TITLE,
      null,
    );
    const { read } = github(
      [next, failed],
      {},
      {
        [failed.id]: [job("Manual request · Phone checks (job 10 of 12: iPhone)", "failure")],
      },
    );
    const refusal = await guardRequest(
      "phone",
      envOf(next.id, next.head_sha, affected, branch),
      read,
    );
    expect(refusal).toMatchObject({
      rule: "tmp-failure",
      run: { id: failed.id },
    });
  });
});

describe("the titles and the guard step in phone.yml and android.yml", () => {
  const title = (check: Check, inputs: Record<string, unknown>) => {
    const defaults =
      check === "phone"
        ? {
            parts: "",
            device: "",
            evidence_run: "",
            waits: false,
            tools: false,
            affected: false,
          }
        : { parts: "", affected: false, journeys: true };
    return workflowValue(workflows[check]["run-name"], {
      github: { event_name: "workflow_dispatch" },
      inputs: { ...defaults, ...inputs },
    });
  };
  const guard = (check: Check) =>
    requestJob(check).steps.find((step) => step.id === "repeat-guard")!;
  const runsGuard = (check: Check, ref: string, inputs: Record<string, unknown>) =>
    jobStarts(
      guard(check).if ?? "",
      { github: { event_name: "workflow_dispatch", ref }, inputs },
      {
        success: true,
        failure: false,
        always: true,
        cancelled: false,
      },
    );

  it("titles every phone request of no named parts as a whole request the guard reads", () => {
    expect(title("phone", { affected: true })).toBe(AFFECTED_REQUEST_TITLE);
    expect(title("phone", {})).toBe(PHONE_WHOLE);
    expect(title("phone", { affected: true, device: "iphone" })).toBe(PHONE_WHOLE);
    for (const inputs of [
      { parts: "cards" },
      { waits: true },
      { tools: true },
      { evidence_run: "51005194953" },
    ])
      expect(title("phone", inputs), JSON.stringify(inputs)).toBe("phone");
  });

  it("titles every Android request of no named parts that runs journeys as a whole request", () => {
    expect(title("android", { affected: true })).toBe(ANDROID_AFFECTED);
    expect(title("android", {})).toBe(ANDROID_WHOLE);
    for (const inputs of [
      { parts: "cards" },
      { parts: "play-listing" },
      { journeys: false },
      { affected: true, journeys: false },
    ])
      expect(title("android", inputs), JSON.stringify(inputs)).toBe("android");
  });

  it("runs the guard for a request of no named parts on every branch but main", () => {
    for (const check of ["phone", "android"] as const) {
      for (const ref of [
        "refs/heads/tmp/check-phone-full-screen-cards",
        "refs/heads/inf/app-change-cards-read-nearly-full-screen-on-the-a072",
      ]) {
        expect(runsGuard(check, ref, { affected: true, parts: "" }), `${check} ${ref}`).toBe(true);
        expect(runsGuard(check, ref, { parts: "" }), `${check} ${ref}`).toBe(true);
        expect(runsGuard(check, ref, { affected: true, parts: "cards" }), `${check} ${ref}`).toBe(
          false,
        );
      }
      expect(runsGuard(check, "refs/heads/main", { parts: "" }), check).toBe(false);
      expect(guard(check).env).toMatchObject({ CHECK: check });
    }
    for (const inputs of [{ waits: true }, { tools: true }, { evidence_run: "51005194953" }])
      expect(
        runsGuard("phone", "refs/heads/tmp/a", { parts: "", ...inputs }),
        JSON.stringify(inputs),
      ).toBe(false);
  });

  it("names the request by the inputs the replace-older-request job marks it with", () => {
    for (const check of ["phone", "android"] as const) {
      const replace = workflows[check].jobs["replace-older-request"].steps.find(
        (step) => step.uses === "./.github/actions/replace-older-request",
      )!;
      expect(guard(check).env?.SELECTION, check).toBe(replace.with?.selection);
      expect(guard(check).env?.LEAVE_OUT ?? "", check).toBe(replace.with?.["leave-out"] ?? "");
    }
  });

  it("guards before the chooser, with a token that may read the branch's runs", () => {
    for (const check of ["phone", "android"] as const) {
      const steps = requestJob(check).steps;
      const chooser = steps.findIndex(
        (step) => step.id === (check === "phone" ? "request-select" : "choose"),
      );
      expect(steps.indexOf(guard(check))).toBeLessThan(chooser);
      expect(requestJob(check).permissions).toMatchObject({ actions: "read" });
    }
  });
});
