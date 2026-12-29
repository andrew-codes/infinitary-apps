import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { basename, dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hostEnv } from "../src/core/hostEnv";
import { publicationCheckout } from "./helpers/publicationCheckout";
import {
  loadYamlFile,
  root,
  signedChannel,
  type ChannelWorkflow as Workflow,
  workflowString,
} from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

// INF-2267: portable workflow contracts keep the integration cohort and its isolation;
// native executable and bundle checks remain in the Mac-listed release-contract file.

// Preserve the original release-contract budget; discovery keeps its explicit budget.
vi.setConfig({ testTimeout: 10_000 });

/**
 * The publication job's fetch-back as the virtual Mac runs it: one step
 * reads every place's copies at once (INF-4347's review: one after another
 * they took 3.3, 3.0, 1.7 and 0.8 minutes of each alpha). Alpha run
 * 42565170037 failed its tap check when GitHub, during its own incident,
 * answered six keyless requests for the tap's Ubuntu package 504 in a row,
 * though every copy was right (INF-3224). The step runs here in a scratch
 * checkout, with the workflow's own script and fetcher where the job's
 * tooling checkout keeps them and the real curl, shasum and Linux recipe
 * renderer, against a stand-in release server that holds every place's copies
 * and answers a file the way GitHub did before it serves it. The record is
 * read through a stand-in gh, which fetches from the same server.
 */
