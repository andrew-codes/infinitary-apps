import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  approvedRelease,
  evidenceDocument,
  holdsVideo,
  listingPages,
  pagesLayer,
  phoneCheckLayer,
  RELEASE_TYPE,
  SAMPLE_PASSES,
  testFlightContactConfig,
  videoLayer,
} from "../scripts/app-store.ts";
import { exportedPictures, storePictureSource } from "../scripts/app-store-pictures.ts";
import { isPseudoLanguage } from "../src/shared/i18n/languages";
import { CATALOG_LANGUAGES } from "../src/shared/i18n/messages.generated";
import {
  githubScript,
  loadYamlFile,
  workflowString,
  workflowValue,
} from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs.ts";

// INF-7401's approved plan, piece 3: the App Store listing in each of the app's languages, pictures from the phone check, review
// notes, a main-only App Store step running the shared tool, and evidence that the build's phone check passed with the
// sample and the listing pages answer (docs/ios.md, "App Store releases").

const config = JSON.parse(readFileSync("packaging/app-store/app-review.config.json", "utf8"));
const section = (text: string, heading: string) => {
  const start = text.indexOf(`\n## ${heading}\n`);
  if (start < 0) return undefined;
  const body = text.slice(start + heading.length + 5);
  return body.slice(0, body.indexOf("\n## ") < 0 ? undefined : body.indexOf("\n## ")).trim();
};
const listings: [string, string][] = [
  ["en-US", config.listing.sourcePath],
  ...config.listing.localizations.map((each: { locale: string; sourcePath: string[] }) => [
    each.locale,
    each.sourcePath,
  ]),
].map(([locale, path]) => [locale, readFileSync(join(...path), "utf8")]);

describe("the App Store listing", () => {
  // The captain's pick on INF-7401: every one of the app's languages, read from the catalog so a new language needs its
  // listing. App Store Connect takes some languages only with a region; the rest keep the catalog's own tag.
  it("is in each of the app's languages, by App Store Connect's codes", () => {
    const appStoreCode = (tag: string) =>
      ({ en: "en-US", es: "es-ES", fr: "fr-FR", de: "de-DE", ar: "ar-SA" })[tag] ?? tag;
    expect(listings.map(([locale]) => locale).sort()).toEqual(
      CATALOG_LANGUAGES.filter((tag) => !isPseudoLanguage(tag))
        .map(appStoreCode)
        .sort(),
    );
  });

  // Apple's limits for each field; the shared tool checks all of them but the subtitle's.
  it.each(listings)("keeps the %s listing within Apple's limits", (_, text) => {
    expect(section(text, "App name")).toBe("Infinitary");
    expect([...(section(text, "Subtitle") ?? "")].length).toBeLessThanOrEqual(30);
    expect([...(section(text, "Promotional text") ?? "")].length).toBeLessThanOrEqual(170);
    // Apple counts the keywords in bytes: Japanese and Arabic letters take three and two.
    expect(Buffer.byteLength(section(text, "Keywords") ?? "")).toBeLessThanOrEqual(100);
    expect([...(section(text, "Description") ?? "")].length).toBeLessThanOrEqual(4000);
    expect(text).toMatch(/^Privacy Policy URL: `https:\/\/getinfinitary\.com\/privacy\/`$/m);
    expect(text).toMatch(
      /^Support URL: `https:\/\/docs\.getinfinitary\.com\/(?:[a-z-]+\/)?get-help\/`$/m,
    );
    expect(text).toMatch(/^Marketing URL: `https:\/\/getinfinitary\.com\/(?:[a-z-]+\/)?`$/m);
  });

  // The approved plan for the launch-style pictures: the listing speaks the landing page's words, its hero line as the
  // subtitle and its first line under it opening the promotional text.
  it("opens with the landing page's words in English", () => {
    const english = readFileSync(join(...config.listing.sourcePath), "utf8");
    expect(section(english, "Subtitle")).toBe("Your own AI studio");
    expect(section(english, "Promotional text")).toBe(
      "Run agents at extreme velocity. Answer your first mate's cards, start tasks and follow your crew from anywhere. Try the sample, no computer needed.",
    );
  });

  // The shared tool takes English What's New from each version's record and every other language's from its file.
  it("gives every language but English its own What's New", () => {
    for (const [locale, text] of listings)
      expect(section(text, "What's New") !== undefined, locale).toBe(locale !== "en-US");
  });

  // The languages whose listing links the English Get help and landing pages until the landing page carries them and
  // the docs site has their pages (docs/i18n.md, "Adding a language", step 9).
  const linksEnglishPages = ["pl", "cs"];

  it("names every page a listing links, each once", () => {
    const pages = listingPages(config);
    expect(pages).toContain("https://getinfinitary.com/privacy/");
    expect(pages).toContain("https://docs.getinfinitary.com/ja/get-help/");
    expect(pages).toContain("https://getinfinitary.com/ar/");
    for (const locale of linksEnglishPages) {
      const text = listings.find(([each]) => each === locale)?.[1] ?? "";
      expect(text, locale).toMatch(
        /^Support URL: `https:\/\/docs\.getinfinitary\.com\/get-help\/`$/m,
      );
      expect(text, locale).toMatch(/^Marketing URL: `https:\/\/getinfinitary\.com\/`$/m);
    }
    // One privacy policy for all, the English pair, and each other language its own support and marketing page.
    expect(pages).toHaveLength(1 + 2 * (listings.length - linksEnglishPages.length));
  });
});

