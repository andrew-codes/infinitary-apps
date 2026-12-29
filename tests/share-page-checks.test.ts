import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  buildSharePage,
  SHARE_FRAME_ORIGIN,
  SHARE_PAGE_ORIGIN,
  TURNSTILE_SCRIPT,
  TURNSTILE_SITE,
} from "../scripts/build-share-page.ts";
import { CATALOG_DIR, COMPILED_PATH, readCatalogFiles } from "../scripts/generate-messages.ts";
import { pullRequestPaths } from "../scripts/own-files-checks.ts";
import { hostEnv } from "../src/core/hostEnv";
import { loadYamlFile, workflowString } from "./helpers/releaseWorkflows";
import { scratchDir } from "./helpers/scratchDirs";

const WORKFLOW = ".github/workflows/share-page.yml";

// INF-19179: one browser per machine, with both existing widths and one worker for the collector.
it("partitions the Playwright projects by browser without dropping a width", () => {
  const { jobs } = loadYamlFile(WORKFLOW) as {
    jobs: {
      browsers: {
        strategy: { matrix: { include: Record<string, string>[] } };
        steps: { env?: { SHARE_PAGE_BROWSER?: string } }[];
      };
    };
  };
  const { strategy, steps } = jobs.browsers;
  const selection = steps.find((step) => step.env?.SHARE_PAGE_BROWSER)?.env?.SHARE_PAGE_BROWSER;
  if (!selection) throw new Error("The browser jobs do not select a Playwright project");
  const projects = (browser?: string) => {
    const env = hostEnv();
    if (browser === undefined) delete env.SHARE_PAGE_BROWSER;
    else env.SHARE_PAGE_BROWSER = browser;
    const output = execFileSync(
      process.execPath,
      [
        "node_modules/@playwright/test/cli.js",
        "test",
        "--config",
        "playwright.share-page.config.ts",
        "--list",
        "--reporter=json",
      ],
      { env, encoding: "utf8" },
    );
    const { config } = JSON.parse(output) as {
      config: { workers: number; projects: { name: string }[] };
    };
    expect(config.workers).toBe(1);
    return config.projects.map((project) => project.name).sort();
  };
  const partition = strategy.matrix.include.flatMap((matrix) => {
    const browser = workflowString(selection, { matrix });
    const selected = projects(browser);
    expect(selected).toEqual([`${browser}-desktop`, `${browser}-phone`]);
    return selected;
  });
  const all = projects();
  expect(all).toEqual(
    ["chromium", "firefox", "webkit"].flatMap((browser) => [
      `${browser}-desktop`,
      `${browser}-phone`,
    ]),
  );
  expect(partition.sort()).toEqual(all);
}, 30_000);

// INF-19179: changing words retained in the production bundle still starts the browser check.
it("lists every catalog area retained by the production page bundle, and no others", async () => {
  const retained = new Set<string>();
  await buildSharePage(
    {
      out: join(scratchDir("share-page-paths-"), "bundle"),
      pageOrigin: SHARE_PAGE_ORIGIN,
      frameOrigin: SHARE_FRAME_ORIGIN,
      service: "",
      turnstileScript: TURNSTILE_SCRIPT,
      turnstileSite: TURNSTILE_SITE,
    },
    [
      {
        name: "observe-retained-catalog-exports",
        generateBundle(_options, bundle) {
          for (const chunk of Object.values(bundle)) {
            if (chunk.type !== "chunk") continue;
            const catalog = chunk.modules[join(process.cwd(), COMPILED_PATH).replaceAll("\\", "/")];
            for (const name of catalog?.renderedExports ?? []) retained.add(name);
          }
        },
      },
    ],
  );
  const { files } = readCatalogFiles();
  const contributingFiles = Object.entries(files).flatMap(([language, areas]) =>
    Object.entries(areas).flatMap(([area, source]) =>
      Object.keys(JSON.parse(source)).some((name) => retained.has(name))
        ? [`${CATALOG_DIR}/${language}/${area}.json`]
        : [],
    ),
  );
  expect(contributingFiles.length).toBeGreaterThan(0);

  const paths = pullRequestPaths(readFileSync(WORKFLOW, "utf8"));
  const listed = new Set(
    execFileSync(
      "git",
      [
        "ls-files",
        "-z",
        "--cached",
        "--others",
        "--exclude-standard",
        "--",
        ...paths.map((path) => `:(glob)${path}`),
      ],
      { env: hostEnv(), encoding: "utf8" },
    ).split("\0"),
  );
  expect(
    contributingFiles.filter((path) => !listed.has(path)),
    "unlisted catalog files in the bundle",
  ).toEqual([]);
  const areasOf = (paths: Iterable<string>) =>
    [
      ...new Set(
        [...paths].flatMap((path) =>
          path.startsWith(`${CATALOG_DIR}/`) ? [path.split("/").at(-1)] : [],
        ),
      ),
    ].sort();
  expect(areasOf(listed), "catalog areas on the path list").toEqual(areasOf(contributingFiles));
}, 30_000);