describe("the publication job's fetch-back", () => {
  const release = loadYamlFile(".github/workflows/release.yml") as Workflow;
  const verify = loadYamlFile(".github/workflows/verify.yml") as Workflow;
  const { jobOf, step } = signedChannel(release, verify);
  // Alpha run 42565170037's names and the places it fetched back from.
  const version = "0.6.5-alpha.378";
  const tag = `v${version}`;
  const zipName = `Infinitary-${version}-universal.zip`;
  const dmgName = `Infinitary-${version}-mac-universal.dmg`;
  const debName = `infinitary-${version}-linux-amd64.deb`;
  const token = "a-token-that-only-reads";
  const places = {
    record: `/record/${tag}`,
    cloudflare: `/releases/v${version}`,
    tap: `/infinitary-labs/homebrew-tap/releases/download/infinitary-alpha-v${version}`,
    "old-tap": `/kunchenguid/homebrew-tap/releases/download/firstmate-3000-alpha-v${version}`,
  } as const;
  type Place = keyof typeof places;
  const every = Object.keys(places) as Place[];
  const placeOf = (path: string) => every.find((place) => path.startsWith(`${places[place]}/`));
  const shaOf = (body: Buffer | string) => createHash("sha256").update(body).digest("hex");

  let server: Server;
  let asked: string[];
  // What the server answers a path before it serves the file, in order.
  let answers: Record<string, number[]>;
  // The release's files, set by each run before the step asks for them.
  let files: Record<string, Buffer>;
  // While set, each place's first request waits until every place in it has
  // asked; a place that never asks breaks the wait, and the server then
  // refuses every request, as a check run one place after another would meet.
  let together: { places: Set<Place>; waiting: (() => void)[]; broken: boolean } | null;

  /** A published file, or its checksum sidecar as the upload job writes it. */
  const bodyOf = (name: string) => {
    const file = name.replace(/\.sha256$/, "");
    const body = files[file];
    if (body === undefined || file === name) return body;
    return Buffer.from(`${shaOf(body)}  ${file}\n`);
  };

  beforeEach(async () => {
    asked = [];
    answers = {};
    files = {};
    together = null;
    server = createServer((request, response) => {
      const path = request.url ?? "";
      asked.push(path);
      const answer = () => {
        const body = bodyOf(basename(path));
        response.statusCode = together?.broken
          ? 404
          : (answers[path]?.shift() ?? (body === undefined ? 404 : 200));
        response.end(response.statusCode === 200 ? body : "");
      };
      const place = placeOf(path);
      if (!together || together.broken || !place || !together.places.delete(place)) return answer();
      together.waiting.push(answer);
      if (together.places.size === 0) for (const waiting of together.waiting.splice(0)) waiting();
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  /**
   * The fetch-back step as its job runs it, with the job's and the step's own
   * environment, in a release whose every place is switched on: direct
   * downloads and the old-cask switch.
   */
  async function fetchBack(pauses: Record<string, string>) {
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const folder = scratchDir("infinitary-fetch-back-");
    const { checkout, bin, log, gated } = publicationCheckout(folder);
    const temp = join(folder, "temp");
    mkdirSync(join(temp, "expected"), { recursive: true });
    const packages = join(folder, "packages");
    const linux = join(folder, "linux");
    mkdirSync(packages);
    for (const name of [
      debName,
      `infinitary-${version}-linux-x86_64.rpm`,
      `infinitary-${version}-linux-x86_64.AppImage`,
      `infinitary-${version}-linux-arm64.deb`,
      `infinitary-${version}-linux-aarch64.rpm`,
      `infinitary-${version}-linux-arm64.AppImage`,
    ])
      writeFileSync(join(packages, name), `the package ${name}`);
    const rendered = spawnSync(
      process.execPath,
      [
        join(root, "scripts", "linux-recipes.ts"),
        "release",
        "--version",
        version,
        "--packages",
        packages,
        "--out",
        linux,
      ],
      { encoding: "utf8", env: { ...hostEnv(), RECIPE_HOST: "downloads" } },
    );
    expect(rendered.status, rendered.stderr).toBe(0);
    const linuxNames = readFileSync(join(linux, "assets.txt"), "utf8").trim().split("\n");
    files = {
      [zipName]: Buffer.from("the signed zip"),
      [dmgName]: Buffer.from("the disk image"),
      // INF-5230's piece 1: an alpha's Windows installer, on the record and Cloudflare only.
      [`Infinitary-${version}-windows-x64-setup.exe`]: Buffer.from("the Windows installer"),
      [`Infinitary-${version}-windows-x64.zip`]: Buffer.from("the Windows app zip"),
      ...Object.fromEntries(linuxNames.map((name) => [name, readFileSync(join(linux, name))])),
    };
    // The upload job's list and the Linux names, as the job's earlier step writes them.
    writeFileSync(
      join(temp, "expected", "files.sha256"),
      Object.entries(files)
        .map(([name, body]) => `${shaOf(body)}  ${name}\n`)
        .join(""),
    );
    writeFileSync(
      join(temp, "expected", "linux.txt"),
      linuxNames.map((name) => `${name}\n`).join(""),
    );
    // The record's reader: gh release download, from the stand-in server.
    writeFileSync(
      join(bin, "gh"),
      [
        "#!/bin/bash",
        `echo "gh token=\${GH_TOKEN:+set} $*" >> "${log}"`,
        '[[ "$1 $2" == "release download" ]] || exit 1',
        "TAG=$3; shift 3; PATTERNS=()",
        'while (($#)); do case $1 in --repo) shift 2 ;; --pattern) PATTERNS+=("$2"); shift 2 ;; --dir) DIR=$2; shift 2 ;; *) exit 1 ;; esac; done',
        `for NAME in "\${PATTERNS[@]}"; do curl --silent --fail --output "$DIR/$NAME" "${origin}/record/$TAG/$NAME" || exit 1; done`,
      ].join("\n"),
      { mode: 0o755 },
    );
    const resolve = {
      channel: "alpha",
      dry_run: "false",
      old_cask: "true",
      version,
      tag_name: tag,
      zip_name: zipName,
      download_base: `${origin}/`,
      download_url: `${origin}${places.tap}/${zipName}`,
      old_download_url: `${origin}${places["old-tap"]}/${zipName}`,
    };
    const contexts = {
      needs: { resolve: { outputs: resolve }, release: { outputs: { direct: "true" } } },
      secrets: { GITHUB_TOKEN: token },
    };
    const env = (values: Record<string, string> | undefined) =>
      Object.fromEntries(
        Object.entries(values ?? {}).map(([name, value]) => [
          name,
          workflowString(value, contexts),
        ]),
      );
    const found = step("fetch-back");
    const outputs = join(temp, "outputs");
    const child = spawn("bash", ["--noprofile", "--norc", "-e", "-c", found.run ?? ""], {
      cwd: checkout,
      env: {
        ...hostEnv(),
        PATH: `${bin}:${hostEnv().PATH}`,
        HOME: folder,
        ...env(jobOf(release, "publish").env),
        ...env(found.env),
        APP_NAME: "Infinitary.app",
        GITHUB_REPOSITORY: "infinitary-labs/infinitary",
        GITHUB_OUTPUT: outputs,
        RUNNER_TEMP: temp,
        ...pauses,
      },
    });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    const status = await new Promise<number | null>((done) => child.on("close", done));
    const outcomes = existsSync(outputs) ? readFileSync(outputs, "utf8").trim().split("\n") : [];
    return { status, output, outcomes, gated: gated(), linux: join(temp, "linux-release") };
  }

  /** The files a place holds: the disk image, Windows installer and Windows zip only on the record and Cloudflare. */
  const windowsZipName = `Infinitary-${version}-windows-x64.zip`;
  const heldBy = (place: Place) =>
    Object.keys(files).filter(
      (name) =>
        place === "record" ||
        place === "cloudflare" ||
        (name !== dmgName && name !== windowsZipName && !name.endsWith(".exe")),
    );

  /** Each Mac gate that ran, with the folder it read, whatever order the places ran in. */
  const gatesRun = (gated: string[]) =>
    gated
      .filter((line) => !line.startsWith("gh "))
      .map((line) => {
        const [gate, , target] = line.split(" ");
        return `${gate} ${basename(dirname(target ?? ""))}`;
      })
      .sort();
  const everyGate = [
    "check-app-launch.sh homebrew-extract",
    "check-app-launch.sh public-extract",
    "check-app-launch.sh recorded-extract",
    "verify-app.sh homebrew-extract",
    "verify-app.sh public-extract",
    "verify-app.sh recorded-extract",
    "verify-mac-dmg.sh public-verify",
    "verify-mac-dmg.sh recorded-verify",
  ];

  it("reads every place at once, checks each copy, and hands the token only to the record's reader", async () => {
    // Each place's first request waits for every other place's.
    together = { places: new Set(every), waiting: [], broken: false };
    const breaker = setTimeout(() => {
      if (!together || together.places.size === 0) return;
      together.broken = true;
      for (const waiting of together.waiting.splice(0)) waiting();
    }, 8_000);
    // A refusal is not tried again after a pause, so a broken wait fails at once.
    const { status, output, outcomes, gated, linux } = await fetchBack({
      FETCH_REFUSAL_PAUSE_SECONDS: "0",
    });
    clearTimeout(breaker);
    expect(status, output).toBe(0);
    expect(together.broken, "a place asked only after another place's check ended").toBe(false);
    expect(outcomes).toEqual(every.map((place) => `${place}=passed`));
    for (const place of every)
      for (const name of heldBy(place)) {
        expect(asked).toContain(`${places[place]}/${name}`);
        expect(asked).toContain(`${places[place]}/${name}.sha256`);
      }
    // No tap carries the Windows installer or the Windows app zip, so neither tap's check asks for them.
    for (const place of ["tap", "old-tap"] as const) {
      expect(
        asked.filter((path) => path.startsWith(`${places[place]}/`) && /\.exe/.test(path)),
      ).toEqual([]);
      expect(
        asked.filter(
          (path) => path.startsWith(`${places[place]}/`) && path.includes(windowsZipName),
        ),
      ).toEqual([]);
    }
    expect(output.match(new RegExp(`${zipName.replaceAll(".", "\\.")}: OK`, "g"))).toHaveLength(4);
    // The Mac gates ran on what came back from each place but Firstmate 3000's.
    expect(gatesRun(gated)).toEqual(everyGate);
    for (const line of gated.filter((each) => each.split(" ")[0]?.endsWith(".sh")))
      expect(line, "a check other than the record's reader held the token").toMatch(/^\S+ token= /);
    const reads = gated.filter((line) => line.startsWith("gh "));
    expect(reads).toHaveLength(Object.keys(files).length);
    for (const line of reads) expect(line).toMatch(/^gh token=set release download /);
    // The Linux release the tap writer and the feeds read is laid out from the record's copies.
    for (const name of readFileSync(join(linux, "assets.txt"), "utf8").trim().split("\n"))
      expect(shaOf(readFileSync(join(linux, name))), name).toBe(shaOf(files[name] ?? ""));
    expect(output).toContain(
      "fetch-back-copies: every copy on record cloudflare tap old-tap passed",
    );
  }, 20_000);

  it.each(["cloudflare", "tap", "old-tap"] as const)(
    "%s waits out the release server's 504s while every place is still checked",
    async (place) => {
      // GitHub's reading in run 42565170037: the Ubuntu package's first try
      // and its five retries all answered 504.
      const deb = `${places[place]}/${debName}`;
      answers[deb] = [504, 504, 504, 504, 504, 504];
      const { status, output, outcomes, gated } = await fetchBack({ FETCH_PAUSE_SECONDS: "0" });
      expect(status, output).toBe(0);
      expect(asked.filter((path) => path === deb)).toHaveLength(7);
      expect(output.match(/gave HTTP 504 after \d+s; the host is not answering/g)).toHaveLength(6);
      expect(outcomes).toEqual(every.map((each) => `${each}=passed`));
      for (const each of every)
        for (const name of heldBy(each)) expect(asked).toContain(`${places[each]}/${name}`);
      expect(gatesRun(gated)).toEqual(everyGate);
    },
  );

  it("fails naming the place whose copy is refused, or whose host is still not answering once its patience is spent", async () => {
    // A 404 is the answer a private or missing asset gets: no patience covers it.
    const deb = `${places.tap}/${debName}`;
    answers[deb] = [404, 404, 404, 404, 404, 404, 404];
    const refused = await fetchBack({
      FETCH_PATIENCE_SECONDS: "3600",
      FETCH_PAUSE_SECONDS: "0",
      FETCH_REFUSAL_PAUSE_SECONDS: "0",
    });
    expect(refused.status).not.toBe(0);
    expect(refused.output).toContain(`${deb} answered HTTP 404 on six tries`);
    expect(refused.output).toContain("fetch-back-copies: tap failed; nothing moves");
    expect(asked.filter((path) => path === deb)).toHaveLength(6);
    // The other places were still read and checked; the tap's app was not gated.
    expect(refused.outcomes).toEqual([
      "record=passed",
      "cloudflare=passed",
      "tap=failed",
      "old-tap=passed",
    ]);
    expect(gatesRun(refused.gated)).toEqual(everyGate.filter((gate) => !gate.includes("homebrew")));

    asked = [];
    answers = { [deb]: [504, 504] };
    const unanswered = await fetchBack({ FETCH_PATIENCE_SECONDS: "0", FETCH_PAUSE_SECONDS: "0" });
    expect(unanswered.status).not.toBe(0);
    expect(unanswered.output).toMatch(
      /still gave HTTP 504 after \d+s of waiting; the host is not answering, so the file is unchecked/,
    );
    expect(asked.filter((path) => path === deb)).toHaveLength(1);
    expect(unanswered.outcomes).toContain("tap=failed");
    expect(gatesRun(unanswered.gated)).toEqual(
      everyGate.filter((gate) => !gate.includes("homebrew")),
    );
  });
});