describe("the App Store settings", () => {
  // The plan's settings: free, every version goes live on Apple's approval, the team key, and two categories.
  it("hold the plan's settings", () => {
    expect(config.commerce).toEqual({ kind: "free" });
    expect(config.credentials).toEqual({ jwtStyle: "team" });
    expect(config.protected).toMatchObject({
      primaryCategory: "PRODUCTIVITY",
      secondaryCategory: "DEVELOPER_TOOLS",
    });
    expect(config.reviewDetails.notes.length).toBeLessThanOrEqual(4000);
    expect(config.reviewDetails.demoAccountRequired).toBe(false);
  });

  // INF-8006: the contact comes from Apple at run time, so none belongs in the committed settings.
  it("keeps all review contact values out of the committed settings", () => {
    expect(Object.keys(config.reviewDetails).filter((name) => name.startsWith("contact"))).toEqual(
      [],
    );
  });

  // INF-8022: the App Store preflight proves from main that the step can take the review contact from TestFlight's Test
  // Information, which Apple required before Beta App Review took a build, with one GET and no value in the public log.
  it("take the review contact from TestFlight's Test Information with one GET of its four fields", async () => {
    const asked: string[] = [];
    // Apple's answer to a list of beta app review details narrowed to the contact's fields.
    const apple = (attributes: Record<string, string>) => async (path: string) => {
      asked.push(path);
      return { data: [{ type: "betaAppReviewDetails", id: config.app.appId, attributes }] };
    };
    const contact = {
      contactFirstName: "Ada",
      contactLastName: "Lovelace",
      contactPhone: "+1 555 0100",
      contactEmail: "review@example.invalid",
    };
    expect((await testFlightContactConfig(config, apple(contact))).reviewDetails).toEqual({
      ...config.reviewDetails,
      ...contact,
    });
    expect(asked).toEqual([
      `/v1/betaAppReviewDetails?filter[app]=${config.app.appId}&fields[betaAppReviewDetails]=contactFirstName,contactLastName,contactPhone,contactEmail`,
    ]);
    const refusal = await testFlightContactConfig(
      config,
      apple({ contactFirstName: "Ada", contactLastName: "Lovelace", contactPhone: " " }),
    ).then(
      () => "read",
      (error: Error) => error.message,
    );
    expect(refusal).toBe(
      `TestFlight's Test Information for app ${config.app.appId} has no contactPhone, contactEmail: Apple's reviewers reach this contact, so fill it in App Store Connect.`,
    );
    await expect(testFlightContactConfig(config, async () => ({ data: [] }))).rejects.toThrow(
      `App Store Connect answered 0 sets of TestFlight review details for app ${config.app.appId}, not one`,
    );
  });

  // The captain's pick on INF-7401: every version goes live on approval, the first one too. The tool also takes MANUAL.
  it("refuse a listing record that does not go live on approval", () => {
    const root = scratchDir("app-store-record-");
    mkdirSync(join(root, ...config.manifest.directory), { recursive: true });
    const record = (releaseType: string) =>
      writeFileSync(
        join(root, ...config.manifest.directory, "1.0.0.json"),
        JSON.stringify({
          release: {
            version: "1.0.0",
            build: "31.1",
            firstRelease: true,
            reviewCycle: "1.0.0",
            releaseType,
          },
        }),
      );
    record("AFTER_APPROVAL");
    expect(approvedRelease(config, "1.0.0", root)).toEqual({ build: "31.1", reviewCycle: "1.0.0" });
    record("MANUAL");
    expect(() => approvedRelease(config, "1.0.0", root)).toThrow(
      "The listing record for 1.0.0 releases MANUAL; every version goes live on approval (AFTER_APPROVAL)",
    );
    expect(RELEASE_TYPE).toBe("AFTER_APPROVAL");
  });
});

