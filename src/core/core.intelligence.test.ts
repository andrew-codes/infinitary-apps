import { rmSync } from "node:fs";
import { ACTION_NAMES, ACTIONS } from "@shared/actions";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fakeHost, quotaFixture } from "../../tests/helpers/bootedCore";
import { scratchDir } from "../../tests/helpers/scratchDirs";
import { type Core, startCore } from "./index";
import { createAppTools } from "./pi/appTools";
import { catalogRefreshesSettled } from "./pi/modelRuntime";

// This file chains real git and is not about the utility-QoS clamp, so what
// the product spawns runs at this run's own priority (tests/helpers/unclampedQos.ts).
vi.mock("./utilityQos", async (importOriginal) =>
  (await import("../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

describe("the core, driven with no Electron in the process", () => {
  let userDataDir: string;
  let core: Core;
  let shell: ReturnType<typeof fakeHost>;

  beforeAll(async () => {
    userDataDir = scratchDir("infinitary-core-");
    // The same isolation e2e uses: no pi.dev catalog fetch, quota off files.
    process.env.PI_OFFLINE = "1";
    quotaFixture("infinitary-core-quota-", [
      {
        provider: "codex",
        label: "Codex",
        status: "ok",
        stale: false,
        windows: [{ id: "weekly", label: "weekly", percentRemaining: 62 }],
      },
    ]);
    shell = fakeHost(userDataDir);
    core = await startCore(shell.host);
  }, 60_000);

  afterAll(async () => {
    // Keep userData until the core has shut down and its background writes
    // have landed: removing it under a late write fails with ENOTEMPTY.
    await core?.dispose();
    await core?.services.workspace.poolSettled();
    await core?.services.workspace.deletionsSettled();
    await catalogRefreshesSettled();
    rmSync(userDataDir, { recursive: true, force: true });
    delete process.env.INFINITARY_QUOTA_FIXTURE_DIR;
  });

  it("runs Intelligence catalog actions through real settings and disposable accounts", async () => {
    const tools = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake: "captain" }),
    });
    const change = tools.find((t) => t.name === "app_change");
    const state = tools.find((t) => t.name === "app_state");
    if (!change || !state) throw new Error("Missing catalog tools");
    const run = async (action: string, value: unknown) => {
      const before = core.services.tasks.list().filter((t) => t.kind === "operation").length;
      const result = await change.run({ action, value, evidence: "captain asked" });
      const after = core.services.tasks.list().filter((t) => t.kind === "operation").length;
      expect(after - before).toBeLessThanOrEqual(1);
      return JSON.parse(result.text).current;
    };
    const account = await core.services.vault.add("xai", "api_key", {
      prompt: async () => "disposable-test-key",
      notify: () => {},
      openExternal: async () => {},
    });
    const before = core.services.tasks.list().filter((t) => t.kind === "operation").length;
    expect(
      (await run("account-rename", { accountId: account.id, label: "Work" })).accounts,
    ).toContainEqual({ id: account.id, label: "Work" });
    expect(
      (await run("account-pause", { accountId: account.id, paused: true })).accounts,
    ).toContainEqual({ id: account.id, paused: true });
    await run("account-pause", { accountId: account.id, paused: false });
    expect(
      (await run("account-prefer", { provider: "xai", accountId: account.id })).accounts,
    ).toContainEqual({ id: account.id, provider: "xai", preferred: true });
    await run("account-prefer", { provider: "xai", accountId: null });
    // The captain's account Use on ask: the first mate limits an account to
    // some projects and back to All projects, which reads as null.
    expect(
      (await run("account-use-on", { accountId: account.id, projects: ["proj-acme"] })).accounts,
    ).toContainEqual({ id: account.id, useOn: ["proj-acme"] });
    // An asked action: without the captain's words it is refused and nothing is saved.
    expect(
      (
        await change.run({
          action: "account-use-on",
          value: { accountId: account.id, projects: ["proj-web"] },
          evidence: "",
        })
      ).text,
    ).toMatch(/^Give the captain's words, choice or schedule that asked for this change\./);
    expect(core.services.vault.limitedToSync(account.id)).toEqual(["proj-acme"]);
    expect(
      (await run("account-use-on", { accountId: account.id, projects: null })).accounts,
    ).toContainEqual({ id: account.id, useOn: null });
    // Firstmate's own account is its own action, apart from crew work's
    // preference, and its line names the account by label, never by id.
    const seatBefore = core.services.settings.getFirstmateAccount();
    const modelBefore = core.services.settings.getFirstmateModel();
    // An account of another provider than Firstmate's model is refused in
    // words that point at the model, and nothing is saved or written.
    core.services.settings.setFirstmateModel({ provider: "openai-codex", id: "gpt-5.5" });
    const linesBefore = core.services.tasks.list().filter((t) => t.kind === "operation").length;
    expect(
      (
        await change.run({
          action: "firstmate-account",
          value: { accountId: account.id },
          evidence: "captain asked",
        })
      ).text,
    ).toBe(
      "Work is a Grok account, and your first mate answers with Codex. Choose a Grok model for your first mate first.",
    );
    expect(core.services.settings.getFirstmateAccount()).toBe(seatBefore);
    expect(core.services.tasks.list().filter((t) => t.kind === "operation")).toHaveLength(
      linesBefore,
    );
    // The seat starts on Auto: on a fresh profile the welcome's readiness
    // check has already saved the only account as Auto's pick, and a pick
    // that changes nothing files no line.
    core.services.settings.setFirstmateBinding({ provider: "xai", id: "grok-4" }, null);
    expect(await run("firstmate-account", { accountId: account.id })).toEqual({
      accountId: account.id,
    });
    expect(core.services.settings.getFirstmateAccount()).toBe(account.id);
    expect(
      (await core.dispatch("inf:accounts:list", [])).find((entry) => entry.id === account.id)
        ?.pinned,
    ).toBe(false);
    const seatLines = core.services.tasks
      .list()
      .filter((t) => t.kind === "operation" && t.title.startsWith("First mate account"));
    expect(seatLines.map((t) => t.title)).toEqual(["First mate account Work"]);
    core.services.settings.setFirstmateBinding(modelBefore, seatBefore);
    const routing = await core.dispatch("inf:settings:routing:get", []);
    await run("model-pins", { pins: [{ provider: "xai", id: "grok-4" }] });
    await core.dispatch("inf:settings:routing:set", [{ ...routing, dynamicRouting: false }]);
    expect(await core.dispatch("inf:settings:routing:get", [])).toEqual({
      dynamicRouting: true,
      pins: [{ provider: "xai", id: "grok-4" }],
    });
    await expect(
      core.dispatch(
        "inf:settings:routing:set",
        [{ dynamicRouting: routing.dynamicRouting, pins: [] }],
        { kind: "firstmate", wake: "captain", action: "routing" as never, evidence: "asked" },
      ),
    ).rejects.toThrow("outside its action catalog");
    await run("crew-slots", { key: "xai/grok-4", slot: "high", on: true });
    await run("crew-slots", { key: "xai/grok-4", slot: "high", on: false });
    await run("crew-slots-reset", { provider: "xai" });
    const decisions = await core.dispatch("inf:settings:decisions", []);
    const answerer = { kind: "adapted", offering: "xai/grok-4" };
    expect(await run("decision-model", { answerer })).toEqual({ answerer });
    expect((await core.dispatch("inf:settings:decisions", [])).settings.egress).toEqual(
      decisions.settings.egress,
    );
    await expect(
      core.dispatch(
        "inf:settings:decisions:set",
        [{ ...decisions.settings, egress: { jev: { enabled: true } } }],
        { kind: "firstmate", wake: "captain", action: "decision-model", evidence: "asked" },
      ),
    ).rejects.toThrow("outbound consent");
    const refusal = await change.run({
      action: "firstmate-model",
      value: { model: { provider: "cursor", id: "missing" } },
      evidence: "asked",
    });
    expect(refusal.text).toMatch(/cannot run|not connected/);
    // Before attachment, the saved seat is protected too.
    core.services.settings.setFirstmateAccount(account.id);
    expect(
      (
        await change.run({
          action: "account-disconnect",
          value: { accountId: account.id },
          evidence: "asked",
        })
      ).text,
    ).toContain("account it is running on");
    core.services.settings.setFirstmateAccount(null);
    const attachment = vi
      .spyOn(core.services.firstmate, "boundAccount")
      .mockReturnValue(account.id);
    try {
      expect(
        (
          await change.run({
            action: "account-disconnect",
            value: { accountId: account.id },
            evidence: "asked",
          })
        ).text,
      ).toContain("account it is running on");
    } finally {
      attachment.mockRestore();
    }
    await run("firstmate-model", { model: null });
    const priorRefresh = core.services.tasks.list().filter((t) => t.kind === "operation").length;
    await run("refresh-usage", {});
    await run("refresh-usage", {});
    expect(core.services.tasks.list().filter((t) => t.kind === "operation")).toHaveLength(
      priorRefresh + 2,
    );
    // INF-751: his typed words in a schedule he set disconnect on its wake.
    const scheduled = createAppTools({
      dispatch: core.dispatch,
      actor: () => ({ kind: "firstmate", wake: "scheduled" }),
    }).find((t) => t.name === "app_change");
    if (!scheduled) throw new Error("Missing change tool");
    expect(
      JSON.parse(
        (
          await scheduled.run({
            action: "account-disconnect",
            value: { accountId: account.id },
            evidence: "Disconnect the Work account on Friday evening.",
          })
        ).text,
      ).action,
    ).toBe("account-disconnect");
    expect(await core.dispatch("inf:accounts:list", [])).not.toContainEqual(
      expect.objectContaining({ id: account.id }),
    );
    const names = ACTION_NAMES.filter((name) => ACTIONS[name].area === "intelligence");
    const listed = (await state.run({ area: "intelligence" })).text;
    expect([...listed.matchAll(/^- ([a-z-]+) \(/gm)].map(([, name]) => name)).toEqual(names);
    const lines = await Promise.all(
      names.map(async (action) => JSON.parse((await state.run({ action })).text)),
    );
    expect(
      lines.every(
        (l: { action: keyof typeof ACTIONS; captainAllowed: boolean; firstmateAllowed: boolean }) =>
          l.captainAllowed &&
          l.firstmateAllowed ===
            (["asked", "own-words", "judgment"].includes(ACTIONS[l.action].tier) ||
              ACTIONS[l.action].proposes === true),
      ),
    ).toBe(true);
    expect(core.services.tasks.list().filter((t) => t.kind === "operation").length).toBeGreaterThan(
      before,
    );
    await core.dispatch("inf:settings:routing:set", [routing]);
    await core.dispatch("inf:settings:decisions:set", [decisions.settings]);
  });
});
