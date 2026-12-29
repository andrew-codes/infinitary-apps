import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { hostEnv } from "../src/core/hostEnv";
import { loadYamlFile, workflowValue } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

// INF-16590, the captain's package_checks pick (offline-image): a fill downloads what a check installs into an image,
// the check installs from it with nothing left to download, and a fill that fails leaves the last good image.

const FILL = ".github/actions/linux-check-image/fill.sh";
const STORE_CASE = "scripts/linux-store-case.sh";

function stand(root: string, programs: Record<string, string>) {
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  for (const [name, body] of Object.entries(programs)) {
    writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  }
  return bin;
}

// INF-16777: apt-get --no-download takes only what apt's archives folder holds under apt's own name, so in the
// filled Ubuntu images it refused the package file itself ("Internal Error, Pathname to install is not absolute
// 'infinitary_0.8.21~alpha.247_amd64.deb'", exit 100) after installing every dependency.
it("installs a store case's packages with nothing left to download", () => {
  const root = scratchDir("inf-store-case-");
  const calls = join(root, "calls");
  const installed = join(root, "installed");
  const archives = join(root, "archives");
  mkdirSync(archives);
  writeFileSync(installed, "");
  // The published alpha 247 package, as apt read it in that image: infinitary amd64 0.8.21~alpha.247.
  const deb = join(root, "infinitary-0.8.21-alpha.247-linux-amd64.deb");
  writeFileSync(deb, "the package's own bytes");
  const bin = stand(root, {
    // The image's lists name kwallet6; apt-get records what it installs, as dpkg would, and what the archives
    // folder holds when it installs a package file.
    "apt-cache": '[[ "$3" == kwallet6 ]]',
    "apt-config": "echo \"archives='$ARCHIVES/'\"",
    "apt-get": [
      'echo "apt-get $*" >> "$CALLS"; echo "${@: -1}" >> "$INSTALLED"',
      'if [[ "$*" == *.deb ]]; then ls "$ARCHIVES" >> "$CALLS"; fi',
    ].join("\n"),
    "dpkg-deb":
      'case "$3" in Package) echo infinitary ;; Version) echo 0.8.21~alpha.247 ;; Architecture) echo amd64 ;; esac',
    "dpkg-query": 'grep -qx "${@: -1}" "$INSTALLED" && printf "ii " || printf "un "',
  });
  const result = spawnSync("bash", [STORE_CASE, deb, "kwallet"], {
    encoding: "utf8",
    env: {
      ...hostEnv(),
      PATH: `${bin}:${hostEnv().PATH}`,
      CALLS: calls,
      INSTALLED: installed,
      ARCHIVES: archives,
    },
    timeout: 10_000,
  });
  expect(result.error).toBeUndefined();
  expect(result.stderr).toBe("");
  expect(readFileSync(calls, "utf8").trim().split("\n")).toEqual([
    "apt-get install -y --no-download --no-install-recommends kwallet6",
    `apt-get install -y --no-download ${deb}`,
    "infinitary_0.8.21~alpha.247_amd64.deb",
  ]);
  expect(readFileSync(join(archives, "infinitary_0.8.21~alpha.247_amd64.deb"), "utf8")).toBe(
    "the package's own bytes",
  );
  expect(result.stdout).toBe("store: kwallet6\nbefore: kwallet6\nafter: kwallet6\n");
});

function fill(failOn: string | null) {
  const root = scratchDir("inf-fill-");
  const calls = join(root, "calls");
  const packages = join(root, "packages");
  mkdirSync(packages);
  writeFileSync(join(packages, "infinitary.deb"), "");
  const out = join(root, "out", "image.tar");
  const bin = stand(root, {
    // docker pull and run succeed; exec fails on the command FAIL_ON names; save writes the file it is given.
    docker: [
      'echo "docker $*" >> "$CALLS"',
      'if [[ "$1" == exec && -n "$FAIL_ON" && "$*" == *"$FAIL_ON"* ]]; then exit 1; fi',
      'if [[ "$1" == save ]]; then echo image > "$4"; fi',
    ].join("\n"),
  });
  const result = spawnSync("bash", [FILL, "ubuntu", "ubuntu:26.04", packages, out], {
    encoding: "utf8",
    env: {
      ...hostEnv(),
      PATH: `${bin}:${hostEnv().PATH}`,
      CALLS: calls,
      FAIL_ON: failOn ?? "",
      TOOLING: process.cwd(),
    },
    timeout: 20_000,
  });
  expect(result.error).toBeUndefined();
  const made = existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : [];
  return { status: result.status, calls: made, written: existsSync(out) };
}