describe("the App Store evidence", () => {
  const repository = "infinitary-labs/infinitary-apps";
  // Run 46183227321, the TestFlight run of 0.24.0, and its first attempt's jobs as GitHub lists them.
  const release = {
    id: 46183227321,
    run_number: 23,
    display_title: "Infinitary 0.24.0 — TestFlight",
    head_sha: "47b2261d94d66d0f502d27d6295bd7ff020e0c1b",
    status: "completed",
    conclusion: "success",
  };
  const status = {
    id: 46190000001,
    run_number: 24,
    display_title: "Infinitary 0.24.0 — check build 123.1",
    head_sha: release.head_sha,
    status: "completed",
    conclusion: "success",
  };
  const phone = "Requested TestFlight · Phone checks / Requested TestFlight · Phone checks";
  const firstAttempt = [
    [141097300852, "Requested TestFlight · Check source and version"],
    [141097392855, "Requested TestFlight · Check Apple readiness"],
    [
      141097483555,
      "Requested TestFlight · Phone checks / Requested TestFlight · Check phone check request",
    ],
    [141097538440, `${phone} (job 1 of 7: iPhone)`],
    [141097538516, `${phone} (job 2 of 7: iPad)`],
    [141097538451, `${phone} (job 3 of 7: iPhone, iPad)`],
    [141097538483, `${phone} (job 4 of 7: iPhone, iPhone Duo)`],
    [141097538527, `${phone} (job 5 of 7: iPhone)`],
    [141097538364, `${phone} (job 6 of 7: iPhone)`],
    [141097538465, `${phone} (job 7 of 7: iPhone)`],
    [
      141106890381,
      "Requested TestFlight · Phone checks / Requested TestFlight · Join the phone part times",
    ],
    [141106957955, "Requested TestFlight · Sign and upload"],
    [141108315881, "Requested TestFlight · Confirm TestFlight availability"],
    [141109238035, "Requested TestFlight · Add the build to external testing"],
  ].map(([id, name]) => ({
    id: id as number,
    name: name as string,
    status: "completed",
    conclusion: "success",
  }));
  // How scripts/test-phone.ts ends each pass in a dealt job's log.
  const approved =
    '2026-11-28T20:44:31.1234567Z Infinitary 0.24.0 (123.1): Added to the external group "Outside testers". Review state: approved by Beta App Review.\n';
  const logs: Record<number, string> = {
    141097538440:
      "2026-11-28T20:03:11.1234567Z iphone sample: began at 2026-11-28T19:58:40.000Z\n2026-11-28T20:03:11.2345678Z iphone sample: ended with 0 after 4.5 minutes\n",
    141097538516:
      "2026-11-28T20:06:02.1234567Z ipad sample: ended with 0 after 3.9 minutes\n2026-11-28T20:09:40.1234567Z ipad panels: ended with 0 after 3.6 minutes\n",
    // How scripts/phone-release.ts external words the build's place with outside testers.
    141109238035: approved,
  };
  type Options = {
    jobs?: typeof firstAttempt;
    latest?: typeof firstAttempt;
    runs?: (typeof release)[];
    logs?: Record<number, string | undefined>;
  };
  const github =
    ({ jobs = firstAttempt, latest = firstAttempt, runs = [release] }: Options = {}) =>
    async (path: string) => {
      if (path.includes("/workflows/ios-release.yml/runs"))
        return { status: 200, body: { workflow_runs: runs } };
      if (path.endsWith(`/actions/runs/${release.id}/attempts/1/jobs?per_page=100`))
        return { status: 200, body: { jobs } };
      if (path.endsWith(`/actions/runs/${release.id}/jobs?per_page=100`))
        return { status: 200, body: { jobs: latest } };
      if (path.endsWith(`/actions/runs/${status.id}/jobs?per_page=100`))
        return {
          status: 200,
          body: {
            jobs: [
              {
                id: 1,
                name: "Requested TestFlight status · Confirm TestFlight availability",
                status: "completed",
                conclusion: "success",
              },
              {
                id: 2,
                name: "Requested TestFlight status · Add the build to external testing",
                status: "completed",
                conclusion: "success",
              },
            ],
          },
        };
      return { status: 404, body: undefined };
    };
  const readLog =
    (kept: Record<number, string | undefined> = logs) =>
    async (job: number) =>
      job in kept ? kept[job] : "";
  const ended = (jobs: typeof firstAttempt, name: string, conclusion: string) =>
    jobs.map((job) => (job.name.endsWith(name) ? { ...job, conclusion } : job));

  // The sample runs on the iPhone and on the iPad (scripts/phone-test-plan.ts).
  it("passes the build's phone check when every dealt job passed and the sample passed on both devices", async () => {
    expect(SAMPLE_PASSES).toEqual(["iphone sample", "ipad sample"]);
    expect(await phoneCheckLayer(github(), readLog(), repository, "123.1", 100)).toEqual({
      id: "phone-check",
      status: "pass",
      detail:
        "TestFlight run 46183227321 uploaded 123.1, Apple confirmed it on TestFlight, and its first attempt passed all 7 phone check jobs, iphone sample and ipad sample among them",
    });
    expect(await phoneCheckLayer(github(), readLog(), repository, "124.1", 100)).toMatchObject({
      status: "fail",
      detail: "No TestFlight run on main built 124.1",
    });
  });

  it("fails a passing run whose deal left out the sample, or kept no log", async () => {
    expect(
      await phoneCheckLayer(
        github(),
        readLog({
          ...logs,
          141097538516:
            "2026-11-28T20:09:40.1234567Z ipad panels: ended with 0 after 3.6 minutes\n",
        }),
        repository,
        "123.1",
        100,
      ),
    ).toMatchObject({
      status: "fail",
      detail: "The phone check's logs show no passed ipad sample",
    });
    expect(
      await phoneCheckLayer(
        github(),
        readLog({
          ...logs,
          141097538516:
            "2026-11-28T20:06:02.1234567Z ipad sample: ended with 1 after 3.9 minutes\n",
        }),
        repository,
        "123.1",
        100,
      ),
    ).toMatchObject({
      status: "fail",
      detail: "The phone check's logs show no passed ipad sample",
    });
    expect(
      await phoneCheckLayer(
        github(),
        readLog({ ...logs, 141097538451: undefined }),
        repository,
        "123.1",
        100,
      ),
    ).toMatchObject({
      status: "fail",
      detail: `GitHub keeps no log of ${phone} (job 3 of 7: iPhone, iPad), so nothing shows the sample passed`,
    });
  });

  it("fails a first attempt whose phone check failed, missed a dealt job or did not upload", async () => {
    expect(
      await phoneCheckLayer(
        github({ jobs: ended(firstAttempt, "(job 3 of 7: iPhone, iPad)", "failure") }),
        readLog(),
        repository,
        "123.1",
        100,
      ),
    ).toMatchObject({
      status: "fail",
      detail: `The phone check did not pass: ${phone} (job 3 of 7: iPhone, iPad)`,
    });
    expect(
      await phoneCheckLayer(
        github({ jobs: firstAttempt.filter((job) => !job.name.endsWith("(job 7 of 7: iPhone)")) }),
        readLog(),
        repository,
        "123.1",
        100,
      ),
    ).toMatchObject({
      status: "fail",
      detail: "The TestFlight run's first attempt does not hold every dealt phone check job",
    });
    expect(
      await phoneCheckLayer(
        github({ jobs: ended(firstAttempt, "Sign and upload", "failure") }),
        readLog(),
        repository,
        "123.1",
        100,
      ),
    ).toMatchObject({
      status: "fail",
      detail: "The TestFlight run's first attempt did not upload 123.1",
    });
  });

  // The ask (a repo rule): a release of a commit whose phone checks already passed runs none of them again, so its
  // build's phone check is the earlier run's on that commit.
  it("reads the earlier run's phone check for a release that dealt no job, its rerun job's first log among them", async () => {
    const earlier = { ...release, id: 46180000000, run_number: 22, conclusion: "failure" };
    const dealtJob = (job: (typeof firstAttempt)[number]) => / of 7:/.test(job.name);
    const reused = firstAttempt.filter((job) => !dealtJob(job));
    // Job 2 of 7 failed once after its sample passed; its rerun ran only what was left, under a new id.
    const newest = firstAttempt
      .filter(dealtJob)
      .map((job) => (job.id === 141097538516 ? { ...job, id: 141099999999 } : job));
    const every = [
      ...newest,
      ...ended(firstAttempt.filter(dealtJob), "(job 2 of 7: iPad)", "failure"),
    ];
    const at =
      (runs: (typeof release)[], passed = newest) =>
      async (path: string) => {
        if (path.includes(`/runs/${earlier.id}/jobs?filter=all`))
          return { status: 200, body: { jobs: every } };
        if (path.includes(`/runs/${earlier.id}/jobs`))
          return { status: 200, body: { jobs: passed } };
        return github({ jobs: reused, latest: reused, runs })(path);
      };
    const kept = readLog({ ...logs, 141099999999: "" });
    expect(await phoneCheckLayer(at([release, earlier]), kept, repository, "123.1", 100)).toEqual({
      id: "phone-check",
      status: "pass",
      detail:
        "TestFlight run 46183227321 uploaded 123.1, Apple confirmed it on TestFlight, and the phone check of run 46180000000 on the same commit passed all 7 phone check jobs, iphone sample and ipad sample among them",
    });
    const none = {
      status: "fail",
      detail: "The TestFlight run's first attempt does not hold every dealt phone check job",
    };
    for (const read of [
      at([release, { ...earlier, head_sha: "a66274774bf4a8879358161e818fc2db21f696fb" }]),
      at([release, earlier], ended(newest, "(job 2 of 7: iPad)", "failure")),
      at([release]),
    ]) {
      expect(await phoneCheckLayer(read, kept, repository, "123.1", 100)).toMatchObject(none);
    }
  });

  // Testers having the build is the desktop phone order's reading (scripts/phone-order.ts, testFlightBuilds).
  it("takes Apple's confirmation from the run or a later status check, not from how the run ended", async () => {
    expect(
      await phoneCheckLayer(
        github({ runs: [{ ...release, conclusion: "failure" }] }),
        readLog(),
        repository,
        "123.1",
        100,
      ),
    ).toMatchObject({ status: "pass" });
    const unconfirmed = ended(
      ended(firstAttempt, "Confirm TestFlight availability", "failure"),
      "Add the build to external testing",
      "skipped",
    );
    expect(
      await phoneCheckLayer(
        github({ runs: [status, release], latest: unconfirmed }),
        readLog({ ...logs, 2: approved }),
        repository,
        "123.1",
        100,
      ),
    ).toMatchObject({ status: "pass" });
    expect(
      await phoneCheckLayer(github({ latest: unconfirmed }), readLog(), repository, "123.1", 100),
    ).toMatchObject({
      status: "fail",
      detail: "Apple never confirmed build 123.1 on TestFlight",
    });
  });

  // The captain's pick on INF-9858: App Review takes a build TestFlight's Beta App Review has not passed yet.
  it("passes a build still waiting for Beta App Review or kept from outside testers", async () => {
    for (const line of [
      'Infinitary 0.24.0 (123.1): Added to the external group "Outside testers". Submitted it for Beta App Review. Review state: waiting for Beta App Review.',
      "Infinitary 0.24.0 (123.1): Infinitary has no external TestFlight group, so this build went to internal testers only.",
      // A group's name is the person's words, quoted in the middle; only the line's end is Apple's.
      `Infinitary 0.24.0 (123.1): Added to the external group "Beta App Review rejected this build; Apple's notes are on the build's TestFlight page.". Review state: in Beta App Review.`,
    ]) {
      expect(
        await phoneCheckLayer(
          github(),
          readLog({ ...logs, 141109238035: `2026-11-28T20:44:31.1234567Z ${line}\n` }),
          repository,
          "123.1",
          100,
        ),
      ).toMatchObject({ status: "pass" });
    }
    const preparing =
      '2026-11-28T20:44:31.1234567Z Added to the external group "Outside testers". Apple is still preparing this build for external testing; a check_build request for it later submits it.\n';
    expect(
      await phoneCheckLayer(
        github({ latest: ended(firstAttempt, "Add the build to external testing", "failure") }),
        readLog({ ...logs, 141109238035: preparing }),
        repository,
        "123.1",
        100,
      ),
    ).toMatchObject({ status: "pass" });
  });

  // The captain's pick on INF-9858 still refuses a build Beta App Review rejected.
  it("fails a build Beta App Review rejected, in the release run or a later status check", async () => {
    const rejected =
      "2026-11-29T09:12:05.1234567Z Submitted it for Beta App Review. Beta App Review rejected this build; Apple's notes are on the build's TestFlight page.\n";
    const failed = ended(firstAttempt, "Add the build to external testing", "failure");
    const refusal = { status: "fail", detail: "Beta App Review rejected build 123.1" };
    expect(
      await phoneCheckLayer(
        github({ latest: failed }),
        readLog({ ...logs, 141109238035: rejected }),
        repository,
        "123.1",
        100,
      ),
    ).toMatchObject(refusal);
    expect(
      await phoneCheckLayer(
        github({ runs: [status, release] }),
        readLog({ ...logs, 2: rejected }),
        repository,
        "123.1",
        100,
      ),
    ).toMatchObject(refusal);
  });

  it("fails a listing page that does not answer", async () => {
    const answering = async (url: string) => ({
      status: url.endsWith("/ko/") ? 404 : 200,
      text: async () => "",
    });
    expect(
      await pagesLayer(answering, ["https://getinfinitary.com/", "https://getinfinitary.com/ko/"]),
    ).toEqual({
      id: "listing-pages",
      status: "fail",
      detail: "These listing pages did not answer: https://getinfinitary.com/ko/ (404)",
    });
  });

  // The review notes send reviewers to the help site's iPhone page for the pairing video.
  it("passes the pairing video only once the help page embeds one", async () => {
    expect(holdsVideo('<video controls src="/pairing.mp4">')).toBe(true);
    expect(holdsVideo('<iframe src="https://www.youtube-nocookie.com/embed/abc">')).toBe(true);
    expect(holdsVideo("<p>Pair your phone</p>")).toBe(false);
    expect(
      await videoLayer(async () => ({ status: 200, text: async () => "<h1>iPhone and iPad</h1>" })),
    ).toMatchObject({ status: "fail" });
  });

  // The shared tool's demoPreflight check reads this envelope.
  it("is a pass only when every layer the settings name passed", () => {
    const layers = config.evidence.layers.map((id: string) => ({
      id,
      status: "pass" as const,
      detail: "",
    }));
    const now = new Date("2026-11-30T20:00:00.123Z");
    expect(evidenceDocument(config, "1.0.0", layers, now)).toEqual({
      gate: "infinitary-app-store-evidence",
      schemaVersion: 1,
      verdict: "pass",
      config: { reviewCycle: "1.0.0" },
      layers,
      generatedUtc: "2026-11-30T20:00:00Z",
    });
    expect(
      evidenceDocument(config, "1.0.0", [{ ...layers[0], status: "fail" }, ...layers.slice(1)], now)
        .verdict,
    ).toBe("fail");
    expect(() => evidenceDocument(config, "1.0.0", layers.slice(1), now)).toThrow(
      "No check produced phone-check",
    );
  });
});

