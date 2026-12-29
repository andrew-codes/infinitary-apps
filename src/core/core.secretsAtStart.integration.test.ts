import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeHost, quotaFixture, waitFor } from "../../tests/helpers/bootedCore";
import { type DisposableCustody, disposableCustody } from "../../tests/helpers/disposableCustody";
import { allowIntegrationReads } from "../../tests/helpers/integrationApprovals";
import { STAND_IN } from "../../tests/helpers/mcpIntegrationHome";
import { NOTES_KEY_VARIABLE, publishNotes, SAMPLE_NOTES } from "../../tests/helpers/mcpStandIn";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { keptOf } from "./forge/signInStore";
import { ForgeSignInStore } from "./forge/signIns";
import { type Core, startCore } from "./index";
import { PersonalStore } from "./personal/personalStore";
import { catalogRefreshesSettled } from "./pi/modelRuntime";
import { forkChildProcess } from "./sql/forkChildProcess";

vi.mock("./utilityQos", async (importOriginal) =>
  (await import("../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);
vi.mock("./devices/dnsSd", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./devices/dnsSd")>()),
  SYSTEM_DNS_SD: (await import("../../tests/helpers/dnsSdStandIn")).standInDnsSd([]),
}));

/**
 * A panel whose background work reads `integration`'s `action` once as the
 * app starts and saves what it got, and a second panel that takes three
 * seconds to load. Panels load one after another and the app attaches
 * Secrets once the last has loaded, so the first panel's read always comes
 * before that, as it did in the starts INF-17628 found in the live log.
 */
function writePanels(userDataDir: string, integration: string, action: string, input: unknown) {
  const panel = join(userDataDir, "fleet", "personal", "reader");
  mkdirSync(panel, { recursive: true });
  writeFileSync(
    join(panel, "manifest.json"),
    JSON.stringify({
      api: 2,
      title: "Reader",
      integrations: [{ integration, actions: [action], why: "Reads the week's numbers." }],
    }),
  );
  writeFileSync(join(panel, "panel.tsx"), "export default () => null;\n");
  writeFileSync(
    join(panel, "server.ts"),
    `const read = async (context) => {
  try {
    const answer = await context.integrations.call(${JSON.stringify(integration)}, ${JSON.stringify(action)}, ${JSON.stringify(input)});
    return answer.text ?? JSON.stringify(answer);
  } catch (error) {
    return "refused: " + error.message;
  }
};
export const actions = { read: (_input, context) => read(context) };
export const background = {
  read: {
    everyMs: 3_600_000,
    run: async (context) => context.db.set("atStart", await read(context)),
  },
};
`,
  );
  const slow = join(userDataDir, "fleet", "personal", "timesheet");
  mkdirSync(slow, { recursive: true });
  writeFileSync(join(slow, "manifest.json"), JSON.stringify({ api: 2, title: "Timesheet" }));
  writeFileSync(join(slow, "panel.tsx"), "export default () => null;\n");
  writeFileSync(
    join(slow, "server.ts"),
    "await new Promise((resolve) => setTimeout(resolve, 3_000));\nexport const actions = {};\n",
  );
}

/**
 * INF-17628, from INF-785 (the captain: "secrets used to access the external
 * data should be handled by the planned secret management capability"): a
 * panel's work runs once as the app starts, and its connection's kept key
 * or sign-in must reach it then as at any other time.
 */
describe("a connection's kept key as the app starts", () => {
  let core: Core | undefined;
  let userDataDir = "";
  let quotaDir = "";
  let github: Server | undefined;
  const env = {
    PI_OFFLINE: process.env.PI_OFFLINE,
    INFINITARY_GITHUB_API_URL: process.env.INFINITARY_GITHUB_API_URL,
  };

  const boot = async (custody: DisposableCustody) => {
    process.env.PI_OFFLINE = "1";
    core = await startCore({
      ...fakeHost(userDataDir).host,
      panelProcess: forkChildProcess(
        fileURLToPath(new URL("./panels/panelProcess.ts", import.meta.url)),
      ),
      secrets: {
        custody,
        authentication: { available: async () => true, confirm: async () => true },
      },
    });
    return core;
  };

  /** The panel's read saved at the second start, and the same read once that start is done. */
  const readAtSecondStart = async (custody: DisposableCustody) => {
    const second = await boot(custody);
    const store = new PersonalStore(second.services.recordDatabase);
    let atStart: unknown;
    await waitFor(() => {
      atStart = store.get("reader", "atStart");
      return typeof atStart === "string";
    }, 60_000);
    const later = await second.services.personal.invoke("reader", "read", {});
    return { atStart: String(atStart), later: JSON.stringify(later) };
  };

  afterEach(async () => {
    await core?.dispose();
    core = undefined;
    await catalogRefreshesSettled();
    await new Promise((resolve) => (github ? github.close(resolve) : resolve(undefined)));
    github = undefined;
    rmSync(userDataDir, { recursive: true, force: true });
    rmSync(quotaDir, { recursive: true, force: true });
    delete process.env.INFINITARY_QUOTA_FIXTURE_DIR;
    for (const [name, value] of Object.entries(env))
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    // The Claude SDK sets this as it is imported (tests/helpers/pureProject.ts).
    delete process.env.NoDefaultCurrentDirectoryInExePath;
  }, 60_000);

  it("hands an MCP server its kept key for a panel's first read after a restart", async () => {
    const KEY = "nk_live_4Fq9sT2vXw8LmC3pRb7Y";
    userDataDir = scratchDir("infinitary-core-secrets-start-");
    quotaDir = quotaFixture("infinitary-core-secrets-start-quota-");
    const custody = disposableCustody();
    const file = join(userDataDir, "notes.json");
    publishNotes(file, { notes: [...SAMPLE_NOTES], key: KEY });

    const first = await boot(custody);
    await first.services.integrations.add("mcp", {
      name: "Notes",
      runs: `${NOTES_KEY_VARIABLE}=${KEY} '${process.execPath}' '${STAND_IN}' stdio modern '${file}'`,
    });
    allowIntegrationReads(first.services.integrations);
    await first.dispose();
    writePanels(userDataDir, "Notes", "list_notes", {});

    const { atStart, later } = await readAtSecondStart(custody);
    expect(later).toContain(SAMPLE_NOTES[0]);
    expect(atStart).toContain(SAMPLE_NOTES[0]);
  }, 240_000);

  it("reads GitHub through a sign-in kept in Secrets for a panel's first read after a restart", async () => {
    const TOKEN = "gho_16C7e42F292c6912E7710c838347Ae178B4a";
    const REPOSITORY = { full_name: "octo/meter", stargazers_count: 4211 };
    github = createServer((request, response) => {
      const signedIn = request.headers.authorization === `Bearer ${TOKEN}`;
      const path = request.url?.split("?")[0];
      const body = !signedIn
        ? { status: 401, json: { message: "Bad credentials" } }
        : path === "/user"
          ? { status: 200, json: { login: "octo", id: 1 } }
          : path === "/repos/octo/meter"
            ? { status: 200, json: REPOSITORY }
            : { status: 404, json: { message: "Not Found" } };
      response.writeHead(body.status, { "content-type": "application/json" });
      response.end(JSON.stringify(body.json));
    });
    await new Promise<void>((resolve) => github?.listen(0, "127.0.0.1", resolve));
    process.env.INFINITARY_GITHUB_API_URL = `http://127.0.0.1:${(github.address() as AddressInfo).port}`;
    userDataDir = scratchDir("infinitary-core-secrets-start-");
    quotaDir = quotaFixture("infinitary-core-secrets-start-quota-");
    const custody = disposableCustody();

    // A sign-in an earlier version kept in its file moves into Secrets at the first start.
    const first = await boot(custody);
    const forgeStore = new ForgeSignInStore(first.paths.forgesDir);
    forgeStore.write("github.com", { token: TOKEN, scopes: ["repo"], login: "octo", createdAt: 1 });
    await first.dispose();
    const moving = await boot(custody);
    await waitFor(() => {
      const record = forgeStore.read("github.com");
      return typeof record === "object" && keptOf(record) !== undefined;
    }, 30_000);
    allowIntegrationReads(moving.services.integrations);
    await moving.dispose();
    writePanels(userDataDir, "GitHub", "read", { path: "/repos/octo/meter" });

    const { atStart, later } = await readAtSecondStart(custody);
    // `later` is the panel action's answer as JSON, which escapes the read's own quotes.
    expect(later).toContain('\\"stargazers_count\\": 4211');
    expect(atStart).toContain('"stargazers_count": 4211');
  }, 240_000);
});
