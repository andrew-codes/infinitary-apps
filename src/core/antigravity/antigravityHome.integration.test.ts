import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import type { CutOff } from "@shared/authFailure";
import type { WorkShape } from "@shared/routingPolicy";
import { describe, expect, it } from "vitest";
import type { AgyScenario } from "../../../tests/helpers/agyStandIn";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { freshDatabase as openInMemoryDatabase } from "../../../tests/helpers/database";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { type AccountBackend, statusFromHealth } from "../accounts/accountBackend";
import { appPathsFor } from "../paths";
import { AccountVault } from "../pi/accountVault";
import type { QuotaService } from "../quota/quotaService";
import { recordCutOff } from "../quota/spentAllowance";
import { AccountSelector } from "../routing/accountRouter";
import { Router } from "../routing/router";
import { SessionBinder } from "../session/binding";
import type { SessionEvent } from "../session/session";
import { DecisionStore } from "../storage/decisionStore";
import { SettingsStore } from "../storage/settingsStore";
import { AntigravityHome } from "./antigravityHome";
import { antigravityAvailableModels } from "./antigravityModels";
import { ANTIGRAVITY_WORDS } from "./antigravitySession";
import type { UsageRead } from "./antigravityUsage";
import { parseUsageGroups, parseUsageReport } from "./usageReport";

/**
 * Intent: INF-7957's approved plan restores Antigravity crewmates "so saved
 * accounts come back", and its review asked that a restored account take
 * routed work and that a sign-in the program refuses on reopening a
 * conversation withhold the account from routing and allowance reads.
 * INF-8117: a new account's first turn runs on the model it offers before
 * any session has named the program's list. The vault, router, account
 * selector, binder and the host's Antigravity wiring are the app's own; the
 * program is the scripted stand-in (`tests/helpers/agyStandIn.ts`), and the
 * account's sign-in check answers healthy, as the installed program would.
 */

const STAND_IN = join(import.meta.dirname, "../../../tests/helpers/agyStandIn.ts");
const SAVED_ID = "acct_agy_saved";
const UNCLEAR: WorkShape = { kind: "unclear", kind_source: "none" };

/**
 * The installed program's own answer to `session/new` on a Google AI plan,
 * read from `agy acp`, its conversation id replaced and its plan tier left out.
 */
const PROGRAM_ANSWER = JSON.parse(
  readFileSync("tests/fixtures/antigravity/session-new.json", "utf8"),
) as {
  configOptions: {
    category: string;
    currentValue: string;
    options: { value: string; name: string }[];
  }[];
};

function programChoice(category: "model" | "thought_level") {
  const choice = PROGRAM_ANSWER.configOptions.find((option) => option.category === category);
  if (!choice) throw new Error(`The program's answer offers no ${category} choice`);
  return choice;
}

function accountVault() {
  const paths = appPathsFor(scratchDir("infinitary-vault-"));
  mkdirSync(paths.accountsDir, { recursive: true });
  // The entry a sign-in writes, which is also how an account saved before Antigravity was removed reads.
  writeFileSync(
    join(paths.accountsDir, "registry.json"),
    JSON.stringify({
      version: 1,
      accounts: [
        {
          id: SAVED_ID,
          providerId: ANTIGRAVITY_PROVIDER_ID,
          kind: "subscription_oauth",
          label: "Personal",
          enabled: true,
          createdAt: 3,
        },
      ],
      pins: {},
    }),
  );
  const backend: AccountBackend = {
    id: "antigravity",
    authTypes: () => ["oauth"],
    login: async () => {},
    logout: async () => ({ login: "kept" }),
    health: async () => ({ state: "healthy", authType: "oauth" }),
    renew: async () => ({ outcome: "unsupported" }),
    status: async () => statusFromHealth({ state: "healthy", authType: "oauth" }),
    binding: () => ({ via: "antigravity-login" }),
  };
  return AccountVault.create(paths, {
    backends: [backend],
    // The shipped list, which serves until an account's own read succeeds
    // (`createAccountStore`).
    modelsForAccount: ({ providerId }) =>
      providerId === ANTIGRAVITY_PROVIDER_ID ? antigravityAvailableModels() : [],
  });
}

/**
 * The app's routing over the vault's accounts: the router and account
 * selector, walking the quota service's catalog of the shipped Antigravity
 * rows with allowance to spare.
 */
