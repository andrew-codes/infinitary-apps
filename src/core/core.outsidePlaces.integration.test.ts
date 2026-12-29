import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import { GOOGLE_DATA_KEPT, mcpOwnAppReturn, NOTICE_ACCEPTED } from "@shared/integrations";
import { fencedAnswer, GOOGLE_DATA_FENCE } from "@shared/outsideData";
import { X_DATA_FENCE, X_MCP_ADDRESS } from "@shared/x";
import { afterAll, beforeAll, describe, expect, it, type MockInstance, vi } from "vitest";
import {
  seedAccountAuth,
  seedAccountRegistry,
  seedAccountStore,
} from "../../tests/e2e/accountFixtures";
import { ANTIGRAVITY_ONE_ACCOUNT, agyHome, standInAgy } from "../../tests/e2e/agyStandIn";
import { claudeOwnFolderHome, writeMockClaudeClient } from "../../tests/e2e/mockClaudeClient";
import { MOCK_PROVIDER_ID, mockModelsJson } from "../../tests/e2e/mockModels";
import {
  CLAUDE_CREW_MODEL,
  type MockProviderServer,
  mockSpawnGoal,
  type Scenario,
  SPAWN_PROMPT_MARKER,
  startMockProvider,
} from "../../tests/e2e/mockProvider";
import { sinceLastUser } from "../../tests/e2e/providerRequest";
import { starterFor } from "../../tests/e2e/starters";
import { bundleAxiProcess } from "../../tests/helpers/axiProcessBundle";
import { fakeHost, quotaFixture, waitFor } from "../../tests/helpers/bootedCore";
import { shootEventAt } from "../../tests/helpers/calendarStandIn";
import { disposableCustody } from "../../tests/helpers/disposableCustody";
import {
  type GoogleStandIn,
  STAND_IN_CLIENT_ID,
  STAND_IN_CLIENT_SECRET,
  startGoogleStandIn,
} from "../../tests/helpers/googleStandIn";
import { hitLine, placeOfHit, scanFor } from "../../tests/helpers/plantedWords";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import type { ScriptedCall } from "../../tests/helpers/scriptedCalls";
import { serveX, type XStandIn } from "../../tests/helpers/xStandIn";
import { antigravityAvailableModels } from "./antigravity/antigravityModels";
import { type Core, startCore } from "./index";
import { LIVE_PLACES, type LivePlaceId } from "./integrations/livePlaces";
import { appPathsFor, crewmateTempDir } from "./paths";
import { catalogRefreshesSettled } from "./pi/modelRuntime";
import { serveAnswerFiles } from "./session/answerFiles";
import type { ModelSession } from "./session/session";
import type { BoundTool } from "./session/tools";
import { forkChildProcess } from "./sql/forkChildProcess";
import { InboxStore } from "./storage/inboxStore";
import { KEPT_LABELS } from "./storage/outsideDataScrub";
import { seedTask } from "./tasks/seedTask";

/** Every conversation the core opened, for the ending to wait on. */
const opened = vi.hoisted((): Promise<ModelSession>[] => []);
vi.mock("./session/homeSessionFactories", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./session/homeSessionFactories")>();
  return {
    ...actual,
    startHomeSessionFactories: (...from: Parameters<typeof actual.startHomeSessionFactories>) => {
      const factories = actual.startHomeSessionFactories(...from);
      for (const factory of Object.values(factories)) {
        const { open } = factory;
        factory.open = (spec) => {
          const session = open(spec);
          opened.push(session);
          return session;
        };
      }
      return factories;
    },
  };
});
vi.mock("./utilityQos", async (importOriginal) =>
  (await import("../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);
vi.mock("./devices/dnsSd", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./devices/dnsSd")>()),
  SYSTEM_DNS_SD: (await import("../../tests/helpers/dnsSdStandIn")).standInDnsSd([]),
}));
vi.mock("@shared/integrations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@shared/integrations")>()),
  MCP_OWN_APP_PORT: await (await import("../../tests/helpers/claimedPort")).claimedPort(),
}));

