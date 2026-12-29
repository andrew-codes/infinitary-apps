import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  androidStableOrder,
  contractOf,
  GITHUB_PATIENCE,
  handedPlayReleases,
  handPlayReleases,
  PLAY_INTERNAL_JOB,
  type PlayRelease,
  phoneChanges,
  phoneRuns,
  playInternalBuilds,
  playJob,
  playLiveBuilds,
  readGitHub,
  readPlayReleases,
  storeRelease,
  testFlightBuilds,
} from "../scripts/phone-order.ts";
import type { AppleRead } from "../scripts/phone-release.ts";
import { contractAccess } from "../src/shared/contractFeatures.ts";
import { PROTOCOL_VERSION, VIEW_FLOOR } from "../src/shared/protocolVersion.ts";
import { runJobNames } from "./helpers/ciJobNames";
import { jobStarts, loadYamlFile, workflowString } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

/**
 * INF-1649, the captain's words: "alpha desktop builds wait for phone build is on
 * testflight. stable desktop releases wait for phone builds are live in app store
 * (which we haven't done yet, so enforce this only once the first ios app release
 * is live in app store)".
 */
describe("the release order between the phone and the desktop app", () => {
  it("reads a commit's contract and floor, and a commit from before the floor as strict", () => {
    const today = readFileSync("src/shared/protocolVersion.ts", "utf8");
    expect(contractOf(today)).toEqual({
      major: Number(PROTOCOL_VERSION.split(".")[0]),
      floor: VIEW_FLOOR,
    });
    const beforeFloor = today.replace(/export const VIEW_FLOOR = \d+;/, "");
    expect(contractOf(beforeFloor).floor).toBeNull();
  });

  it("waits for exactly the phone builds the connection would answer in full", () => {
    for (let phone = 9; phone <= 14; phone++)
      for (let desktop = 9; desktop <= 14; desktop++)
        for (const phoneFloor of [null, 9, 11, 12, 13])
          for (const desktopFloor of [null, 9, 11, 12, 13]) {
            if (phoneFloor !== null && phoneFloor > phone) continue;
            if (desktopFloor !== null && desktopFloor > desktop) continue;
            // A desktop from before the floor (INF-1649 review R1) applied the
            // strict rule to every view: contractAccess with no view.
            const access =
              desktopFloor === null
                ? contractAccess(`${phone}.0.0`, `${desktop}.0.0`)
                : contractAccess(`${phone}.0.0`, `${desktop}.0.0`, {
                    ...(phoneFloor === null ? {} : { clientFloor: phoneFloor }),
                    homeFloor: desktopFloor,
                  });
            expect(
              phoneChanges(
                { major: phone, floor: phoneFloor },
                { major: desktop, floor: desktopFloor },
              ),
              `phone ${phone}/${phoneFloor} on desktop ${desktop}/${desktopFloor}`,
            ).toBe(access === "full");
          }
  });

  // ios-release.yml's runs as GitHub lists them, newest first.
  const run = (id: number, run_number: number, head_sha: string, display_title: string) => ({
    id,
    run_number,
    head_sha,
    display_title,
    status: "completed",
    conclusion: "success",
  });
  const runs = [
    run(40500000000, 7, "a".repeat(40), "Infinitary 0.6.0 — check build 6.1"),
    run(40423353350, 6, "8b6c1af32".padEnd(40, "0"), "Infinitary 0.5.0 — TestFlight"),
    run(40222788969, 5, "02123128a".padEnd(40, "0"), "Infinitary 0.4.0 — TestFlight"),
  ];

  it("counts a build on TestFlight once Apple confirmed it, by its own run or a later check", async () => {
    const availability = new Map([
      [40500000000, "success"],
      [40423353350, "failure"],
      [40222788969, "success"],
    ]);
    const builds = await testFlightBuilds(runs, async (one) => [
      { name: "resolve", status: "completed", conclusion: "success" },
      { name: "availability", status: "completed", conclusion: availability.get(one.id) ?? null },
    ]);
    expect(builds).toEqual([
      { build: "6.1", source: "8b6c1af32".padEnd(40, "0") },
      { build: "5.1", source: "02123128a".padEnd(40, "0") },
    ]);
  });

  // INF-2413: runs after the trigger-first rename name the job as ios-release.yml
  // does for each request (docs/testing.md, "CI job names").
  it("counts a build whose availability job is named trigger first, by its own run or a later check", async () => {
    const named = (check_build: string) =>
      runJobNames("ios-release.yml", {
        github: { event_name: "workflow_dispatch" },
        inputs: { version: "0.6.0", check_build },
        needs: {
          resolve: { result: "success", outputs: { mode: check_build ? "status" : "release" } },
          testflight: { result: "success" },
        },
      }).find((name) => name.endsWith("Confirm TestFlight availability")) as string;
    expect(named("")).toBe("Requested TestFlight · Confirm TestFlight availability");
    expect(named("6.1")).toBe("Requested TestFlight status · Confirm TestFlight availability");
    const builds = await testFlightBuilds(runs, async (one) => [
      {
        name: named(one.display_title.includes("check build") ? "6.1" : ""),
        status: "completed",
        conclusion: one.id === 40423353350 ? "failure" : "success",
      },
    ]);
    expect(builds).toEqual([
      { build: "6.1", source: "8b6c1af32".padEnd(40, "0") },
      { build: "5.1", source: "02123128a".padEnd(40, "0") },
    ]);
  });

  // INF-1784: the run's external testing job goes on after availability passed,
  // for ten minutes or more while Apple prepares the build for outside testers.
  it("counts a build whose availability job passed while its run still adds it to external testing", async () => {
    const running = (id: number, run_number: number, head_sha: string) => ({
      ...run(id, run_number, head_sha, "Infinitary 0.7.0 — TestFlight"),
      status: "in_progress",
      conclusion: null,
    });
    const confirmed = running(40700000000, 9, "e".repeat(40));
    const confirming = running(40800000000, 10, "f".repeat(40));
    const builds = await testFlightBuilds([confirming, confirmed], async (one) =>
      one.id === confirmed.id
        ? [
            {
              name: "Requested TestFlight · Confirm TestFlight availability",
              status: "completed",
              conclusion: "success",
            },
            {
              name: "Requested TestFlight · Add the build to external testing",
              status: "in_progress",
              conclusion: null,
            },
          ]
        : [
            {
              name: "Requested TestFlight · Confirm TestFlight availability",
              status: "in_progress",
              conclusion: null,
            },
          ],
    );
    expect(builds).toEqual([{ build: "9.1", source: "e".repeat(40) }]);
  });

  it("reads every page of runs, so a check of a build whose run is on a later page still counts", async () => {
    // INF-1649 review R6: GitHub answers at most 100 runs a page.
    const older = run(40000000000, 1, "c".repeat(40), "Infinitary 0.1.0 — TestFlight");
    const pages = [runs, [older]];
    const read: number[] = [];
    const all = await phoneRuns(async (page) => {
      read.push(page);
      return { total_count: runs.length + 1, workflow_runs: pages[page - 1] ?? [] };
    });
    expect(read).toEqual([1, 2]);
    const checkOfOlder = run(40600000000, 8, "d".repeat(40), "Infinitary 0.6.0 — check build 1.2");
    const builds = await testFlightBuilds([checkOfOlder, ...all], async (one) => [
      {
        name: "availability",
        status: "completed",
        conclusion: one.id === 40600000000 ? "success" : "failure",
      },
    ]);
    expect(builds).toEqual([{ build: "1.2", source: "c".repeat(40) }]);
  });

  // INF-4061: alpha run 43384480422 failed when GitHub answered one 502 to this
  // read of an old phone run's jobs, though a build that fit was on TestFlight.
  it("waits out GitHub not answering a read, and fails at once on an answer about what was read", async () => {
    const path =
      "/repos/infinitary-labs/infinitary/actions/runs/42099484998/jobs?filter=latest&per_page=100";
    const jobs = {
      total_count: 1,
      jobs: [
        {
          name: "Requested TestFlight · Confirm TestFlight availability",
          status: "completed",
          conclusion: "success",
        },
      ],
    };
    // GitHub's answers in turn, the last one repeated.
    const reader = (first: () => Response, ...then: Array<() => Response>) => {
      let clock = 0;
      const asked: string[] = [];
      const waits: string[] = [];
      const options = {
        request: (async (url: string | URL | Request) => {
          asked.push(String(url));
          return ([first, ...then][Math.min(asked.length - 1, then.length)] ?? first)();
        }) as typeof fetch,
        pause: async (ms: number) => {
          clock += ms;
        },
        now: () => clock,
        log: (line: string) => waits.push(line),
      };
      return { read: () => readGitHub(path, "token", options), asked, waits };
    };

    const lost = () => {
      throw new TypeError("fetch failed");
    };
    const blip = reader(
      () => new Response("Server Error", { status: 502 }),
      lost,
      () => Response.json(jobs),
    );
    await expect(blip.read()).resolves.toEqual(jobs);
    expect(blip.asked).toEqual(Array(3).fill(`https://api.github.com${path}`));
    expect(blip.waits).toEqual([
      `GitHub gave HTTP 502 for ${path} after 0s; it is not answering, so the read is tried again in ${GITHUB_PATIENCE.pauseMs / 1000}s.`,
      `GitHub gave no answer (fetch failed) for ${path} after ${GITHUB_PATIENCE.pauseMs / 1000}s; it is not answering, so the read is tried again in ${GITHUB_PATIENCE.pauseMs / 1000}s.`,
    ]);

    for (const status of [401, 403, 404]) {
      const refused = reader(() => new Response("{}", { status }));
      await expect(refused.read()).rejects.toThrow(`GitHub answered ${status} for ${path}.`);
      expect(refused.asked).toHaveLength(1);
    }
    const garbled = reader(() => new Response("<html>"));
    await expect(garbled.read()).rejects.toThrow(`GitHub's answer for ${path} is not JSON.`);
    expect(garbled.asked).toHaveLength(1);

    const down = reader(() => new Response("Service Unavailable", { status: 503 }));
    const patience = GITHUB_PATIENCE.patienceMs / 1000;
    await expect(down.read()).rejects.toThrow(
      `GitHub still gave HTTP 503 for ${path} after ${patience}s of waiting; it is not answering, so the phone builds are unread.`,
    );
    expect(down.asked).toHaveLength(GITHUB_PATIENCE.patienceMs / GITHUB_PATIENCE.pauseMs + 1);
  });

  // The captain's "enforce this only once the first ios app release is live in app store" and,
  // on review R7, "Once the app has been released, stable releases always need a compatible live phone version".
  it("waits for no phone until a version was released in the App Store, then for a live build even after one is withdrawn", async () => {
    const apple =
      (versions: unknown[], included: unknown[] = []): AppleRead =>
      async () =>
        ({ data: versions, included }) as Awaited<ReturnType<AppleRead>>;
    const inReview = {
      id: "v1",
      type: "appStoreVersions",
      attributes: { appStoreState: "WAITING_FOR_REVIEW", appVersionState: "WAITING_FOR_REVIEW" },
      relationships: { build: { data: { id: "b6", type: "builds" } } },
    };
    expect(await storeRelease(apple([inReview]), "app")).toEqual({ released: false, live: null });
    const live = {
      ...inReview,
      attributes: { appStoreState: "READY_FOR_SALE", appVersionState: "READY_FOR_DISTRIBUTION" },
    };
    const build = { id: "b6", type: "builds", attributes: { version: "6.1" } };
    expect(await storeRelease(apple([live], [build]), "app")).toEqual({
      released: true,
      live: "6.1",
    });
    await expect(storeRelease(apple([live]), "app")).rejects.toThrow("without its build");
    // Withdrawn from sale with no other version live: released, so a stable still waits.
    for (const removed of [
      "DEVELOPER_REMOVED_FROM_SALE",
      "REMOVED_FROM_SALE",
      "REPLACED_WITH_NEW_VERSION",
    ]) {
      const gone = {
        ...inReview,
        attributes: { appStoreState: removed, appVersionState: removed },
      };
      expect(await storeRelease(apple([inReview, gone]), "app")).toEqual({
        released: true,
        live: null,
      });
    }
  });

  // Part android-release of the approved Android plan: a view-breaking desktop release waits for the Android build as
  // well as the iPhone's (docs/alpha.md, "The phone goes first"), read from android-release.yml's runs.
  describe("the Android app", () => {
    const names = (inputs: Record<string, unknown>, mode: string) =>
      runJobNames("android-release.yml", {
        github: { event_name: "workflow_dispatch" },
        inputs,
        needs: {
          resolve: { result: "success", outputs: { mode } },
          lane: { result: "success" },
          bundle: { result: "success" },
          launch: { result: "success" },
          upload: { result: "success" },
          internal: { result: "success" },
        },
      });
    const internalJob = names({ version: "0.1.0", move: "none" }, "upload").find((name) =>
      name.endsWith(PLAY_INTERNAL_JOB),
    ) as string;
    const moveJob = names({ version: "0.1.0", move: "production", build: "3" }, "production").find(
      (name) => name.endsWith("Publish the listing and move the build"),
    ) as string;
    // android-release.yml's runs as GitHub lists them, newest first, titled by its run-name.
    const androidRuns = [
      run(
        42100000005,
        5,
        "c".repeat(40),
        "Infinitary for Android 0.1.1 — move build 3 to production",
      ),
      run(42100000004, 4, "d".repeat(40), "Infinitary for Android 0.1.1 — internal track"),
      run(42100000003, 3, "e".repeat(40), "Infinitary for Android 0.1.0 — internal track"),
      run(42100000002, 2, "f".repeat(40), "Infinitary for Android 0.1.0 — build for a hand upload"),
    ];
    // An upload run shows the internal job and a move run the move job; a hand upload's run shows neither.
    const jobs = (passedIds: number[]) => async (one: { id: number; display_title: string }) => {
      const conclusion = passedIds.includes(one.id) ? "success" : "failure";
      if (one.display_title.endsWith("internal track"))
        return [{ name: internalJob, status: "completed", conclusion }];
      if (one.display_title.includes("move build"))
        return [{ name: moveJob, status: "completed", conclusion }];
      return [];
    };

    it("names the job it reads as android-release.yml names it", () => {
      expect(internalJob).toBe(
        "Requested Play upload · Confirm the build on Play's internal track",
      );
    });

    it("counts a build on the internal track only once its upload run confirmed it there", async () => {
      const builds = await playInternalBuilds(
        androidRuns,
        jobs([42100000005, 42100000003, 42100000002]),
      );
      expect(builds).toEqual([{ build: "3", source: "e".repeat(40) }]);
      expect(await playInternalBuilds(androidRuns, jobs([]))).toEqual([]);
    });

    // Formal verification, a bounded check: every list of up to four runs, each an upload, a hand upload or a move
    // whose job passed or failed, run on playInternalBuilds itself. The rule, from docs/alpha.md: the Android builds an
    // alpha may count are exactly the upload runs whose internal track job passed, newest first.
    it("counts exactly the upload runs whose internal track job passed, for every list of up to four runs", async () => {
      const kinds = [
        "internal track",
        "build for a hand upload",
        "move build 1 to closed",
      ] as const;
      let cases = 0;
      for (let length = 0; length <= 4; length++) {
        const total = (kinds.length * 2) ** length;
        for (let index = 0; index < total; index++) {
          const listed = Array.from({ length }, (_, at) => {
            const pick = Math.floor(index / (kinds.length * 2) ** at) % (kinds.length * 2);
            const number = length - at;
            return {
              ...run(
                42200000000 + number,
                number,
                String(number).repeat(40),
                `Infinitary for Android 0.1.0 — ${kinds[pick >> 1]}`,
              ),
              passed: (pick & 1) === 1,
            };
          });
          const passedIds = listed.filter((each) => each.passed).map((each) => each.id);
          const builds = await playInternalBuilds(listed, jobs(passedIds));
          const expected = listed
            .filter((each) => each.display_title.endsWith("internal track") && each.passed)
            .map((each) => ({ build: String(each.run_number), source: each.head_sha }));
          expect(
            builds,
            JSON.stringify(listed.map((each) => [each.display_title, each.passed])),
          ).toEqual(expected);
          cases++;
        }
      }
      expect(cases).toBe(1 + 6 + 36 + 216 + 1296);
    });

    // A stable reads Play's production track itself, so a build moved there in Play Console counts like one the
    // workflow moved. Each release as Play lists it (applications.tracks.releases.list), in the shape Play
    // answered for the closed track: {"releaseName": "17 (0.2.2)", "activeArtifacts": [{"versionCode": 17}],
    // "releaseLifecycleState": "RELEASE_LIFECYCLE_STATE_PUBLISHED", "track": "alpha"}.
    const release = (name: string, codes: number[], state: string): PlayRelease => ({
      releaseName: name,
      activeArtifacts: codes.map((versionCode) => ({ versionCode })),
      releaseLifecycleState: state,
      track: "production",
    });

    it("reads every build Play published on production, with its upload run's commit", () => {
      const rollout = [
        release("4 (0.1.1)", [4], "RELEASE_LIFECYCLE_STATE_PUBLISHED"),
        release("3 (0.1.0)", [3], "RELEASE_LIFECYCLE_STATE_PUBLISHED"),
      ];
      expect(playLiveBuilds(rollout, androidRuns)).toEqual([
        { build: "4", source: "d".repeat(40) },
        { build: "3", source: "e".repeat(40) },
      ]);
      for (const state of [
        "RELEASE_LIFECYCLE_STATE_DRAFT",
        "RELEASE_LIFECYCLE_STATE_NOT_SENT_FOR_REVIEW",
        "RELEASE_LIFECYCLE_STATE_IN_REVIEW",
        "RELEASE_LIFECYCLE_STATE_APPROVED_NOT_PUBLISHED",
        "RELEASE_LIFECYCLE_STATE_NOT_APPROVED",
      ])
        expect(playLiveBuilds([release("4 (0.1.1)", [4], state)], androidRuns), state).toEqual([]);
      // Run 5 moved build 3, so a version code 5 names no upload run, and neither does one past every run.
      expect(
        playLiveBuilds(
          [release("9 (0.2.0)", [9, 5], "RELEASE_LIFECYCLE_STATE_PUBLISHED")],
          androidRuns,
        ),
      ).toEqual([
        { build: "9", source: null },
        { build: "5", source: null },
      ]);
    });

    it("says what a stable waits for on Android, naming the build Play published", () => {
      const fits = (source: string) => source === "d".repeat(40);
      const published = (codes: number[]) => [
        release("0.1.1", codes, "RELEASE_LIFECYCLE_STATE_PUBLISHED"),
      ];
      expect(androidStableOrder([], androidRuns, fits, 7)).toEqual({
        waits: false,
        line: "Play's production track publishes no Android build yet, so this stable waits for no Android build.",
      });
      expect(androidStableOrder(published([4]), androidRuns, fits, 7)).toEqual({
        waits: false,
        line: "The Android build 4 published on Play's production track keeps changing things on contract 7.",
      });
      expect(androidStableOrder(published([4, 3]), androidRuns, () => true, 7)).toEqual({
        waits: false,
        line: "The Android builds 4 and 3 published on Play's production track keep changing things on contract 7.",
      });
      expect(androidStableOrder(published([4, 3]), androidRuns, fits, 7)).toEqual({
        waits: true,
        line: "the Android build 3 published on Play's production track does not change things on contract 7. Publish an Android build that does to production and complete its rollout before this stable.",
      });
      expect(androidStableOrder(published([9]), androidRuns, fits, 7)).toEqual({
        waits: true,
        line: "the Android build 9 published on Play's production track has no android-release.yml upload run to read its contract from.",
      });
    });

    // Play answered the app's production track, which lists no release yet, with HTTP 204, content type
    // application/json and no body, and its closed track with the list below.
    it("reads a track's releases from Play, an empty track included, waiting out Play not answering", async () => {
      const path = "/tracks/production/releases";
      const listed = {
        releases: [release("17 (0.2.2)", [17], "RELEASE_LIFECYCLE_STATE_PUBLISHED")],
      };
      const reader = (...answers: Array<() => Response>) => {
        let clock = 0;
        const asked: Array<[string, unknown]> = [];
        const waits: string[] = [];
        const options = {
          request: (async (url: string | URL | Request, init?: RequestInit) => {
            asked.push([String(url), init?.headers]);
            return (answers[Math.min(asked.length - 1, answers.length - 1)] as () => Response)();
          }) as typeof fetch,
          pause: async (ms: number) => {
            clock += ms;
          },
          now: () => clock,
          log: (line: string) => waits.push(line),
        };
        return { read: () => readPlayReleases("token", "production", options), asked, waits };
      };

      const empty = reader(
        () =>
          new Response(null, {
            status: 204,
            headers: { "content-type": "application/json; charset=UTF-8" },
          }),
      );
      await expect(empty.read()).resolves.toEqual([]);
      expect(empty.asked).toEqual([
        [
          "https://androidpublisher.googleapis.com/androidpublisher/v3/applications/com.getinfinitary.app/tracks/production/releases",
          { authorization: "Bearer token" },
        ],
      ]);

      const blip = reader(
        () => new Response("Service Unavailable", { status: 503 }),
        () => Response.json(listed),
      );
      await expect(blip.read()).resolves.toEqual(listed.releases);
      expect(blip.waits).toEqual([
        `Play gave HTTP 503 for ${path} after 0s; it is not answering, so the read is tried again in ${GITHUB_PATIENCE.pauseMs / 1000}s.`,
      ]);

      const refused = reader(() => new Response("{}", { status: 403 }));
      await expect(refused.read()).rejects.toThrow(`Play answered 403 for ${path}.`);
      expect(refused.asked).toHaveLength(1);
      const garbled = reader(() => new Response("<html>"));
      await expect(garbled.read()).rejects.toThrow(`Play's answer for ${path} is not JSON.`);
    });

    // Stable release run 51734310535: Play listed 18 (0.2.3), GitHub dropped the Play job's output "since it may
    // contain secret", and the phone check refused every stable. The key is a JSON file as Google Cloud downloads it.
    const playKey = () =>
      `${JSON.stringify(
        {
          type: "service_account",
          project_id: "infinitary",
          private_key_id: "0123456789abcdef0123456789abcdef01234567",
          private_key: generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({
            type: "pkcs8",
            format: "pem",
          }),
          client_email: "play-release@infinitary.iam.gserviceaccount.com",
          client_id: "100000000000000000000",
          auth_uri: "https://accounts.google.com/o/oauth2/auth",
          token_uri: "https://oauth2.googleapis.com/token",
          universe_domain: "googleapis.com",
        },
        null,
        2,
      )}\n`;
    // What GitHub's runner (2.338.2) masks for one secret: its text and each of its lines, trimmed (Worker.cs,
    // InitializeSecretMasker), each also as the base64 of its bytes from the first, second and third on
    // (ValueEncoders.cs). It drops a job output holding any of them (JobExtension.cs).
    const maskedFor = (secret: string) => {
      const values = [secret, ...secret.split(/[\r\n]+/)].map((value) => value.trim());
      return [...new Set(values.filter(Boolean))].flatMap((value) => {
        const bytes = Buffer.from(value);
        const shifted = [0, 1, 2].map((from) => bytes.subarray(bytes.length > from ? from : 0));
        return [value, ...shifted.map((part) => part.toString("base64"))];
      });
    };

    it("hands the phone check what Play lists through an output GitHub keeps, and refuses a dropped one", async () => {
      const listed = [release("18 (0.2.3)", [18], "RELEASE_LIFECYCLE_STATE_IN_REVIEW")];
      const key = playKey();
      const output = join(scratchDir("infinitary-phone-order-"), "output");
      await playJob({ ANDROID_PUBLISHER_CREDENTIALS: key, GITHUB_OUTPUT: output }, (async (
        url: string | URL | Request,
      ) =>
        Response.json(
          String(url).startsWith("https://oauth2.googleapis.com/")
            ? { access_token: "ya29.token" }
            : { releases: listed },
        )) as typeof fetch);
      const handed = /^releases=(.+)\n$/.exec(readFileSync(output, "utf8"))?.[1] ?? "";
      expect(maskedFor(key).filter((value) => handed.includes(value))).toEqual([]);
      expect(handedPlayReleases(handed)).toEqual(listed);
      // The phone job reads a dropped output as an empty string.
      expect(() => handedPlayReleases("")).toThrow("Play's production track was not read");
    });

    // Formal verification, a bounded check on the script's own two functions: every list of up to three releases,
    // each with one of four names, in one of two states or none, holding none, one or two builds. The rule, from the
    // task's goal and docs/alpha.md: whatever Play lists, the phone check reads back exactly that, from an output
    // holding nothing GitHub masks for Play's key.
    it("hands on exactly what Play lists, in an output GitHub keeps, for every list of up to three releases", () => {
      const masked = maskedFor(playKey());
      const names = ["18 (0.2.3)", "", "{", "Été 🎉 }"];
      const states = [
        "RELEASE_LIFECYCLE_STATE_PUBLISHED",
        "RELEASE_LIFECYCLE_STATE_IN_REVIEW",
        undefined,
      ];
      const holds = [[], [18], [18, 17]];
      const kinds = names.flatMap((name) =>
        states.flatMap((state) =>
          holds.map((codes): PlayRelease => {
            const { releaseLifecycleState, ...rest } = release(name, codes, state ?? "");
            return state ? { ...rest, releaseLifecycleState } : rest;
          }),
        ),
      );
      const wrong: string[] = [];
      let cases = 0;
      for (let length = 0; length <= 3; length++) {
        for (let index = 0; index < kinds.length ** length; index++) {
          const listed = Array.from(
            { length },
            (_, at) => kinds[Math.floor(index / kinds.length ** at) % kinds.length] as PlayRelease,
          );
          const handed = handPlayReleases(listed);
          const plain = JSON.stringify(listed);
          if (
            masked.some((value) => handed.includes(value)) ||
            JSON.stringify(handedPlayReleases(handed)) !== plain
          )
            wrong.push(plain);
          cases++;
        }
      }
      expect(wrong).toEqual([]);
      expect(cases).toBe(1 + 36 + 36 ** 2 + 36 ** 3);
    });

    // Play's service account lives in the main-only android-release environment, so release.yml reads the production
    // track in a job of its own there and the phone check, in desktop-release, holds no Play credential.
    it("reads Play's production track in release.yml's Play job, for a stable from main, and checks the phone on it", () => {
      type Job = {
        environment?: string;
        if?: string;
        permissions?: Record<string, string>;
        outputs?: Record<string, string>;
        steps?: { id?: string; run?: string; env?: Record<string, string> }[];
      };
      const { jobs } = loadYamlFile(".github/workflows/release.yml") as {
        jobs: Record<string, Job>;
      };
      const play = jobs.play as Job;
      const phone = jobs.phone as Job;
      // tests/release-workflows-resolve.test.ts owns which step holds Play's key.
      expect([play.environment, play.permissions]).toEqual([
        "android-release",
        { contents: "read" },
      ]);
      expect(play.steps?.find((step) => step.id === "read")?.run).toBe(
        "node scripts/phone-order.ts play",
      );
      // What the Play job's read wrote to its output reaches the phone check as PLAY_PRODUCTION.
      const listed = handPlayReleases([
        release("17 (0.2.2)", [17], "RELEASE_LIFECYCLE_STATE_PUBLISHED"),
      ]);
      const handed = workflowString(play.outputs?.releases ?? "", {
        steps: { read: { outputs: { releases: listed } } },
      });
      const check = phone.steps?.find((step) => step.run === "node scripts/phone-order.ts");
      expect(
        workflowString(check?.env?.PLAY_PRODUCTION ?? "", {
          needs: { play: { outputs: { releases: handed } } },
        }),
      ).toBe(listed);

      const passed = { success: true, failure: false, always: true, cancelled: false };
      const resolve = (channel: string, skip = "false") => ({
        result: "success",
        outputs: { channel, skip },
      });
      const reads = (channel: string, ref: string) =>
        jobStarts(play.if ?? "", { needs: { resolve: resolve(channel) }, github: { ref } }, passed);
      expect(reads("stable", "refs/heads/main")).toBe(true);
      expect(reads("alpha", "refs/heads/main")).toBe(false);
      expect(reads("stable", "refs/heads/inf/other")).toBe(false);
      expect(
        jobStarts(
          play.if ?? "",
          { needs: { resolve: resolve("stable", "true") }, github: { ref: "refs/heads/main" } },
          passed,
        ),
      ).toBe(false);
      // An alpha skips the Play job and still checks the phone; a stable whose Play read failed checks nothing.
      const checks = (channel: string, read: string) =>
        jobStarts(
          phone.if ?? "",
          { needs: { resolve: resolve(channel), play: { result: read } } },
          {
            success: read !== "failure",
            failure: read === "failure",
            always: true,
            cancelled: false,
          },
        );
      expect(checks("alpha", "skipped")).toBe(true);
      expect(checks("stable", "success")).toBe(true);
      expect(checks("stable", "failure")).toBe(false);
    });

    // Formal verification, a bounded check: every list of up to three releases, each in one of Play's states and
    // holding up to two of three builds - one that fits, one that does not and one with no upload run - run on
    // androidStableOrder itself. The rule, from the captain's "stable desktop releases wait for phone builds are live"
    // and docs/alpha.md: a stable waits until every build Play has published on production keeps changing things on
    // its contract, and while Play publishes none it waits for no Android build.
    it("waits exactly while a build Play published on production does not fit, for every list of up to three releases", () => {
      const states = [
        "RELEASE_LIFECYCLE_STATE_PUBLISHED",
        "RELEASE_LIFECYCLE_STATE_IN_REVIEW",
        "RELEASE_LIFECYCLE_STATE_APPROVED_NOT_PUBLISHED",
      ];
      // Build 4's upload run fits, build 3's does not, and build 9 has no upload run.
      const holds = [[], [4], [3], [9], [4, 3], [4, 9], [3, 9]];
      const fitting = new Set([4]);
      const fits = (source: string) => source === "d".repeat(40);
      const options = states.length * holds.length;
      let cases = 0;
      for (let length = 0; length <= 3; length++) {
        for (let index = 0; index < options ** length; index++) {
          const listed = Array.from({ length }, (_, at) => {
            const pick = Math.floor(index / options ** at) % options;
            return release(
              `release ${at}`,
              holds[pick % holds.length] as number[],
              states[Math.floor(pick / holds.length)] as string,
            );
          });
          const live = listed
            .filter((each) => each.releaseLifecycleState === states[0])
            .flatMap((each) =>
              (each.activeArtifacts ?? []).map((artifact) => artifact.versionCode as number),
            );
          const behind = live.filter((code) => !fitting.has(code));
          const order = androidStableOrder(listed, androidRuns, fits, 7);
          const what = JSON.stringify(
            listed.map((each) => [each.releaseLifecycleState, each.activeArtifacts]),
          );
          expect(order.waits, what).toBe(behind.length > 0);
          if (order.waits)
            expect(behind, what).toContain(Number(/build (\d+) published/.exec(order.line)?.[1]));
          cases++;
        }
      }
      expect(cases).toBe(1 + 21 + 21 ** 2 + 21 ** 3);
    });
  });
});