function routing(vault: AccountVault) {
  const db = openInMemoryDatabase();
  const quota = {
    latest: () => undefined,
    latestModels: () => ({
      generatedAt: "now",
      models: antigravityAvailableModels().map((model) => ({
        provider: "antigravity",
        id: model.id,
        label: model.name,
        effectivePercentRemaining: 90,
      })),
    }),
    refresh: async () => undefined,
  } as unknown as QuotaService;
  const availableModels = () => vault.availableModelsByAccount().flatMap((row) => row.models);
  const router = new Router({
    decisions: new DecisionStore(db),
    settings: new SettingsStore(db),
    quota,
    availableModels,
  });
  const selector = new AccountSelector({
    pool: vault,
    quota,
    flagshipAccountId: () => null,
    decisions: new DecisionStore(db),
    accountModels: () => vault.availableModelsByAccount(),
  });
  return { quota, router, selector, placed: { work: [], samples: [], charges: {} } };
}

function program(scenario: AgyScenario) {
  const dir = scratchDir("infinitary-antigravity-home-");
  const scenarioPath = join(dir, "scenario.json");
  const logPath = join(dir, "agy-log.jsonl");
  writeFileSync(scenarioPath, JSON.stringify(scenario));
  const person = join(dir, "person");
  mkdirSync(person);
  const cwd = join(dir, "project");
  mkdirSync(cwd);
  const log = () =>
    readFileSync(logPath, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
  return {
    launch: () => ({ command: process.execPath, args: [STAND_IN, scenarioPath, logPath] }),
    person,
    cwd,
    recordDir: join(dir, "record"),
    log,
  };
}

describe("a restored Antigravity account on this computer", () => {
  it("takes routed crewmate work, and a sign-in refused on reopening withholds it from routing and allowance reads", async () => {
    const vault = accountVault();
    await vault.status(SAVED_ID);
    const { quota, router, selector, placed } = routing(vault);

    const choice = router.preview("tidy the notes", UNCLEAR, { placed })?.result.choice;
    expect(choice?.provider).toBe(ANTIGRAVITY_PROVIDER_ID);
    expect(choice?.id).toMatch(/^gemini-/);
    const accountId = selector.crewAccount(ANTIGRAVITY_PROVIDER_ID, choice?.id ?? "", placed);
    expect(accountId).toBe(SAVED_ID);
    const binding = await new SessionBinder({
      runtimeFor: () => Promise.reject(new Error("no Pi runtime here")),
    }).bindAccount(SAVED_ID, ANTIGRAVITY_PROVIDER_ID);
    expect(binding).toEqual({ backend: "antigravity", accountId: SAVED_ID });

    // The conversation the task ran is reopened, and the program's sign-in is gone.
    const agy = program({ resume: true, authAt: "session/resume", turns: [] });
    const reads: string[] = [];
    const home = new AntigravityHome({
      launch: agy.launch,
      home: agy.person,
      readUsage: async (): Promise<UsageRead> => {
        reads.push("read");
        return { status: "unreadable", detail: "not read here" };
      },
    });
    home.connect(
      vault,
      { replace: () => {} },
      quota,
      (id, cutOff) =>
        recordCutOff(
          {
            providerOf: (accountId) => vault.get(accountId)?.providerId,
            latest: () => undefined,
            sensedLeft: () => undefined,
            hold: (accountId, held, seen) => vault.noteCutOff(accountId, held, seen),
            holding: (accountId) => vault.cutOff(accountId)?.class === "no_headroom",
            refuse: () => {},
            refresh: () => {},
          },
          id,
          cutOff,
          Date.now(),
        ),
      { served: { refresh: async () => undefined }, accountsDir: scratchDir("infinitary-vault-") },
    );
    const spec = codingSpec({
      binding,
      cwd: agy.cwd,
      instructions: "You are a crewmate on the print shop project.",
      tools: [],
      recordDir: agy.recordDir,
    });
    const factory = home.sessions("9.9.9-test", { refresh: async () => undefined });
    const resumed = {
      ...spec,
      shape:
        spec.shape.turns === "rolling"
          ? {
              ...spec.shape,
              record: {
                ...spec.shape.record,
                resume: { backend: "antigravity" as const, sessionId: "standin-earlier" },
              },
            }
          : spec.shape,
    };
    await expect(factory.open(resumed)).rejects.toThrow(ANTIGRAVITY_WORDS.signedOut);
    expect(agy.log()).toContainEqual(expect.objectContaining({ method: "session/resume" }));

    expect(vault.cutOff(SAVED_ID)?.class).toBe("signed_out");
    expect(router.preview("tidy the notes", UNCLEAR, { placed })?.result.choice).toBeUndefined();
    expect(selector.crewAccount(ANTIGRAVITY_PROVIDER_ID, choice?.id ?? "", placed)).toBeUndefined();
    expect(await home.press()).toBe(false);
    expect(reads).toEqual([]);
  });
});

describe("a new Antigravity account on this computer", () => {
  it("is routed, before any session, only a model the program offers, and its first turn runs on it", async () => {
    // INF-8117: the shipped list named gemini-3.8-flash after the program
    // stopped offering it, so a new account's first turn was refused with
    // "Antigravity does not offer the model gemini-3.8-flash on this sign-in".
    const offered = programChoice("model");
    const offeredIds = offered.options.map((option) => option.value);
    for (const model of antigravityAvailableModels()) expect(offeredIds).toContain(model.id);

    const vault = accountVault();
    await vault.status(SAVED_ID);
    const { router, selector, placed } = routing(vault);
    const choice = router.preview("tidy the notes", UNCLEAR, { placed })?.result.choice;
    expect(choice?.provider).toBe(ANTIGRAVITY_PROVIDER_ID);
    expect(offeredIds).toContain(choice?.id);
    expect(selector.crewAccount(ANTIGRAVITY_PROVIDER_ID, choice?.id ?? "", placed)).toBe(SAVED_ID);
    const binding = await new SessionBinder({
      runtimeFor: () => Promise.reject(new Error("no Pi runtime here")),
    }).bindAccount(SAVED_ID, ANTIGRAVITY_PROVIDER_ID);

    const agy = program({
      models: offered.options.map((option) => ({ id: option.value, name: option.name })),
      currentModel: offered.currentValue,
      thoughtLevels: programChoice("thought_level").options.map((option) => option.value),
      turns: [[{ say: "Tidied the notes." }]],
    });
    const home = new AntigravityHome({ launch: agy.launch, home: agy.person });
    const factory = home.sessions("9.9.9-test", { refresh: async () => undefined });
    const session = await factory.open(
      codingSpec({
        binding,
        cwd: agy.cwd,
        model: { provider: ANTIGRAVITY_PROVIDER_ID, id: choice?.id ?? "" },
        recordDir: agy.recordDir,
      }),
    );
    const events: SessionEvent[] = [];
    session.subscribe((event) => events.push(event));
    try {
      await session.prompt("Tidy the notes.");
    } finally {
      session.dispose();
      await session.closed();
    }

    expect(events).toContainEqual({
      type: "model_served",
      model: { provider: ANTIGRAVITY_PROVIDER_ID, id: choice?.id },
    });
    expect(events.map((event) => event.type)).not.toContain("turn_failed");
    expect(events.at(-1)).toEqual({ type: "turn_closed", text: "Tidied the notes." });
  });
});

/**
 * Intent: INF-14321 - an Antigravity account that reaches a plan limit,
 * five-hour or weekly, gets no crewmate turns on the spent limit's models
 * until it resets, though the program never sends the protocol's refusal
 * stop, and nothing is held on ordinary words that only look like a limit.
 * INF-14575 (#982) narrows the hold to the spent limit's own model group:
 * the Gemini group's models are held while the Claude and GPT group keeps
 * serving, and the other way round. The program's two real forms are
 * INF-11837's read of agy 1.5.25 and 1.5.26: a failed step's message chunk
 * then `end_turn`, or a -32603 prompt error. The usage report is the
 * program's real capture (`tests/fixtures/antigravity/usage-report.json`)
 * with its resets moved ahead of today and, for a paid plan, the five-hour
 * limit Google's /usage page documents; its window name is not published,
 * so the bucket carries a stand-in name the meter does not show.
 */
describe("an Antigravity account that reaches a plan limit", () => {
  const HOUR = 3_600_000;
  const GEMINI = "Gemini Models";
  const CLAUDE = "Claude and GPT models";

  type Left = { weekly: number; fiveHour?: number };
  type Resets = { weekly: number; fiveHour?: number };

  /**
   * The program's usage report as `agy -p /usage` prints it, with the Gemini
   * group's limits given and, when named, the Claude and GPT group's.
   */
  function usageReport(left: Left, resets: Resets, other?: { left: Left; resets: Resets }) {
    const report = JSON.parse(readFileSync("tests/fixtures/antigravity/usage-report.json", "utf8"));
    const [gemini, claude] = report.command.data.groups;
    setLimits(gemini, "gemini", left, resets);
    if (other) setLimits(claude, "3p", other.left, other.resets);
    else claude.buckets[0].reset_time = printed(ahead(120 * HOUR));
    return JSON.stringify(report);
  }

  function setLimits(
    group: { buckets: Record<string, unknown>[] },
    id: string,
    left: Left,
    resets: Resets,
  ) {
    const [weekly] = group.buckets;
    if (!weekly) throw new Error("The captured report's group has no weekly limit");
    weekly.remaining_fraction = left.weekly;
    weekly.reset_time = printed(resets.weekly);
    if (left.fiveHour !== undefined) {
      group.buckets.push({
        id: `${id}-five-hour`,
        name: "Five Hour Limit Remaining",
        window: "five-hour-as-yet-unseen",
        remaining_fraction: left.fiveHour,
        reset_time: printed(resets.fiveHour ?? 0),
      });
    }
  }

  /** The usage read's answer to a printed report, as `readUsageReport` reads it. */
  function readOf(stdout: string): UsageRead {
    const windows = parseUsageReport(stdout, Date.now());
    const groups = parseUsageGroups(stdout);
    if (!windows) return { status: "unreadable", detail: "no plan windows" };
    return { status: "ok", windows, ...(groups ? { groups } : {}) };
  }

  /** A time the report names, in whole seconds as the program prints them. */
  const ahead = (ms: number) => Math.floor(Date.now() / 1000) * 1000 + ms;
  const printed = (at: number) => new Date(at).toISOString().replace(".000Z", "Z");

  /** A Claude model the program offers on a paid plan beside its Gemini rows (#982). */
  const CLAUDE_SONNET = { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" };
  /** A second Gemini model, which shares the Gemini group's limits. */
  const GEMINI_NEON = { id: "gemini-4-neon", name: "Gemini 4 Neon" };

  /**
   * An account whose crewmate opens a session on the routed Gemini model, or
   * on `opens` when given, with the program offering its captured Gemini row
   * and a Claude row.
   */
  async function limitWorld(
    scenario: AgyScenario,
    first: string,
    opens?: { id: string; name: string },
  ) {
    const vault = accountVault();
    await vault.status(SAVED_ID);
    const { quota, selector, placed, router } = routing(vault);
    const model =
      opens?.id ?? router.preview("tidy the notes", UNCLEAR, { placed })?.result.choice?.id ?? "";
    const offered = programChoice("model");
    const agy = program({
      models: [
        ...offered.options.map((option) => ({ id: option.value, name: option.name })),
        GEMINI_NEON,
        CLAUDE_SONNET,
        ...(opens && opens !== CLAUDE_SONNET && opens !== GEMINI_NEON ? [opens] : []),
      ],
      currentModel: offered.currentValue,
      ...scenario,
    });
    let report = first;
    let reads = 0;
    const home = new AntigravityHome({
      launch: agy.launch,
      home: agy.person,
      readUsage: async () => {
        reads += 1;
        return readOf(report);
      },
    });
    const hold = (id: string, cutOff: CutOff) =>
      recordCutOff(
        {
          providerOf: (accountId) => vault.get(accountId)?.providerId,
          latest: () => undefined,
          // The sensor reads the weekly window alone, as the meter shows it.
          sensedLeft: () => 97.8,
          hold: (accountId, held, seen) => vault.noteCutOff(accountId, held, seen),
          holding: (accountId) => vault.cutOff(accountId)?.class === "no_headroom",
          refuse: () => {},
          refresh: () => {},
        },
        id,
        cutOff,
        Date.now(),
      );
    home.connect(vault, { replace: () => {} }, quota, hold, {
      served: { refresh: async () => undefined },
      accountsDir: scratchDir("infinitary-vault-"),
    });
    const session = await home.sessions("9.9.9-test", { refresh: async () => undefined }).open(
      codingSpec({
        binding: { backend: "antigravity", accountId: SAVED_ID },
        cwd: agy.cwd,
        recordDir: agy.recordDir,
        model: { provider: ANTIGRAVITY_PROVIDER_ID, id: model },
      }),
    );
    const events: SessionEvent[] = [];
    session.subscribe((event) => {
      events.push(event);
      // The host records a failed turn's cut-off on its account (`crewToolHooks`).
      if (event.type === "turn_failed" && event.cutOff) hold(SAVED_ID, event.cutOff);
    });
    return {
      vault,
      home,
      session,
      events,
      reads: () => reads,
      prints: (next: string) => {
        report = next;
      },
      model,
      // Whether the account serves crewmate work now (`AccountSelector.serving`).
      serves: () => selector.serving(SAVED_ID),
      // The hold standing on one of the account's models (`ModelHoldBook.held`).
      held: (id: string) => vault.modelHolds.held(SAVED_ID, id),
      prompt: async (...texts: string[]) => {
        try {
          for (const text of texts) await session.prompt(text);
        } finally {
          session.dispose();
          await session.closed();
        }
      },
    };
  }

  it("holds the Gemini models until the five-hour limit's reset when the program ends the turn on its failed step, and Claude keeps serving", async () => {
    const resets = { weekly: ahead(100 * HOUR), fiveHour: ahead(2 * HOUR) };
    const world = await limitWorld(
      {
        turns: [[{ say: "Reading the notes first." }, { errorStep: "5-hour usage limit reached" }]],
      },
      usageReport({ weekly: 0.978, fiveHour: 0 }, resets),
    );
    expect(world.model).toBe("gemini-4-hydrogen");
    expect(world.serves()).toBe(true);
    await world.prompt("Tidy the notes.");

    expect(world.events).toContainEqual({
      type: "turn_failed",
      taskId: expect.any(String),
      error: ANTIGRAVITY_WORDS.spent,
      cutOff: {
        class: "no_headroom",
        resetsAt: resets.fiveHour,
        model: "gemini-4-hydrogen",
        limit: GEMINI,
      },
    });
    // The notice is no finished turn's closing words, so it is never taken as a result.
    expect(world.events.at(-1)).toEqual({ type: "turn_closed" });
    expect(world.held("gemini-4-hydrogen")).toMatchObject({
      resetsAt: resets.fiveHour,
      limit: GEMINI,
    });
    // The group's other model shares the spent limit.
    expect(world.held(GEMINI_NEON.id)).toMatchObject({ resetsAt: resets.fiveHour, limit: GEMINI });
    // The other group's model and the account itself stay free.
    expect(world.held(CLAUDE_SONNET.id)).toBeUndefined();
    expect(world.vault.cutOff(SAVED_ID)).toBeUndefined();
    expect(world.serves()).toBe(true);

    // A reading with the five-hour limit still spent keeps the hold, though the weekly has room.
    await world.home.press();
    expect(world.held("gemini-4-hydrogen")).toMatchObject({ limit: GEMINI });
    // The reading that shows it back ends the hold before its reset.
    world.prints(usageReport({ weekly: 0.978, fiveHour: 1 }, resets));
    await world.home.press();
    expect(world.held("gemini-4-hydrogen")).toBeUndefined();
    expect(world.held(GEMINI_NEON.id)).toBeUndefined();
  });

  it("holds the Gemini models until the weekly reset when the program answers the prompt with its error", async () => {
    const weekly = ahead(100 * HOUR);
    const world = await limitWorld(
      { turns: [[{ promptError: "weekly usage limit reached" }]] },
      usageReport({ weekly: 0 }, { weekly }),
    );
    await world.prompt("Tidy the notes.");

    expect(world.events).toContainEqual(
      expect.objectContaining({
        type: "turn_failed",
        cutOff: { class: "no_headroom", resetsAt: weekly, model: world.model, limit: GEMINI },
      }),
    );
    expect(world.held(world.model)).toMatchObject({ resetsAt: weekly, limit: GEMINI });
    expect(world.held(CLAUDE_SONNET.id)).toBeUndefined();
    expect(world.vault.cutOff(SAVED_ID)).toBeUndefined();
  });

  it("holds the Claude model on the Claude and GPT group's spent limit, and the Gemini models keep serving", async () => {
    const weekly = ahead(30 * HOUR);
    const world = await limitWorld(
      { turns: [[{ promptError: "weekly usage limit reached" }]] },
      usageReport(
        { weekly: 0.978 },
        { weekly: ahead(100 * HOUR) },
        { left: { weekly: 0 }, resets: { weekly } },
      ),
      CLAUDE_SONNET,
    );
    await world.prompt("Tidy the notes.");

    expect(world.events).toContainEqual(
      expect.objectContaining({
        type: "turn_failed",
        cutOff: { class: "no_headroom", resetsAt: weekly, model: CLAUDE_SONNET.id, limit: CLAUDE },
      }),
    );
    expect(world.held(CLAUDE_SONNET.id)).toMatchObject({ resetsAt: weekly, limit: CLAUDE });
    expect(world.held("gemini-4-hydrogen")).toBeUndefined();
    expect(world.held(GEMINI_NEON.id)).toBeUndefined();
    expect(world.vault.cutOff(SAVED_ID)).toBeUndefined();
    expect(world.serves()).toBe(true);
  });

  it("holds nothing when a Gemini model's turn fails while only the Claude and GPT group is spent", async () => {
    const world = await limitWorld(
      { turns: [[{ promptError: "weekly usage limit reached" }]] },
      usageReport(
        { weekly: 0.978 },
        { weekly: ahead(100 * HOUR) },
        { left: { weekly: 0 }, resets: { weekly: ahead(30 * HOUR) } },
      ),
    );
    await world.prompt("Tidy the notes.");

    expect(world.events.some((event) => event.type === "turn_failed" && event.cutOff)).toBe(false);
    expect(world.held(world.model)).toBeUndefined();
    expect(world.vault.cutOff(SAVED_ID)).toBeUndefined();
  });

  // INF-11388 review: a model no usage group names has no group of its own to
  // be held on, so a spent limit holds the whole account until its reset.
  it("holds the whole account when a model no group names ends its turn on a spent limit", async () => {
    const weekly = ahead(30 * HOUR);
    const world = await limitWorld(
      { turns: [[{ promptError: "weekly usage limit reached" }]] },
      usageReport(
        { weekly: 0.978 },
        { weekly: ahead(100 * HOUR) },
        { left: { weekly: 0 }, resets: { weekly } },
      ),
      { id: "kimi-k3", name: "Kimi K3" },
    );
    await world.prompt("Tidy the notes.");

    expect(world.events).toContainEqual(
      expect.objectContaining({
        type: "turn_failed",
        cutOff: { class: "no_headroom", resetsAt: weekly },
      }),
    );
    expect(world.vault.cutOff(SAVED_ID)).toMatchObject({ class: "no_headroom", resetsAt: weekly });
    expect(world.held("kimi-k3")).toBeUndefined();
    expect(world.serves()).toBe(false);
  });

  it("holds nothing on the model's own words, even while the report shows the limit spent", async () => {
    const world = await limitWorld(
      { turns: [[{ say: "The notes say:\n\u26a0 5-hour usage limit reached." }]] },
      usageReport(
        { weekly: 0.978, fiveHour: 0 },
        { weekly: ahead(100 * HOUR), fiveHour: ahead(2 * HOUR) },
      ),
    );
    await world.prompt("Quote the notes.");

    expect(world.events.map((event) => event.type)).not.toContain("turn_failed");
    expect(world.events.at(-1)).toEqual({
      type: "turn_closed",
      text: "The notes say:\n\u26a0 5-hour usage limit reached.",
    });
    expect(world.vault.cutOff(SAVED_ID)).toBeUndefined();
  });

  it("holds nothing when the program's failed step or error meets a report with room", async () => {
    const world = await limitWorld(
      {
        turns: [
          [{ errorStep: "5-hour usage limit reached" }],
          [{ promptError: "weekly usage limit reached" }],
        ],
      },
      usageReport(
        { weekly: 0.978, fiveHour: 0.4 },
        { weekly: ahead(100 * HOUR), fiveHour: ahead(2 * HOUR) },
      ),
    );
    const before = world.reads();
    await world.prompt("Go on.", "Go on.");

    // Each failed form asked the report once.
    expect(world.reads() - before).toBeGreaterThanOrEqual(2);
    expect(world.events.filter((event) => event.type === "turn_failed")).toEqual([
      expect.objectContaining({ error: "weekly usage limit reached" }),
    ]);
    expect(world.events.some((event) => event.type === "turn_failed" && event.cutOff)).toBe(false);
    expect(world.vault.cutOff(SAVED_ID)).toBeUndefined();
    expect(world.serves()).toBe(true);
  });
});
