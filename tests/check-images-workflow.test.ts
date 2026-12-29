import { expect, it } from "vitest";
import { loadYamlFile } from "./helpers/releaseWorkflows";

// The captain picked offline-image for the Linux package checks (INF-16590): a daily fill keeps each system's image,
// with every package its check installs, in the Actions cache, and the checks restore it instead of pulling an image
// and reading mirrors (docs/linux-packages.md, "The images").

type Entry = { chip?: string; system: string; image?: string; runner?: string };
type Step = { name?: string; uses?: string; run?: string; with?: Record<string, unknown> };
type CheckJob = { steps: Step[]; strategy: { matrix: { include: Entry[] } } };

const packages = loadYamlFile(".github/workflows/linux-packages.yml") as {
  jobs: { check: CheckJob; "check-arm64": CheckJob };
};
const fill = loadYamlFile(".github/workflows/check-images.yml") as {
  on: { schedule: { cron: string }[]; push: { paths: string[]; branches: string[] } };
  jobs: { linux: { strategy: { matrix: { include: Entry[] } } } };
};

const checked = (chip: string, job: CheckJob) =>
  job.strategy.matrix.include.flatMap((entry) =>
    entry.image ? [`${chip} ${entry.system} ${entry.image}`] : [],
  );

it("fills the image of every container check linux-packages.yml runs, on each chip", () => {
  const filled = fill.jobs.linux.strategy.matrix.include.map(
    (entry) => `${entry.chip} ${entry.system} ${entry.image}`,
  );
  expect(filled.sort()).toEqual(
    [
      ...checked("x64", packages.jobs.check),
      ...checked("arm64", packages.jobs["check-arm64"]),
    ].sort(),
  );
});

it("fills daily and when a push to main changes the packages' files or their dependency list", () => {
  expect(fill.on.schedule).toHaveLength(1);
  expect(fill.on.push.branches).toEqual(["main"]);
  expect(fill.on.push.paths).toEqual(
    expect.arrayContaining(["electron-builder.linux.yml", "packaging/linux/**"]),
  );
});

it.for(["check", "check-arm64"] as const)(
  "restores the filled image in the %s job and pulls and retries nothing there",
  (name) => {
    const steps = packages.jobs[name].steps;
    const image = steps.filter((step) => step.uses?.endsWith("/linux-check-image"));
    expect(image).toHaveLength(1);
    expect(image[0]?.with?.system).toBe("${{ matrix.system }}");
    expect(image[0]?.with?.packages).toBe("${{ runner.temp }}/linux-packages");
    for (const step of steps) {
      expect(step.run ?? "").not.toMatch(/docker pull|package-check-attempts|apt-next-mirror/);
    }
  },
);
