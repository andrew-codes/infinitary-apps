/**
 * The registry workflow's jobs run in their order over ./registryGitHub.ts, with the app's own
 * listing check on a real folder; only the reviewer's answers are the caller's.
 */

import { execFile } from "node:child_process";
import { cpSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join, relative } from "node:path";
import { type AppTools, checkPull, checkReport } from "../../scripts/registry/check.ts";
import { review } from "../../scripts/registry/review.mjs";
import { reserve, settlePull, settleReport } from "../../scripts/registry/settle.mjs";
import { checkListing } from "../../src/core/plugins/listingCheck";
import { type Listing, listingIndexSchema, listingSchema } from "../../src/shared/listings";
import { FakeRegistry } from "./registryGitHub";
import { scratchDir } from "./scratchDirs";

export const DAY = "2026-12-24";
export const octocat = { id: 583231, login: "octocat" };
export const mona = { id: 2, login: "mona" };
export const COMMIT = "7fd1a60b01f91b314f59955a4e4d4e80d8edf11d";
export const LICENCE = "MIT License\n";
export const SAFE = { verdict: "safe", reason: "Draws a clock." };
export const MATCH = { verdict: "match", reason: "It is that clock." };

/** The sample panel as its author would push it, with a licence and their name. */
export function panelFolder(change: Record<string, string | Buffer> = {}) {
  const dir = join(scratchDir("registry-panel"), "tokyo-clock");
  cpSync(join(process.cwd(), "tests/fixtures/personal-skills/tokyo-clock"), dir, {
    recursive: true,
  });
  const manifest = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  writeFileSync(
    join(dir, "manifest.json"),
    JSON.stringify({ ...manifest, name: "octocat", version: "1.0.0" }),
  );
  writeFileSync(join(dir, "LICENSE"), LICENCE);
  for (const [name, content] of Object.entries(change)) writeFileSync(join(dir, name), content);
  return dir;
}

export const tools = (dir: string): AppTools => ({
  checkListing: () => checkListing({ folder: dir }, join(process.cwd(), "resources/runbooks")),
  fetchFiles: async () =>
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .map((path) => ({ path: relative(dir, path), bytes: readFileSync(path) })),
  parseListing: (value) => {
    const read = listingSchema.safeParse(value);
    return read.success ? { listing: read.data } : { why: read.error.message };
  },
});

export const listing = (change: Partial<Listing> = {}): Listing => ({
  id: "tokyo-clock",
  kind: "panel",
  name: "Tokyo clock",
  description: "The time in Tokyo.",
  author: "octocat",
  repository: "https://github.com/octocat/tokyo-clock",
  repositoryId: 1296269,
  license: "MIT",
  versions: [{ version: "1.0.0", commit: COMMIT, listedOn: DAY }],
  ...change,
});
export const file = (value: Listing) => ({
  [`listings/${value.id}.json`]: `${JSON.stringify(value, null, 2)}\n`,
});

export function registry() {
  const hub = new FakeRegistry();
  hub.repositories.set("octocat/tokyo-clock", {
    id: 1296269,
    private: false,
    owner: { id: octocat.id },
  });
  return hub;
}

export const answering =
  (harm: object, match: object = MATCH) =>
  async (reading: string) => ({ answer: reading === "harm" ? harm : match });

/** The workflow's four jobs, in its order. */
export async function run(
  hub: FakeRegistry,
  number: number,
  {
    dir = panelFolder(),
    ask = answering(SAFE) as Parameters<typeof review>[1],
    kind = "pull",
  } = {},
) {
  const gh = hub.client();
  const checked = await (kind === "pull" ? checkPull : checkReport)({
    gh,
    number,
    tools: tools(dir),
  });
  if (checked.action === "done") return "done";
  if (!("head" in checked)) throw new Error(`a pull request was read as ${checked.action}`);
  let verdict = null;
  if (checked.action === "review") {
    const go = await reserve({ gh, kind, number, checked, day: DAY });
    if (go === "review") verdict = await review(checked.input, ask);
  }
  const listed = "input" in checked ? checked.input.listing : undefined;
  const settle = kind === "pull" ? settlePull : settleReport;
  return settle({ gh, number, checked: { ...checked, listing: listed }, review: verdict });
}

export const index = (hub: FakeRegistry) =>
  listingIndexSchema.parse(JSON.parse(hub.files()["index.json"] as string)).listings;

/** Sends a script's calls to GitHub's API to the address in GITHUB_STAND_IN instead. */
const TO_STAND_IN = `data:text/javascript,${encodeURIComponent(
  'const real = fetch; globalThis.fetch = (url, init) => real(String(url).replace("https://api.github.com", process.env.GITHUB_STAND_IN), init);',
)}`;

/**
 * registry.yml started by hand with one input, as its own check and answer steps run it: the
 * scripts' command lines, in bash, over HTTP. Answers the failed step's words, or the last one's.
 */
export async function startByHand(
  hub: FakeRegistry,
  /** registry.yml, read. */
  { jobs }: { jobs: Record<string, { steps: { run?: string }[] }> },
  input: { DETAILS: string } | { PICTURES_DOWN: string },
  env: Record<string, string> = {},
) {
  const steps = ["check.ts", "settle.mjs settle"].map((script) =>
    Object.values(jobs)
      .flatMap((job) => job.steps)
      .find(({ run }) => run?.includes(`scripts/registry/${script}`)),
  );
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const part of request) body += part;
    const answer = await hub.fetch(`https://api.github.com${request.url}`, {
      method: request.method as string,
      ...(body ? { body } : {}),
    });
    response.writeHead(answer.status).end(await answer.text());
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const temp = scratchDir("registry-by-hand");
  let said = "";
  try {
    for (const step of steps) {
      // The answer job downloads what the check job uploaded.
      const run = step?.run?.replaceAll("$RUNNER_TEMP/registry", "$RUNNER_TEMP/check") as string;
      const ended = await new Promise<{ ok: boolean; said: string }>((done) =>
        execFile(
          "bash",
          ["-e", "-c", run],
          {
            env: {
              ...process.env,
              PULL: "",
              REPORT: "",
              DETAILS: "",
              PICTURES_DOWN: "",
              ...input,
              RUNNER_TEMP: temp,
              GITHUB_OUTPUT: join(temp, "output"),
              GITHUB_REPOSITORY: "octo-org/apps",
              GITHUB_TOKEN: "stand-in",
              GITHUB_STAND_IN: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
              NODE_OPTIONS: `--import=${TO_STAND_IN}`,
              ...env,
            },
          },
          (error, out, err) => done({ ok: !error, said: (error ? err : out).trim() }),
        ),
      );
      said = ended.said;
      if (!ended.ok) return { ok: false, said };
    }
    return { ok: true, said };
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
