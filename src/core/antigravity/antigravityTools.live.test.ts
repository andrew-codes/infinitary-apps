import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ANTIGRAVITY_PROVIDER_ID } from "@shared/antigravity";
import { STARTER_SLOTS } from "@shared/modelSlots";
import { describe, expect, it, vi } from "vitest";
import { liveSwitch } from "../../../tests/helpers/closedRun";
import { codingSpec } from "../../../tests/helpers/codingSession";
import { crewmateToolDelegate } from "../../../tests/helpers/crewmateToolDelegate";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { CREWMATE_TOOLS } from "../pi/crewmateTaskTools";
import type { SessionEvent } from "../session/session";
import { bindTools } from "../session/tools";
import { readSession, sessionToolCalls } from "../storage/sessionReader";
import type { OfferedModel } from "./acpReading";
import { resolveAgyExecutable } from "./agyExecutable";
import { ANTIGRAVITY_WORDS } from "./antigravitySession";
import { createAntigravitySessionFactory } from "./session";
import { agyServedTool, agyTokens } from "./toolBudget";
import { familyOf } from "./usageReport";

/**
 * Intent: issue #324 and the captain's words on INF-9197, "we should make it
 * so that we can NEVER silently drop a tool when we're exceeding budget".
 * The installed Antigravity program, on the sign-in it already holds, is
 * served the app's real crewmate tool list, never a one-tool stand-in, and
 * calls the largest of them and emit_card. The program cuts the largest of
 * the app's tools first, so a call of the largest that the program runs
 * shows it cut none (docs/antigravity-client.md, "The tool budget").
 *
 * OPT-IN ONLY (`INFINITARY_ANTIGRAVITY_TOOLS_LIVE=1`), never in CI: it spends
 * one turn of the person's Google AI plan, so a crewmate asks the person
 * first. The program runs in the crewmate's own folder beside its record,
 * as the app runs it (`--gemini-dir`), here inside a scratch folder, so none
 * of the person's own skills or servers share the budget, and every tool
 * answers through a stand-in, so nothing reaches the person's cards,
 * tasks or project host. It never starts a sign-in: a signed-out program
 * fails with the signed-out words.
 *
 * With `INFINITARY_ANTIGRAVITY_LIVE_FAMILY` set, such as `claude`, the turn
 * runs on a model of that family the sign-in offers, as #982 asks of a
 * Claude crewmate; a sign-in that offers none fails naming what it offers.
 *
 * With `INFINITARY_ANTIGRAVITY_LIVE_ACCOUNT_DIR` set to an app account's
 * Antigravity folder (`accounts/google-antigravity/<id>/home/.gemini`), the
 * turn runs on that account's sign-in the way the app runs a crewmate on it,
 * in a crew folder of its own linked to the account's token, so the person
 * signs in from the app alone.
 */

const LIVE = liveSwitch("INFINITARY_ANTIGRAVITY_TOOLS_LIVE");
const FAMILY = process.env.INFINITARY_ANTIGRAVITY_LIVE_FAMILY;
const ACCOUNT_DIR = process.env.INFINITARY_ANTIGRAVITY_LIVE_ACCOUNT_DIR;

// A cold program start, a model choice and one turn with two tool calls.
vi.setConfig({ testTimeout: 300_000 });

describe.runIf(LIVE)("Antigravity on this computer's own sign-in", () => {
  it("runs the largest of the app's crewmate tools and emit_card, cutting none", async () => {
    const home = scratchDir("infinitary-antigravity-live-");
    const cwd = join(home, "project");
    mkdirSync(cwd, { recursive: true });
    const tools = bindTools(CREWMATE_TOOLS, crewmateToolDelegate());
    const largest = tools
      .map((tool) => ({ name: tool.name, tokens: agyTokens(agyServedTool(tool)) }))
      .sort((a, b) => b.tokens - a.tokens || (a.name < b.name ? -1 : 1))[0]?.name;
    expect(largest).toBeTruthy();
    let offered: readonly OfferedModel[] = [];
    const factory = createAntigravitySessionFactory({
      clientVersion: "0.0.0-live",
      launch: (env) => {
        const command = resolveAgyExecutable(env);
        return command ? { command, args: ["acp"] } : undefined;
      },
      ...(ACCOUNT_DIR ? { accountFolder: () => ACCOUNT_DIR } : {}),
      onOffered: (_accountId, models) => {
        offered = models;
      },
    });
    const spec = codingSpec({
      binding: { backend: "antigravity", accountId: "live" },
      cwd,
      instructions: "You are checking which tools you have. Keep every answer to one short line.",
      tools,
      recordDir: join(home, "record"),
    });
    let model: OfferedModel | undefined;
    if (FAMILY) {
      // Opening a conversation sends no prompt, so asking what the sign-in offers spends nothing.
      const probe = await factory.open(spec);
      probe.dispose();
      await probe.closed();
      model = offered.find((each) => familyOf(each) === FAMILY);
      expect(model, `offered: ${offered.map((each) => each.id).join(", ")}`).toBeDefined();
      // The levels a sign-in starts with name this family's models by id, so
      // the sign-in must offer each of them under that id.
      const starters = Object.keys(STARTER_SLOTS[ANTIGRAVITY_PROVIDER_ID] ?? {}).filter(
        (id) => familyOf({ id }) === FAMILY,
      );
      expect(
        starters.filter((id) => !offered.some((each) => each.id === id)),
        `offered: ${offered.map((each) => each.id).join(", ")}`,
      ).toEqual([]);
    }
    const session = await factory.open(
      model ? { ...spec, model: { provider: ANTIGRAVITY_PROVIDER_ID, id: model.id } } : spec,
    );
    if (model) expect(session.modelRef()?.id).toBe(model.id);
    // The run's transcript names what the sign-in offered and the model the turn ran on.
    console.log(`offered: ${offered.map((each) => each.id).join(", ")}`);
    console.log(`turn model: ${session.modelRef()?.id}`);
    const events: SessionEvent[] = [];
    session.subscribe((event) => events.push(event));
    try {
      await session.prompt(
        `Call the tool ${largest} once, then the tool emit_card once with the title "Tool check", each with the smallest arguments its schema allows, whether or not a call succeeds. Then answer DONE.`,
      );
    } finally {
      session.dispose();
      await session.closed();
    }
    const failures = events.flatMap((event) => (event.type === "turn_failed" ? [event.error] : []));
    expect(failures).not.toContain(ANTIGRAVITY_WORDS.toolCut(largest as string));
    expect(failures).not.toContain(ANTIGRAVITY_WORDS.toolCut("emit_card"));
    const path = session.recordPath();
    expect(path).toBeTruthy();
    const text = readSession(path as string).text;
    const called = sessionToolCalls(text, "pi").map((call) => call.name);
    expect(called).toEqual(expect.arrayContaining([largest, "emit_card"]));
    expect(readFileSync(path as string, "utf8")).not.toMatch(/is not enabled for server/);
    expect(failures).toEqual([]);
    // The program kept its state in the crewmate's own folder, not the person's.
    expect(readdirSync(join(home, "record", "antigravity")).length).toBeGreaterThan(0);
  });
});