/**
 * The one check behind `LIVE_PLACES` (docs/task-retention.md, "Words from
 * outside"): made-up words go through the Google and X stand-ins into each
 * way the crew uses what it reads, then the whole data folder and the Claude
 * client's files are searched. Words in a place the list does not name fail
 * it, so does a listed place nothing here fills, and so does a word left
 * once the captain deletes both kinds or their days have passed.
 */

const X_CLIENT = "TjBxV2Y3ZkRrM2pMaHNKcWVYcGo6MTpjaQ";
const CLAUDE_ACCOUNT = "acct_claude_places";
const PI_ACCOUNT = "acct_pi_places";
const PI_MODEL_ID = starterFor("xai", "medium");
const PI_MODEL = `xai/${PI_MODEL_ID}`;
const AGY_ACCOUNT = "acct_agy_places";
const [AGY_MODEL] = antigravityAvailableModels();
const DAY = 24 * 60 * 60 * 1000;

/** The places no conversation on this computer fills, and what holds each. */
const ELSEWHERE: Partial<Record<LivePlaceId, string>> = {
  "command-output": "a computer that runs work: src/core/placed/placedOutside.test.ts",
  "placed-answers": "a computer that runs work: src/core/placed/placedOutside.test.ts",
  "unanswered-events": "a computer that runs work: src/core/helper/sessionHostOutsideWords.test.ts",
};

/** Each way outside words arrive, and the word planted in it: no scripted model writes one. */
const FLOWS = [
  "fmmail",
  "fmpost",
  "fmlong",
  "fmquestion",
  "fmerror",
  "mail",
  "long",
  "job",
  "file",
  "post",
  "media",
  "claude",
  "claudelong",
  "gemini",
  "error",
  "xerror",
  "question",
  "panel",
  "panelfile",
  "rule",
  "handle",
  "earlier",
] as const;
type Flow = (typeof FLOWS)[number];
/** The first round's words go by the captain's deletes, the second's by their days. */
const ROUNDS = [1, 2] as const;
/** Short enough, and of the letters, for an X handle. */
const word = (flow: Flow, round: number) => `zq${flow}${round}`;
/** What a script searches by, which never holds the planted word. */
const about = (flow: Flow, round: number) => `about-${flow}${round}`;

const use = (name: string, action: string, input: Record<string, unknown>): ScriptedCall =>
  ({
    name: "use_integration",
    args: { name, action, input, reason: "The person asked." },
  }) as ScriptedCall;
const sh = (command: string, background = false): ScriptedCall =>
  ({ name: "bash", args: { command, ...(background ? { background } : {}) } }) as ScriptedCall;
// With no shell limit to answer within, a late answer stays with its own command: the next one
// would otherwise print it and not run, and no stand-in runs a command again.
const call = (name: string, action: string, input: Record<string, unknown>) =>
  `INFINITARY_SHELL_CAP_MS= infinitary-integrations-axi call ${name} ${action} '${JSON.stringify(input)}' --reason 'the person asked'`;
const PADDING = `yes "a padding line of a long command output" | head -n 4000`;

/** A picture of one pixel, which takes any bytes after its end. */
const ONE_PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

/** A panel that reads the person's mail and keeps what it got, in its store and in a picture it shows. */
function writePanel(dataDir: string) {
  const panel = join(dataDir, "fleet", "personal", "reader");
  mkdirSync(panel, { recursive: true });
  writeFileSync(
    join(panel, "manifest.json"),
    JSON.stringify({
      api: 2,
      title: "Reader",
      integrations: [
        { integration: "google", actions: ["search_mail"], why: "Reads the week's mail." },
      ],
    }),
  );
  writeFileSync(join(panel, "panel.tsx"), "export default () => null;\n");
  writeFileSync(
    join(panel, "server.ts"),
    `import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const actions = {
  read: async (input, context) => {
    const answer = await context.integrations.call("google", "search_mail", input);
    await context.db.set("mail", answer.text ?? JSON.stringify(answer));
    return "kept";
  },
  draw: async (input, context) => {
    const answer = await context.integrations.call("google", "search_mail", input);
    const folder = mkdtempSync(join(tmpdir(), "reader-"));
    const picture = Buffer.from("${ONE_PIXEL.toString("base64")}", "base64");
    const text = Buffer.from(answer.text ?? JSON.stringify(answer));
    writeFileSync(join(folder, "mail.png"), Buffer.concat([picture, text]));
    await context.files.keep(join(folder, "mail.png"));
    rmSync(folder, { recursive: true });
    return "kept";
  },
};
`,
  );
}

