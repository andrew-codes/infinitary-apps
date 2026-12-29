import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  EMULATOR_ACTION,
  EMULATOR_PACKAGES,
  installSdkPackages,
} from "../scripts/android-sdk-install.ts";
import { loadYamlFile } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

type Step = {
  id?: string;
  name?: string;
  if?: string;
  uses?: string;
  run?: string;
  with?: Record<string, unknown>;
};

// What sdkmanager printed when the emulator action's download of the system image arrived corrupt (android.yml run
// 49692494387, job 9 of 20); the emulator never booted and no journey ran. sdkmanager exits 1 on it.
const CORRUPT_DOWNLOAD =
  "Warning: An error occurred while preparing SDK package Google APIs Intel x86_64 Atom System Image: Error on ZipFile unknown archive.";

/**
 * A stand-in sdkmanager that records each call's arguments and, for its first `corrupt` calls, prints the corrupt
 * download's warning and exits 1 as the real one does; every later call installs and exits 0.
 */
function sdkmanager(corrupt: number): { path: string; calls: () => string[] } {
  const folder = scratchDir("android-sdk-install-");
  const path = join(folder, "sdkmanager");
  const calls = join(folder, "calls");
  writeFileSync(calls, "");
  writeFileSync(
    path,
    [
      "#!/bin/sh",
      `echo "$*" >> '${calls}'`,
      // Unquoted, so the shell drops the spaces macOS's wc pads its count with.
      `if [ $(wc -l < '${calls}') -le ${corrupt} ]; then echo '${CORRUPT_DOWNLOAD}'; exit 1; fi`,
      "",
    ].join("\n"),
  );
  chmodSync(path, 0o755);
  return { path, calls: () => readFileSync(calls, "utf8").split("\n").filter(Boolean) };
}

const IMAGE_AND_EMULATOR = ["emulator", "system-images;android-36;google_apis;x86_64"];

it("installs again after a corrupt download and goes on", async () => {
  const stand = sdkmanager(1);
  const lines: string[] = [];

  await installSdkPackages({
    sdkmanager: stand.path,
    packages: IMAGE_AND_EMULATOR,
    pauseMs: 0,
    log: (line) => lines.push(line),
  });

  expect(stand.calls()).toEqual([
    "--install emulator system-images;android-36;google_apis;x86_64 --channel=0",
    "--install emulator system-images;android-36;google_apis;x86_64 --channel=0",
  ]);
  expect(lines).toEqual(["sdkmanager exited with 1 on try 1 of 3; trying again in 0 s."]);
});

it("fails after its last try when every download arrives corrupt", async () => {
  const stand = sdkmanager(3);

  await expect(
    installSdkPackages({
      sdkmanager: stand.path,
      packages: IMAGE_AND_EMULATOR,
      pauseMs: 0,
      log: () => {},
    }),
  ).rejects.toThrow(
    "sdkmanager exited with 1 on each of its 3 tries to install emulator system-images;android-36;google_apis;x86_64",
  );
  expect(stand.calls()).toHaveLength(3);
});

// The daily fill (check-images.yml) and a request's sdk job install the packages once and keep them in the Actions cache;
// no journeys job downloads them from Google (INF-16590, the captain's package_checks pick).
it("restores the emulator action's packages from the cache before the action runs, whenever it runs", () => {
  const { jobs } = loadYamlFile(".github/workflows/android.yml") as {
    jobs: { journeys: { needs: string[]; steps: Step[] }; sdk: { steps: Step[] } };
  };
  const steps = jobs.journeys.steps;
  const restore = steps.findIndex((step) => step.uses === "./.github/actions/android-sdk");
  const avd = steps.findIndex((step) => step.name === "Make the emulator shape's AVD");
  const emulator = steps.findIndex((step) => step.id === "emulator");
  const action = steps[emulator];

  expect(restore).toBeGreaterThan(-1);
  expect(restore).toBeLessThan(avd);
  expect(avd).toBeLessThan(emulator);
  expect(steps[restore]?.if).toBe(action?.if);
  expect(steps[restore]?.with?.fill).toBeUndefined();
  expect(steps.some((step) => step.run === "node scripts/android-sdk-install.ts")).toBe(false);
  expect(jobs.journeys.needs).toContain("sdk");
  expect(
    jobs.sdk.steps.find((step) => step.uses === "./.github/actions/android-sdk")?.with?.fill,
  ).toBe(true);
  // EMULATOR_PACKAGES copies this commit's install list; another commit may install other packages.
  expect(action?.uses, "read the new commit's src/sdk-installer.ts into EMULATOR_PACKAGES").toBe(
    EMULATOR_ACTION,
  );
  const level = action?.with?.["api-level"];
  expect(EMULATOR_PACKAGES).toContain(`platforms;android-${level}`);
  expect(EMULATOR_PACKAGES).toContain(
    `system-images;android-${level};${action?.with?.target};${action?.with?.arch}`,
  );
});

it("caches every folder the emulator packages install, and installs them with the retrying script", () => {
  const action = loadYamlFile(".github/actions/android-sdk/action.yml") as {
    runs: { steps: Step[] };
  };
  const listing = action.runs.steps.find((step) => step.id === "sdk")?.run ?? "";
  // sdkmanager puts "build-tools;37.0.0" in build-tools/37.0.0 and a system image in system-images/<api level>.
  for (const name of EMULATOR_PACKAGES) {
    const [kind, version] = name.split(";");
    expect(listing).toContain(
      version && kind !== "system-images"
        ? `${kind}/${version}`
        : kind === "system-images"
          ? `system-images/${version}`
          : kind,
    );
  }
  expect(action.runs.steps.find((step) => step.id === "install")?.run).toBe(
    "node scripts/android-sdk-install.ts",
  );
});

it("installs the same packages before the release launch check's emulator starts", () => {
  const { jobs } = loadYamlFile(".github/workflows/android-release-launch.yml") as {
    jobs: { launch: { steps: Step[] } };
  };
  const steps = jobs.launch.steps;
  const install = steps.findIndex((step) => step.run === "node scripts/android-sdk-install.ts");
  const emulator = steps.findIndex((step) => step.id === "emulator");
  const action = steps[emulator];

  expect(install).toBeGreaterThan(-1);
  expect(install).toBeLessThan(emulator);
  expect(steps[install]?.if).toBe(action?.if);
  expect(action?.uses).toBe(EMULATOR_ACTION);
  const level = action?.with?.["api-level"];
  expect(EMULATOR_PACKAGES).toContain(
    `system-images;android-${level};${action?.with?.target};${action?.with?.arch}`,
  );
});