describe("the App Store pictures", () => {
  // The approved plan for the launch-style pictures: eight pictures on each device, in the launch video's order, each
  // with the launch video's or the landing page's words above the store test's screen of the same name.
  it("draw the launch video's words around the store test's screens", () => {
    const pictures = config.listing.screenshotSpecs.flatMap(
      (spec: { displayType: string; files: string[] }) =>
        spec.files.map((file) => {
          const { device, picture, words } = storePictureSource(spec.displayType, file);
          return [device, picture, words.no ?? "", words.headline, words.under ?? ""].join(" | ");
        }),
    );
    const words = [
      "store-hero |  | Your own AI studio | Run agents at extreme velocity.",
      "store-crew | No sessions to babysit. | One first mate orchestrates all your work. | ",
      "store-deck | No walls of text. | Decisions come back as a deck of cards. | ",
      "store-rigor | No diffs to review. | The crew presents risks, proof and architecture. | ",
      "store-vendor | No vendor lock-in. | Your computers. Your AI subscriptions. | ",
      "store-automation |  | Automate repetitive work. | Give your chores to your first mate and watch it get done.",
      "store-panels |  | Make it personal. | Custom widgets that turn Infinitary into exactly what you need.",
      "store-close |  | Free and open source. | macOS, Linux, Windows and mobile.",
    ];
    expect(pictures).toEqual(
      ["iphone", "ipad"].flatMap((device) => words.map((line) => `${device} | ${line}`)),
    );
  });

  it("finds each picture the store test kept in an exported result", () => {
    const manifest = [
      {
        testIdentifier: "PhoneJourney/testStorePictures()",
        attachments: [
          {
            exportedFileName: "A1.png",
            suggestedHumanReadableName: "store-hero_0_2B8F4C1E-1D3A-4B6C-9E2F-0A1B2C3D4E5F.png",
          },
          {
            exportedFileName: "A2.png",
            suggestedHumanReadableName:
              "store-automation_0_3C9F4C1E-1D3A-4B6C-9E2F-0A1B2C3D4E5F.png",
          },
          { exportedFileName: "A3.txt", suggestedHumanReadableName: "phone-log.txt" },
        ],
      },
    ];
    expect(exportedPictures(manifest)).toEqual(
      new Map([
        ["store-hero", "A1.png"],
        ["store-automation", "A2.png"],
      ]),
    );
  });
});