it("downloads the package's dependencies into the image, then saves it", () => {
  const { status, calls, written } = fill(null);
  expect(status).toBe(0);
  expect(written).toBe(true);
  const downloads = calls.filter((call) => call.includes("--download-only"));
  expect(downloads.some((call) => call.includes("infinitary.deb"))).toBe(true);
  const last = calls.map((call) => call.split(" ")[1]);
  expect(last.indexOf("commit")).toBeGreaterThan(last.lastIndexOf("exec"));
  expect(last.indexOf("save")).toBeGreaterThan(last.indexOf("commit"));
});

it("saves nothing when a download fails, so the last good image stays", () => {
  const { status, calls, written } = fill("update -qq");
  expect(status).not.toBe(0);
  expect(written).toBe(false);
  expect(
    calls.some((call) => call.startsWith("docker commit") || call.startsWith("docker save")),
  ).toBe(false);
});

// INF-17503: main's fill read alpha.257's packages after the packaging files had begun to recommend the TPM libraries,
// and kept those images under the new files' key, so alpha run 254's Ubuntu checks, which download nothing, stopped on
// "Unable to fetch some archives" (exit 100).
type FillStep = { id?: string; if?: string; uses?: string; run?: string };
const fillSteps = (
  loadYamlFile(".github/workflows/check-images.yml") as { jobs: { linux: { steps: FillStep[] } } }
).jobs.linux.steps;

/** Runs the daily fill's fetch on main, `change` committed since the newest alpha, 0.8.21-alpha.257. */
function dailyFill(change: { file: string; text: string }) {
  const root = scratchDir("inf-daily-fill-");
  const main = join(root, "main");
  const checkout = join(root, "checkout");
  const temp = join(root, "temp");
  const output = join(root, "output");
  mkdirSync(temp);
  writeFileSync(output, "");
  const run = (cwd: string, command: string, args: string[], env: Record<string, string> = {}) => {
    const result = spawnSync(command, args, {
      cwd,
      encoding: "utf8",
      env: { ...hostEnv(), ...env },
      timeout: 20_000,
    });
    expect(result.status, result.stderr).toBe(0);
    return result.stdout;
  };
  const commit = (message: string) => {
    run(main, "git", ["add", "-A"]);
    run(main, "git", [
      ...["-c", "user.name=main", "-c", "user.email=main@example.com"],
      ...["commit", "-q", "--no-verify", "-m", message],
    ]);
  };
  for (const folder of ["scripts", "packaging"]) mkdirSync(join(main, folder), { recursive: true });
  for (const file of [
    "scripts/fetch-published-linux-packages.sh",
    "packaging/release-source.json",
  ]) {
    copyFileSync(file, join(main, file));
  }
  writeFileSync(
    join(main, "electron-builder.linux.yml"),
    "deb:\n  recommends:\n    - libappindicator3-1\n",
  );
  run(main, "git", ["init", "-q", "-b", "main"]);
  commit("alpha.257");
  run(main, "git", ["tag", "v0.8.21-alpha.257"]);
  writeFileSync(join(main, change.file), change.text);
  commit("the change since");
  run(root, "git", ["clone", "-q", "--no-tags", "--depth=1", `file://${main}`, checkout]);

  const bin = stand(root, {
    // The release source: its builds file, or the package it is asked to write.
    curl: [
      'while (($#)); do if [[ "$1" == -o ]]; then echo package > "$2"; exit; fi; shift; done',
      `echo '{"channels":{"alpha":{"version":"0.8.21-alpha.257"}}}'`,
    ].join("\n"),
    // The recipe the script renders from the package.
    node: "exit 0",
  });
  const step = fillSteps.find((each) => each.id === "packages");
  run(checkout, "bash", ["-e", "-c", step?.run ?? "exit 1"], {
    PATH: `${bin}:${hostEnv().PATH}`,
    CHIP: "arm64",
    RUNNER_TEMP: temp,
    GITHUB_OUTPUT: output,
  });
  const outputs = Object.fromEntries(
    readFileSync(output, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => line.split("=")),
  );
  const fillStep = fillSteps.find((each) => each.uses?.endsWith("/linux-check-image"));
  const packages = join(temp, "linux-packages");
  return {
    fetched: existsSync(packages) ? readdirSync(packages).sort() : [],
    fills: Boolean(workflowValue(fillStep?.if ?? "true", { steps: { packages: { outputs } } })),
  };
}

it("fills from the newest alpha's packages while main's packaging files are the ones it was built from", () => {
  expect(dailyFill({ file: "README.md", text: "A change no package carries.\n" })).toEqual({
    fetched: [
      "infinitary-0.8.21-alpha.257-linux-aarch64.rpm",
      "infinitary-0.8.21-alpha.257-linux-arm64.deb",
    ],
    fills: true,
  });
});

it("fills no image from the newest alpha's packages once main's name another dependency", () => {
  const text =
    "deb:\n  recommends:\n    - libappindicator3-1\n    - libtss2-rc0t64 | libtss2-rc0\n";
  expect(dailyFill({ file: "electron-builder.linux.yml", text })).toEqual({
    fetched: [],
    fills: false,
  });
});