/** What a conversation calls, one after another, once its turn's words hold `says`. */
type Script = { says: string; firstmate: boolean; calls: readonly ScriptedCall[] };
const scripts: Script[] = [];
/** What each scripted call was answered, so a wait that runs out can say how far its turn got. */
const answered: string[] = [];

const scripted: Scenario =
  () =>
  ({ body, isFirstmate, wantsStream }) => {
    if (!wantsStream) return undefined;
    const { user, results } = sinceLastUser(body);
    const script = scripts.find((one) => one.firstmate === isFirstmate && user.includes(one.says));
    if (!script) return isFirstmate ? { text: "Noted." } : undefined;
    const last = results.at(-1);
    if (last !== undefined) answered.push(`${script.says} #${results.length}: ${last}`);
    const next = script.calls[results.length];
    return next ? { calls: [next] } : { text: "All of it is done." };
  };

describe("the live places that keep Google and X content", () => {
  let userDataDir: string;
  let home: string;
  let core: Core;
  let google: GoogleStandIn;
  let x: XStandIn;
  let mock: MockProviderServer;
  let sweeps: MockInstance<Core["services"]["savedOutsideData"]["sweep"]> | undefined;
  const saved = { ...process.env };

  beforeAll(async () => {
    // The client stand-in keeps a crewmate's scratch only in a folder inside its HOME.
    home = scratchDir("infinitary-outside-home-");
    userDataDir = join(home, "app-data");
    mkdirSync(userDataDir, { recursive: true });
    writePanel(userDataDir);
    quotaFixture("infinitary-outside-places-quota-", [
      {
        provider: "claude",
        label: "Claude",
        accountId: CLAUDE_ACCOUNT,
        accountLabel: "kun@example.com",
        status: "ok",
        stale: false,
        windows: [
          { id: "five_hour", label: "session", percentRemaining: 80, windowSeconds: 18_000 },
        ],
      },
    ]);
    google = await startGoogleStandIn();
    const { MCP_OWN_APP_PORT } = await import("@shared/integrations");
    x = await serveX({ id: X_CLIENT, redirect: mcpOwnAppReturn(MCP_OWN_APP_PORT) });
    mock = await startMockProvider({ scenarios: [scripted] });
    seedAccountStore(userDataDir, "anthropic-claude", CLAUDE_ACCOUNT);
    seedAccountRegistry(userDataDir, [
      {
        id: CLAUDE_ACCOUNT,
        providerId: "anthropic-claude",
        kind: "subscription_oauth",
        label: "Personal",
        enabled: true,
        createdAt: Date.parse("2026-08-02T00:00:00Z"),
      },
      {
        id: PI_ACCOUNT,
        providerId: "xai",
        kind: "api_key",
        label: "Crew",
        enabled: true,
        createdAt: Date.parse("2026-08-02T00:00:00Z"),
      },
      {
        id: AGY_ACCOUNT,
        providerId: ANTIGRAVITY_PROVIDER_ID,
        kind: "subscription_oauth",
        label: "Gemini",
        enabled: true,
        createdAt: Date.parse("2026-08-02T00:00:00Z"),
      },
    ]);
    seedAccountStore(userDataDir, "xai", PI_ACCOUNT);
    seedAccountStore(userDataDir, ANTIGRAVITY_PROVIDER_ID, AGY_ACCOUNT);
    seedAccountAuth(userDataDir, "xai", PI_ACCOUNT, {
      xai: { type: "api_key", key: "disposable-key" },
    });
    claudeOwnFolderHome(userDataDir)(home);
    agyHome(
      standInAgy({
        acp: {
          models: AGY_MODEL ? [AGY_MODEL] : [],
          resume: true,
          keepsStore: true,
          turns: ROUNDS.map((round) => [
            // Once: a crewmate idle past the days is nudged into another turn, whose mail would be
            // read that day and rightly kept.
            {
              run: `mkdir '${join(home, `gemini-read-${round}`)}' && ${call("google", "search_mail", { query: about("gemini", round), max: 5 })}`,
            },
            { say: "All of it is done." },
          ]),
        },
        login: { exit: 0 },
        print: { stdout: readFileSync("tests/fixtures/antigravity/usage-report.json", "utf8") },
      }),
    )(home);
    Object.assign(process.env, {
      ...ANTIGRAVITY_ONE_ACCOUNT,
      PI_OFFLINE: "1",
      HOME: home,
      USER: "infinitary-e2e-no-claude-login",
      INFINITARY_TICK_PERIOD_MS: "250",
      INFINITARY_CLAUDE_CLI: writeMockClaudeClient(home, {
        turns: { baseUrl: `http://127.0.0.1:${mock.port}` },
      }),
      INFINITARY_GOOGLE_CLIENT_ID: STAND_IN_CLIENT_ID,
      INFINITARY_GOOGLE_CLIENT_SECRET: STAND_IN_CLIENT_SECRET,
      INFINITARY_GOOGLE_URL: google.base,
      INFINITARY_X_URL: x.notes.url,
    });
    mkdirSync(join(userDataDir, "auth"), { recursive: true, mode: 0o700 });
    // Beside a Claude account no crewmate takes a models.json provider, so Pi's crew has a key of its own.
    const models = JSON.parse(mockModelsJson(mock.port));
    models.providers.xai = {
      ...models.providers[MOCK_PROVIDER_ID],
      models: [{ id: PI_MODEL_ID, name: "Mock Grok", input: ["text", "image"] }],
    };
    writeFileSync(join(userDataDir, "auth", "models.json"), JSON.stringify(models));
    core = await startCore({
      ...fakeHost(userDataDir).host,
      openExternal: async (url) => {
        void (url.startsWith(google.base) ? fetch(url).then((r) => r.text()) : x.browse(url));
      },
      axiProcess: forkChildProcess(await bundleAxiProcess()),
      panelProcess: forkChildProcess(
        fileURLToPath(new URL("./panels/panelProcess.ts", import.meta.url)),
      ),
      secrets: {
        custody: disposableCustody(),
        authentication: { available: async () => true, confirm: async () => true },
      },
    });
    sweeps = vi.spyOn(core.services.savedOutsideData, "sweep");
  }, 180_000);

  afterAll(async () => {
    vi.useRealTimers();
    await core?.dispose();
    await core?.services.workspace.poolSettled();
    await core?.services.workspace.deletionsSettled();
    await catalogRefreshesSettled();
    // The core's stop waits for neither a sweep under way nor a Claude client's exit
    // (`QUIT_SETTLE_MS`), and what either saves after it would make the removed folder again.
    await Promise.allSettled(sweeps?.mock.results.map(({ value }) => value) ?? []);
    await Promise.allSettled(opened.map(async (session) => (await session).closed()));
    await mock?.close();
    await google?.close();
    await x?.close();
    for (const name of Object.keys(process.env))
      if (saved[name] === undefined) delete process.env[name];
    Object.assign(process.env, saved);
    rmSync(userDataDir, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }, 60_000);

  /** Connects both, every action allowed, and keeps closed tasks' working files. */
  async function connect() {
    const { services } = core;
    await core.dispatch("inf:integrations:sign-in", ["google", NOTICE_ACCEPTED]);
    await core.dispatch("inf:integrations:add", [
      { name: "X", runs: X_MCP_ADDRESS },
      { signIn: true, app: { clientId: X_CLIENT } },
    ]);
    for (const row of services.integrations.view().integrations)
      for (const action of row.actions)
        services.integrations.setRule(row.id, action.name, true, row.runsRevision);
    await core.dispatch("inf:retention:kept-files:set", ["forever"]);
    const { kept } = await core.dispatch("inf:retention:scope", []);
    expect(new Set(kept?.map(({ label }) => label))).toEqual(new Set(KEPT_LABELS));
  }

  const idOf = (name: string) =>
    core.services.integrations.view().integrations.find((row) => row.name === name)?.id ?? "";
  const one = (sql: string) => core.services.recordDatabase.prepare(sql).get();

  /** Waits for it, and says what it waited for and how far the turns got when it never comes. */
  async function until(what: string, came: () => boolean, timeoutMs = 60_000) {
    try {
      await waitFor(came, timeoutMs);
    } catch {
      const crew = core.services.supervisor.facts
        .crewStatus()
        .map(({ title, status, gate }) => `${title}: ${status}${gate ? `, ${gate}` : ""}`);
      const said = answered.slice(-6).map((answer) => answer.slice(0, 600));
      throw new Error([`Never came: ${what}`, "Crew", ...crew, "Answers", ...said].join("\n"));
    }
  }

  /** A turn of the first mate on the captain's words, to its end. */
  async function say(text: string, calls: readonly ScriptedCall[]) {
    const { capture } = core.services.tasks;
    scripts.push({ says: text, firstmate: true, calls });
    const before = capture.listAsks().length;
    await core.dispatch("inf:converse", [text]);
    await until(
      `the end of the first mate's turn on "${text}"`,
      () =>
        capture.listAsks().length > before &&
        capture.listAsks().every((ask) => ask.turnState !== "open"),
    );
  }

  const crewRow = (title: string) =>
    core.services.supervisor.facts.crewStatus().find((row) => row.title === title);

  /** A crewmate on this model makes its calls and rests; answers its task. */
  async function crew(title: string, model: string, calls: readonly ScriptedCall[]) {
    scripts.push({ says: title, firstmate: false, calls });
    await say(`${SPAWN_PROMPT_MARKER} ${title}`, [
      {
        name: "spawn_crewmate",
        args: {
          title,
          goal: mockSpawnGoal(title),
          user_words: `${SPAWN_PROMPT_MARKER} ${title}`,
          leave_merging_to_project: true,
          shape: { rigor_ask: "quick", override_model_id: model },
        },
      } as ScriptedCall,
    ]);
    await until(`rest of "${title}"`, () => crewRow(title)?.status === "idle", 90_000);
    return crewRow(title)?.taskId ?? "";
  }

  /**
   * The captain's note on the words of a place's question, left on its card or sent. A window from
   * before a question was one part of its card sends the words as any other card's.
   */
  async function pointAt(words: string, then: "draft" | "reply") {
    const cards = await core.dispatch("inf:cards:list", []);
    const card = cards.find(({ body }) => body.includes(words));
    if (!card) throw new Error(`No card asks about ${words}`);
    const comment = `Which thread is this, ${then}?`;
    const note = {
      start: 0,
      key: `<p>${words}</p>`,
      kind: "text",
      excerpt: words,
      comment,
      line: 1,
    };
    if (then === "reply") {
      await core.dispatch("inf:cards:reply", [card.id, { text: "", notes: [note] }]);
      return;
    }
    const lifecycle = card.lifecycleId ? { lifecycle: card.lifecycleId } : {};
    const kept = await core.dispatch("inf:cards:draft", [
      card.id,
      { since: 0, ...lifecycle, notes: [note] },
    ]);
    expect("draft" in kept && kept.draft.notes.map((one) => one.comment)).toEqual([comment]);
  }

  /** Puts this round's words through every flow. */
  async function plant(round: number) {
    const { services } = core;
    const { tasks } = services;
    const of = (flow: Flow) => word(flow, round);
    const search = (flow: Flow, max = 5) =>
      ["search_mail", { query: about(flow, round), max }] as const;
    const mail = (flow: Flow, extra: Partial<Parameters<GoogleStandIn["deliver"]>[0]> = {}) =>
      google.deliver({
        from: `${of(flow)} <${of(flow)}@example.com>`,
        subject: about(flow, round),
        text: `The body says ${of(flow)}.`,
        ...extra,
      });
    const send = {
      to: ["lena@example.com"],
      subject: "Hello",
      body: `Hello from round ${round}`,
    };
    const googleId = idOf("Google");
    const long = (command: string) => `${PADDING}; ${command}; ${PADDING}`;

    for (const flow of ["fmmail", "mail", "job", "claude", "gemini", "panel", "panelfile"] as const)
      mail(flow);
    for (const flow of ["long", "claudelong"] as const)
      mail(flow, { text: `${of(flow)} said so. `.repeat(20) });
    for (let n = 0; n < 40; n++)
      mail("fmlong", { text: `${of("fmlong")} wrote ${n}. ${"And more. ".repeat(400)}` });
    const withFile = mail("file", {
      attachment: {
        name: "minutes.txt",
        type: "text/plain",
        size: 0,
        bytes: Buffer.from(`The minutes say ${of("file")}.`),
      },
    });

    x.notes.post = { text: `A post that says ${of("fmpost")}.` };
    await say(`Read these for me, round ${round}`, [
      use("google", ...search("fmmail")),
      use("X", "get_posts_by_id", { id: `186900000000000000${round}` }),
      use("google", ...search("fmlong", 50)),
    ]);

    x.notes.post = {
      text: `A post that says ${of("post")}.`,
      picture: Buffer.concat([ONE_PIXEL, Buffer.from(of("media"))]),
    };
    const reads = await crew(`Reads mail and a post, round ${round}`, PI_MODEL, [
      sh(call("google", ...search("mail"))),
      sh(long(call("google", ...search("long")))),
      sh(call("google", "save_attachment", { id: withFile, part: "1" })),
      sh(call("X", "get_posts_by_id", { id: `186900000000000001${round}` })),
      sh(`${call("google", ...search("job"))}; seq 1 3000`, true),
    ]);
    const closes = await crew(`Reads on Claude, round ${round}`, CLAUDE_CREW_MODEL, [
      sh(call("google", ...search("claude"))),
      sh(long(call("google", ...search("claudelong")))),
    ]);
    await crew(
      `Reads on Antigravity, round ${round}`,
      `${ANTIGRAVITY_PROVIDER_ID}/${AGY_MODEL?.id}`,
      [],
    );
    await say(`That one is answered, round ${round}`, [
      {
        name: "settle_task",
        args: { task_id: closes, mode: "done", why: "answered" },
      } as ScriptedCall,
    ]);

    google.knobs.quoting = `It named ${of("fmerror")}.`;
    await say(`Open this one, round ${round}`, [
      use("google", "read_message", { id: `18f000000000000${round}` }),
    ]);
    google.knobs.quoting = `It named ${of("error")}.`;
    x.notes.postRefusal = `Not allowed: the post says ${of("xerror")}.`;
    await crew(`Is refused, round ${round}`, CLAUDE_CREW_MODEL, [
      sh(long(call("google", "read_message", { id: `18f000000000001${round}` }))),
      sh(call("X", "get_posts_by_id", { id: `186900000000000002${round}` })),
    ]);
    x.notes.postRefusal = undefined;

    google.knobs.confirm.add("send_message");
    google.knobs.quoting = `The thread it answers says ${of("question")}.`;
    await crew(`Asks to send, round ${round}`, PI_MODEL, [
      sh(call("google", "send_message", send)),
    ]);
    google.knobs.quoting = `The thread it answers says ${of("fmquestion")}.`;
    await say(`Send it, round ${round}`, [use("google", "send_message", send)]);
    await pointAt(of("question"), "reply");
    await pointAt(of("fmquestion"), "draft");

    for (const [action, flow] of [
      ["read", "panel"],
      ["draw", "panelfile"],
    ] as const)
      await services.personal.invoke("reader", action, { query: about(flow, round), max: 5 });

    // Gmail's event names no words of a message; a calendar event's names its title.
    if (round === 1)
      await core.dispatch("inf:automation:save", [
        {
          name: "Watch the calendar",
          spec: { kind: "event", integration: googleId, event: "event_changed" },
          prompt: "Read these: {{events}}",
          enable: true,
        },
      ]);
    // A rule's first look only finds its place: what changed before it is never sent.
    await until(
      "the rule's first look",
      () =>
        one("SELECT 1 FROM schedules WHERE event_cursor IS NOT NULL AND task_id IS NULL") !==
        undefined,
    );
    google.calendar.change("primary", { ...shootEventAt(Date.now() + DAY), summary: of("rule") });
    await until(
      "the rule's run on the calendar event",
      () => one(`SELECT 1 FROM schedule_runs WHERE events LIKE '%${of("rule")}%'`) !== undefined,
    );

    await say(`Hold it until they write, round ${round}`, [
      {
        name: "update_task",
        args: {
          task: reads,
          hold: {
            until: new Date(Date.now() + DAY / 4).toISOString(),
            reason: "the studio's post",
            on_event: { integration: idOf("X"), event: "mentioned" },
          },
        },
      } as ScriptedCall,
    ]);
    const mentioned = x.notes.api.post({
      author: { id: `17000000000000000${round}`, username: of("handle") },
      at: Date.now() + 1000,
      text: "A post nobody read.",
    });
    await until("the mention the task waited for", () =>
      mock.requestBodies().some((body) => body.includes(mentioned)),
    );
    await until(
      "the held task's rest",
      () => crewRow(`Reads mail and a post, round ${round}`)?.status === "idle",
    );

    // What no scripted turn leaves behind, saved by each place's own writer.
    const earlier = [
      fencedAnswer(of("earlier"), {
        label: GOOGLE_DATA_FENCE,
        value: "8c70499a67b71008",
        at: Date.now(),
      }),
      fencedAnswer(of("earlier"), {
        label: X_DATA_FENCE,
        value: "5d1f0c22ab93e764",
        at: Date.now(),
      }),
    ].join("\n");
    const waits = seedTask(tasks, {
      id: `waits-${round}`,
      title: `Waits for the captain, round ${round}`,
      startPolicy: "on-request",
      status: "queued",
    });
    new InboxStore(services.recordDatabase).enqueue(waits.id, `While you waited:\n${earlier}`);
    tasks.note(reads, `X could not send it: ${earlier}`, { news: false });
    const tool = {
      name: "tasks",
      run: async () => ({ text: `${earlier}\n${"The record goes on. ".repeat(4_000)}` }),
    } as Partial<BoundTool> as BoundTool;
    await serveAnswerFiles([tool], crewmateTempDir(services.paths, reads))[0]?.run({});
    await until("the first mate's rest", () => !services.firstmate.isBusy());
  }

  /** Where this round's words are now, in everything the app and its programs saved. */
  function held(round: number) {
    const paths = appPathsFor(userDataDir);
    const folders = {
      tasks: paths.crewmatesDir,
      kept: paths.keptFilesDir,
      claude: readdirSync(home)
        .filter((name) => name.startsWith(".claude"))
        .map((name) => join(home, name)),
      data: userDataDir,
    };
    // A long text with no folder of its own goes to the computer's temporary one.
    const beside = join(tmpdir(), "infinitary-overflow");
    return scanFor(
      [home, ...(existsSync(beside) ? [beside] : [])],
      FLOWS.map((flow) => word(flow, round)),
    ).map((hit) => ({ ...hit, place: placeOfHit(hit, folders) }));
  }

  /** Every word went in, each place that holds one is on the list, and each on the list holds one. */
  function expectListed(round: number) {
    const hits = held(round);
    const found = new Set(hits.flatMap(({ words }) => words));
    expect(FLOWS.filter((flow) => !found.has(word(flow, round)))).toEqual([]);
    expect(hits.filter(({ place }) => place === undefined).map(hitLine)).toEqual([]);
    const filled = new Set(hits.map(({ place }) => place));
    expect(
      (Object.keys(LIVE_PLACES) as LivePlaceId[]).filter(
        (place) => !filled.has(place) && !(place in ELSEWHERE),
      ),
    ).toEqual([]);
  }

  const expectGone = (round: number) =>
    expect
      .poll(() => held(round).map((hit) => `${hit.place}: ${hitLine(hit)}`), {
        timeout: 60_000,
        interval: 1_000,
      })
      .toEqual([]);

  it("are each on the list, and hold nothing once the captain deletes both", async () => {
    await connect();
    await plant(1);
    expectListed(1);

    await core.dispatch("inf:retention:delete-outside", [GOOGLE_DATA_FENCE]);
    await core.dispatch("inf:retention:delete-outside", [X_DATA_FENCE]);
    await expectGone(1);
  }, 300_000);

  it("hold nothing past the days, with no delete", async () => {
    await plant(2);
    expectListed(2);

    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + (GOOGLE_DATA_KEPT.days + 1) * DAY });
    await expectGone(2);
  }, 300_000);
});