describe("the App Store workflows", () => {
  type Step = {
    name?: string;
    uses?: string;
    id?: string;
    if?: string;
    env?: Record<string, string>;
    with?: Record<string, string>;
  };
  type Job = {
    if?: string;
    needs?: string;
    environment?: string;
    permissions?: unknown;
    outputs?: Record<string, string>;
    steps: Step[];
  };
  type Workflow = { env?: Record<string, string>; jobs: Record<string, Job> };
  const jobOf = (workflow: Workflow, id: string) => {
    const job = workflow.jobs[id];
    if (!job) throw new Error(`No job ${id}`);
    return job;
  };
  const step = loadYamlFile(".github/workflows/app-store.yml") as Workflow;
  const watch = loadYamlFile(".github/workflows/app-store-watch.yml") as Workflow;
  const preflight = loadYamlFile(".github/workflows/app-store-preflight.yml") as Workflow;
  // A missing condition runs on success.
  const holds = (expression: string | undefined, contexts: Record<string, unknown>) =>
    workflowValue(expression ?? "true", contexts) === true;
  const secrets = (each: Step) =>
    [...JSON.stringify([each.env, each.with]).matchAll(/secrets\.(\w+)/g)].map((match) => match[1]);
  const running = (job: string, mode: string) =>
    jobOf(step, job).steps.filter((each) =>
      holds(each.if, { inputs: { mode, version: "1.0.0", confirm: "1.0.0" } }),
    );
  const APPLE = [
    "COMPANY_APP_STORE_CONNECT_KEY_ID",
    "COMPANY_APP_STORE_CONNECT_ISSUER_ID",
    "COMPANY_APP_STORE_CONNECT_API_KEY",
  ];
  const main = { repository: "infinitary-labs/infinitary-apps", ref: "refs/heads/main" };
  const watchInputs = (version?: string) => ({
    github: main,
    needs: { "submitted-version": { outputs: version === undefined ? {} : { version } } },
  });

  // Review finding on INF-7413: the Apple key reaches only the step that runs the tool with Apple.
  it.each(["verify", "create-version", "assemble", "submit"])(
    "gives each %s step only the secrets it needs",
    (mode) => {
      const held = running("apple", mode)
        .map((each) => [each.name ?? each.uses, secrets(each)] as const)
        .filter(([, names]) => names.length);
      expect(Object.fromEntries(held)).toEqual({
        "Check the release environment holds the deploy key": ["APP_REVIEW_SUBMIT_DEPLOY_KEY"],
        "actions/checkout@11d5960a326750d5838078e36cf38b85af677262": [
          "APP_REVIEW_SUBMIT_DEPLOY_KEY",
        ],
        ...(mode === "verify"
          ? {}
          : {
              "Run the shared tool's step with Apple": APPLE,
            }),
      });
      expect(running("apple", mode).some((each) => each.name === "Gather the evidence")).toBe(
        mode !== "create-version",
      );
    },
  );

  it("checks the release type before it reads the tool or opens the journal, in the release environment", () => {
    for (const job of ["prepare", "apple"]) {
      const names = jobOf(step, job).steps.map((each) => each.name ?? each.uses ?? "");
      const tool = jobOf(step, job).steps.findIndex((each) => secrets(each).length);
      expect(names.indexOf("Check the version goes live on approval"), job).toBeGreaterThan(-1);
      expect(names.indexOf("Check the version goes live on approval"), job).toBeLessThan(tool);
      expect(jobOf(step, job).environment, job).toBe("ios-release");
    }
  });

  // The release check refuses a version whose listing record has not merged.
  it("refuses a version with no listing record", () => {
    expect(() => approvedRelease(config, "9.9.9")).toThrow(
      "No approved listing record for 9.9.9 at packaging/app-store/manifests/9.9.9.json",
    );
  });

  // Only main of this project reaches the release environment.
  it("runs every job from this project's main alone", () => {
    for (const [name, job] of [
      ...Object.entries(step.jobs),
      ...Object.entries(watch.jobs),
      ...Object.entries(preflight.jobs),
    ]) {
      expect(holds(job.if, watchInputs("1.0.0")), name).toBe(true);
      expect(
        holds(job.if, {
          ...watchInputs("1.0.0"),
          github: { ...main, ref: "refs/heads/inf/app-store" },
        }),
        name,
      ).toBe(false);
      expect(
        holds(job.if, {
          ...watchInputs("1.0.0"),
          github: { ...main, repository: "someone/infinitary-apps" },
        }),
        name,
      ).toBe(false);
    }
  });

  // The step, its watch and its preflight check out the shared tool at the one commit app-store.yml pins, each read in its
  // own workflow, so the preflight proves the checkout the step makes.
  it("runs the shared tool at one pinned commit", () => {
    const pin = step.env?.APP_REVIEW_SUBMIT_COMMIT;
    expect(pin).toMatch(/^[0-9a-f]{40}$/);
    const refs = [step, watch, preflight].flatMap((workflow) =>
      Object.values(workflow.jobs).flatMap((job) =>
        job.steps
          .filter((each) => each.with?.repository === "kunchenguid/app-review-submit")
          .map((each) => workflowString(each.with?.ref ?? "", { env: workflow.env ?? {} })),
      ),
    );
    expect(refs).toEqual([pin, pin, pin, pin]);
  });

  // INF-8006: every production checkout uses the same authentication as the preflight, without a personal token.
  it("fetches the review tool with its deploy key without keeping checkout credentials", () => {
    const checkoutAuth = (job: Job) => {
      const inputs = job.steps.find(
        (each) => each.with?.repository === "kunchenguid/app-review-submit",
      )?.with;
      return {
        sshKey: inputs?.["ssh-key"],
        persistCredentials: inputs?.["persist-credentials"],
        token: inputs?.token,
      };
    };
    const expected = checkoutAuth(jobOf(preflight, "tool"));
    for (const job of [jobOf(step, "prepare"), jobOf(step, "apple"), jobOf(watch, "watch")]) {
      expect(checkoutAuth(job)).toEqual(expected);
    }
  });

  // INF-8022: the preflight proves the step's reads from main before a submission. Its jobs hold the release environment's
  // secrets with a read-only grant: the deploy key reaches the tool's checkout alone and the team key the contact read
  // alone, and no job holds a token that may write.
  it("proves the step's reads with a read-only grant, each secret in the one step that uses it", () => {
    const held = (job: string) =>
      Object.fromEntries(
        jobOf(preflight, job)
          .steps.map((each) => [each.name ?? each.uses, secrets(each)] as const)
          .filter(([, names]) => names.length),
      );
    expect(held("tool")).toEqual({
      "Check the release environment holds the deploy key": ["APP_REVIEW_SUBMIT_DEPLOY_KEY"],
      "actions/checkout@11d5960a326750d5838078e36cf38b85af677262": ["APP_REVIEW_SUBMIT_DEPLOY_KEY"],
    });
    expect(held("contact")).toEqual({
      "Write a settings copy with TestFlight's review contact": [
        "COMPANY_APP_STORE_CONNECT_KEY_ID",
        "COMPANY_APP_STORE_CONNECT_ISSUER_ID",
        "COMPANY_APP_STORE_CONNECT_API_KEY",
      ],
    });
    for (const [name, job] of Object.entries(preflight.jobs)) {
      expect(job.environment, name).toBe("ios-release");
      expect(job.permissions, name).toEqual({ contents: "read" });
    }
    const checkout = jobOf(preflight, "tool").steps.find(
      (each) => each.with?.repository === "kunchenguid/app-review-submit",
    );
    const deployKey = "-----BEGIN OPENSSH PRIVATE KEY-----";
    expect(
      workflowString(checkout?.with?.["ssh-key"] ?? "", {
        secrets: { APP_REVIEW_SUBMIT_DEPLOY_KEY: deployKey },
      }),
    ).toBe(deployKey);
    expect(checkout?.with?.["persist-credentials"]).toBe(false);
    expect(checkout?.with?.token).toBeUndefined();
    // GitHub reads a secret the environment lacks as empty; the check sees only whether the key is there.
    const present = jobOf(preflight, "tool").steps[0]?.env?.DEPLOY_KEY_SET ?? "";
    expect(
      workflowString(present, {
        secrets: { APP_REVIEW_SUBMIT_DEPLOY_KEY: deployKey },
      }),
    ).toBe("true");
    expect(workflowString(present, { secrets: { APP_REVIEW_SUBMIT_DEPLOY_KEY: "" } })).toBe(
      "false",
    );
  });

  // INF-8006: the unarmed watch skips the secret-bearing job, not the journal read.
  it("watches only while a version is submitted", () => {
    const discovery = jobOf(watch, "submitted-version");
    const job = jobOf(watch, "watch");
    expect(discovery.environment).toBeUndefined();
    expect(discovery.permissions).toEqual({ issues: "read" });
    expect(discovery.steps.flatMap(secrets)).toEqual([]);
    expect(job.needs).toBe("submitted-version");
    expect(job.environment).toBe("ios-release");
    expect(holds(job.if, watchInputs())).toBe(false);
    expect(holds(job.if, watchInputs(""))).toBe(false);
    expect(holds(job.if, watchInputs("1.0.0"))).toBe(true);
  });

  // INF-20607: closing needs only the built-in token, and nothing to close starts no job.
  it("closes the finished records in a job of its own with no release secrets", async () => {
    const job = jobOf(watch, "close-finished");
    expect(job.environment).toBeUndefined();
    expect(job.permissions).toEqual({ issues: "write" });
    expect(job.steps.flatMap(secrets)).toEqual([]);
    const found = (finished: string) => ({
      github: main,
      needs: { "submitted-version": { outputs: { version: "1.0.0", finished } } },
    });
    expect(holds(job.if, found("[]"))).toBe(false);
    expect(holds(job.if, found("[280,344]"))).toBe(true);
    const step = job.steps[0];
    const closed: unknown[] = [];
    await githubScript(step?.with?.script ?? "", ["github", "context", "core", "process"])(
      { rest: { issues: { update: async (request: unknown) => closed.push(request) } } },
      { repo: { owner: "infinitary-labs", repo: "infinitary-apps" } },
      { info() {} },
      { env: { FINISHED: workflowString(step?.env?.FINISHED ?? "", found("[280,344]")) } },
    );
    expect(closed).toEqual(
      [280, 344].map((issue_number) => ({
        owner: "infinitary-labs",
        repo: "infinitary-apps",
        issue_number,
        state: "closed",
        state_reason: "completed",
      })),
    );
  });

  // INF-8006: consume the pipeline's bot-authored v1 issue and event records, including older pages and closed issues.
  describe("submission journal discovery", () => {
    const marker = config.journal.recordMarkerPrefix;
    const bot = { login: "github-actions[bot]", type: "Bot" };
    const contributor = { login: "contributor", type: "User" };
    const issue = (number: number, user = bot, created_at = "2026-12-01T12:00:00Z") => ({
      number,
      user,
      created_at,
      state: "open",
      body: `Durable nonsecret recovery record for one captain-approved Infinitary App Review submission.\n\n<!-- ${marker}:v1:${number.toString(16).padStart(64, "0")}:record -->`,
    });
    const event = (
      number: number,
      id: number,
      version: string,
      kind: string,
      user = bot,
      created_at = "2026-12-01T13:00:00Z",
    ) => ({
      id,
      user,
      created_at,
      body: [
        `<!-- ${marker}:v1:${number.toString(16).padStart(64, "0")}:event -->`,
        "",
        "```json",
        JSON.stringify(
          {
            schemaVersion: 1,
            kind,
            version,
            build: "51.1",
            recordedUtc: "2026-12-01T13:00:00.000Z",
          },
          null,
          2,
        ),
        "```",
      ].join("\n"),
    });
    const discover = async (
      issuePages: ReturnType<typeof issue>[][],
      commentPages: Record<number, ReturnType<typeof event>[][]>,
    ) => {
      const discovery = jobOf(watch, "submitted-version");
      const step = discovery.steps[0];
      if (!step?.id || !step.with?.script) throw new Error("The discovery job has no journal step");
      const listForRepo = Symbol("listForRepo");
      const listComments = Symbol("listComments");
      const [owner, repo] = config.github.repository.split("/");
      const outputs: Record<string, string> = {};
      const execute = githubScript(step.with.script, ["github", "context", "core", "require"]);
      await execute(
        {
          rest: { issues: { listForRepo, listComments } },
          paginate: {
            async *iterator(route: symbol, params: { issue_number: number }) {
              if (route === listForRepo) {
                expect(params).toMatchObject({ owner, repo, state: "all" });
                for (const data of issuePages) yield { data };
              } else if (route === listComments) {
                expect(params).toMatchObject({ owner, repo });
                const pages = commentPages[params.issue_number];
                if (!pages)
                  throw new Error(
                    `GitHub refused the comments for issue ${params.issue_number} (403)`,
                  );
                for (const data of pages) yield { data };
              } else throw new Error("Unexpected GitHub route");
            },
          },
        },
        { repo: { owner, repo } },
        {
          info() {},
          setOutput(name: string, value: string) {
            outputs[name] = value;
          },
        },
        createRequire(import.meta.url),
      );
      const passed = (name: string) =>
        workflowString(discovery.outputs?.[name] ?? "", {
          steps: { [step.id as string]: { outputs } },
        });
      return { version: passed("version"), finished: passed("finished") };
    };

    it("passes the newest completed version to the protected job", async () => {
      const { version: selected } = await discover(
        [
          [issue(219), issue(218)],
          [issue(216), issue(215)],
        ],
        {
          219: [
            [
              event(219, 320, "1.11.0", "submission_completed"),
              event(219, 321, "1.11.0", "submission_failed"),
            ],
          ],
          218: [[event(218, 319, "1.9.0", "submission_completed")]],
          216: [
            [event(216, 315, "1.10.0", "submission_started")],
            [
              event(216, 316, "1.10.0", "submission_completed"),
              event(216, 317, "1.10.0", "prepared"),
            ],
          ],
          215: [[event(215, 312, "1.11.0", "submission_completed")]],
        },
      );
      const job = jobOf(watch, "watch");
      expect(holds(job.if, watchInputs(selected))).toBe(true);
      const monitor = job.steps.at(-1);
      expect(
        workflowString(monitor?.env?.APP_STORE_REVIEW_VERSION ?? "", watchInputs(selected)),
      ).toBe("1.10.0");
    });

    it("stays unarmed when there is only an unfinished submission or a lookalike", async () => {
      const { version: selected } = await discover([[issue(219), issue(218, contributor)]], {
        219: [
          [
            event(219, 320, "1.10.0", "submission_started"),
            event(219, 321, "1.10.0", "submission_completed", contributor),
            event(218, 322, "1.10.0", "submission_completed"),
          ],
        ],
        218: [[event(218, 323, "1.11.0", "submission_completed")]],
      });
      expect(selected).toBe("");
    });

    it("fails rather than arming from incomplete journal reads", async () => {
      await expect(
        discover([[issue(219), issue(218)]], {
          219: [[event(219, 320, "1.10.0", "submission_completed")]],
        }),
      ).rejects.toThrow("GitHub refused the comments for issue 218 (403)");
    });

    // INF-20607: a version's records close once its review ended or a newer version replaced it,
    // and never while the watch still waits on that version.
    describe("finished records", () => {
      // A review issue names its version by the tool's hash; these are the ones on the public issues.
      const hashes = {
        "0.25.0": "0785f5ee792d25bddd2352e42b3fb3006c47f9c8207e3569651c949a8e46838e",
        "0.27.0": "b5a71c6f06c692ae9f50403b71fe444703a29748dcc90f7cd96ea1f4501da4ba",
        "0.28.0": "5aafa1e1bed3e0eaf48fc19ba4e24178734c478d6896e0276fc67053e04e78a2",
        "0.29.0": "28944d967ed9b55d022c02897d6cf14c2caa76d9b7336ee96502dd334733f1fb",
        "0.37.0": "0833655d8d3558d77e182d6f59a193ce5158cdd289bf549139dc75e53a04747d",
      };
      const reviewed = (
        number: number,
        version: keyof typeof hashes,
        outcome: string,
        created_at: string,
        user = bot,
      ) => ({
        number,
        user,
        created_at,
        state: "open",
        body: `The configured exact Infinitary App Review target resolved.\n\n<!-- ${config.monitor.recordMarkerPrefix}:v1:${hashes[version]}:${outcome} -->`,
      });
      const submitted = (number: number, id: number, version: string, at: string) => ({
        [number]: [[event(number, id, version, "submission_completed", bot, at)]],
      });
      // The public journal on Dec 27, 2026: five versions, their submissions and Apple's answers.
      const journals = [
        issue(3086, bot, "2026-12-27T16:02:10Z"),
        issue(1588, bot, "2026-12-15T09:27:46Z"),
        issue(1138, bot, "2026-12-11T01:22:05Z"),
        issue(1048, bot, "2026-12-10T01:53:31Z"),
        issue(701, bot, "2026-12-06T20:48:32Z"),
        issue(280, bot, "2026-12-02T01:24:43Z"),
      ];
      const reviews = [
        reviewed(1710, "0.29.0", "approved", "2026-12-16T03:42:46Z"),
        reviewed(1243, "0.28.0", "approved", "2026-12-12T05:50:05Z"),
        reviewed(1123, "0.28.0", "resolved_other", "2026-12-10T19:37:18Z"),
        reviewed(812, "0.27.0", "approved", "2026-12-07T21:50:50Z"),
        reviewed(344, "0.25.0", "approved", "2026-12-02T21:30:17Z"),
      ];
      const comments = {
        ...submitted(280, 7340135656, "0.25.0", "2026-12-02T08:56:20Z"),
        ...submitted(701, 7465139007, "0.27.0", "2026-12-06T21:19:23Z"),
        ...submitted(1048, 7573697977, "0.28.0", "2026-12-10T03:14:24Z"),
        ...submitted(1138, 7614349153, "0.28.0", "2026-12-11T08:15:51Z"),
        ...submitted(1588, 7730607731, "0.29.0", "2026-12-15T09:49:02Z"),
        ...submitted(3086, 8125225088, "0.37.0", "2026-12-27T16:38:44Z"),
      };
      const finished = async (...args: Parameters<typeof discover>) =>
        (JSON.parse((await discover(...args)).finished) as number[]).sort((a, b) => a - b);

      it("finishes every replaced version's records and leaves the one in review", async () => {
        expect(await finished([[...journals, ...reviews]], comments)).toEqual([
          280, 344, 701, 812, 1048, 1123, 1138, 1243, 1588, 1710,
        ]);
      });

      it.each([
        ["approved", [3086, 3200]],
        ["resolved_other", [3086, 3200]],
        ["rejected", []],
        ["unavailable", []],
      ])(
        "closes the watched version's records on %s only when its review ended",
        async (outcome, closed) => {
          const answer = reviewed(3200, "0.37.0", outcome, "2026-12-29T00:00:00Z");
          expect(await finished([[answer, journals[0]!]], comments)).toEqual(closed);
        },
      );

      it("keeps a version submitted again after it left review", async () => {
        const withdrawn = reviewed(3050, "0.37.0", "resolved_other", "2026-12-27T12:00:00Z");
        expect(await finished([[journals[0]!, withdrawn]], comments)).toEqual([]);
      });

      it("keeps a newer version that is not submitted yet", async () => {
        const newer = issue(3300, bot, "2026-12-30T00:00:00Z");
        expect(
          await finished([[newer, journals[0]!]], {
            ...comments,
            3300: [[event(3300, 8200000000, "0.38.0", "prepared", bot, "2026-12-30T00:00:00Z")]],
          }),
        ).toEqual([]);
      });

      // INF-20607, the whole rule: a record closes exactly when the bot wrote it, it is open, its
      // version has a bot journal, and that version's review ended or a newer version replaced it.
      // Every case of two versions, each with one journal and at most one review issue.
      it("closes exactly the finished records in every case of two versions", async () => {
        const writers = ["open", "closed", "person"] as const;
        const outcomes = ["approved", "resolved_other", "rejected", "unavailable"] as const;
        const submitted = "2026-12-10T00:00:00Z";
        const reviewCases = [
          undefined,
          ...outcomes.flatMap((outcome) =>
            ["2026-12-09T00:00:00Z", "2026-12-11T00:00:00Z"].flatMap((at) =>
              writers.map((writer) => ({ outcome, at, writer })),
            ),
          ),
        ];
        const cases = writers.flatMap((writer) =>
          ["prepared", "submission_started", "submission_completed", "submission_failed"].flatMap(
            (kind) => reviewCases.map((answer) => ({ writer, kind, answer })),
          ),
        );
        const written = <T>(record: T, writer: (typeof writers)[number]) => ({
          ...record,
          state: writer === "closed" ? "closed" : "open",
        });
        const author = (writer: string) => (writer === "person" ? contributor : bot);
        const wrong: unknown[] = [];
        for (const older of cases) {
          for (const newer of cases) {
            const pair = [
              { ...older, version: "0.25.0" as const, journal: 1, review: 3 },
              { ...newer, version: "0.37.0" as const, journal: 2, review: 4 },
            ];
            const page = pair.flatMap(({ version, journal, review, writer, answer }) => [
              written(issue(journal, author(writer)), writer),
              ...(answer
                ? [
                    written(
                      reviewed(review, version, answer.outcome, answer.at, author(answer.writer)),
                      answer.writer,
                    ),
                  ]
                : []),
            ]);
            const events = Object.fromEntries(
              pair.map(({ version, journal, kind }) => [
                journal,
                [[event(journal, journal, version, kind, bot, submitted)]],
              ]),
            );
            const watched = pair
              .filter((each) => each.writer !== "person" && each.kind === "submission_completed")
              .at(-1)?.version;
            const expected = pair.flatMap((each) => {
              if (each.writer === "person") return [];
              const ended =
                each.kind === "submission_completed" &&
                (each.answer?.outcome === "approved" ||
                  each.answer?.outcome === "resolved_other") &&
                each.answer.writer !== "person" &&
                each.answer.at > submitted;
              const replaced = each.version === "0.25.0" && watched === "0.37.0";
              if (!ended && !replaced) return [];
              return [
                ...(each.writer === "open" ? [each.journal] : []),
                ...(each.answer?.writer === "open" ? [each.review] : []),
              ];
            });
            const closes = await finished([page], events);
            if (String(closes) !== String(expected.sort((a, b) => a - b))) {
              wrong.push({ older, newer, closes, expected });
            }
          }
        }
        expect(cases).toHaveLength(300);
        expect(wrong.slice(0, 3)).toEqual([]);
      }, 120_000);

      it("leaves what a person wrote and what is already closed", async () => {
        const lookalike = reviewed(3201, "0.37.0", "approved", "2026-12-29T00:00:00Z", contributor);
        const older = reviewed(344, "0.25.0", "approved", "2026-12-02T21:30:17Z", contributor);
        const done = { ...issue(280, bot, "2026-12-02T01:24:43Z"), state: "closed" };
        expect(await finished([[journals[0]!, lookalike, older, done]], comments)).toEqual([]);
      });
    });
  });
});
