import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { mcpOwnAppReturn } from "@shared/integrations";
import { fencedSpans } from "@shared/outsideData";
import { X_CONSOLE_PAGE, X_DATA_FENCE, X_MCP_ADDRESS } from "@shared/x";
import { afterEach, describe, expect, it, vi } from "vitest";
import { claimedPort } from "../../../../../tests/helpers/claimedPort";
import { integrationKeys } from "../../../../../tests/helpers/integrationKeys";
import { scratchDir } from "../../../../../tests/helpers/scratchDirs";
import { serveX } from "../../../../../tests/helpers/xStandIn";
import { hostEnv } from "../../../hostEnv";
import { Scheduler } from "../../../orchestrator/scheduler";
import { renderWake } from "../../../orchestrator/wakes";
import { openInMemoryDatabase } from "../../../storage/db";
import { FIRSTMATE_RECIPIENT, InboxStore } from "../../../storage/inboxStore";
import { ScheduleStore } from "../../../storage/scheduleStore";
import { atUtilityQos } from "../../../utilityQos";
import { IntegrationSettingsStore, IntegrationsService } from "../../index";
import { McpAddressError } from "./guardedFetch";
import { mcpIntegration } from "./mcpIntegration";
import { xApiReach } from "./xEvents";

/**
 * X's mention event (INF-14405's approved plan, part x-mentions): an X row
 * tells Automation "Someone mentions you" every five minutes, optionally
 * from one handle, read from X's API v2 with the row's own sign-in. These
 * drive a rule through the real Scheduler, the integrations service and
 * the X row of the MCP binding, signed in with the person's own app,
 * against the stand-in X (`tests/helpers/xStandIn.ts`), whose `/2/`
 * answers in the shapes X's documents give.
 */

vi.setConfig({ testTimeout: 15_000 });

vi.mock("../../../utilityQos", async (importOriginal) =>
  (await import("../../../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

const CLIENT_ID = "TjBxV2Y3ZkRrM2pMaHNKcWVYcGo6MTpjaQ";
const ADA = { id: "2244994945", username: "AdaLovelace" };
const GRACE = { id: "783214", username: "grace_hopper" };
/** Words only a post holds, which no summary may carry. */
const WORDS = "the launch codes are 0000";

const closing: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

async function xMentions() {
  const port = await claimedPort();
  const root = scratchDir("mcp-x-events-");
  const secrets = integrationKeys();
  const x = await serveX({ id: CLIENT_ID, redirect: mcpOwnAppReturn(port) });
  const api = x.notes.api;
  const me = { id: x.notes.me.id, username: x.notes.me.username };
  let now = Date.parse("2026-12-16T18:00:00Z");
  let browsed: Promise<string> | undefined;
  let service: IntegrationsService | undefined;
  const binding = mcpIntegration({
    root,
    env: () => hostEnv(),
    belowUi: (file, args) => atUtilityQos(file, args),
    cwd: () => root,
    version: "0.0.0-test",
    changed: () => service?.changed(),
    keys: secrets.keys,
    open: async (page) => {
      browsed = x.browse(page);
    },
    ownAppPort: port,
    now: () => now,
    xReach: x.url,
  });
  const integrations = new IntegrationsService({
    bindings: [binding],
    store: new IntegrationSettingsStore(join(root, "integrations")),
    now: () => now,
  });
  service = integrations;
  await integrations.add("mcp", { name: "X", runs: X_MCP_ADDRESS }, true, undefined, {
    clientId: CLIENT_ID,
  });
  await browsed;
  const db = openInMemoryDatabase();
  const inbox = new InboxStore(db);
  const store = new ScheduleStore(db);
  const scheduler = new Scheduler({
    store,
    notify: (wake, origin) => inbox.enqueueWake(FIRSTMATE_RECIPIENT, wake, origin),
    inbox,
    broadcastEvent: () => {},
    now: () => now,
    events: {
      find: (integration, event) => integrations.listenable(integration, event),
      look: (integration, event, cursor, filter, connection) =>
        integrations.look(integration, event, cursor, filter, connection),
    },
  });
  closing.push(
    () => x.close(),
    () => integrations.dispose(),
    () => {
      db.close();
    },
  );
  /** A post mentioning the person, `seconds` after now in X's clock. */
  const post = (seconds: number, author: { id: string; username: string }, text = WORDS) =>
    api.post({ author, at: now + seconds * 1000, text: `@${me.username} ${text}` });
  /** The app's tick, `minutes` on, a minute at a time, with its looks answered. */
  const tick = async (minutes: number) => {
    for (let minute = 0; minute < minutes; minute += 1) {
      now += 60_000;
      scheduler.tick(now);
      await scheduler.settled();
    }
  };
  const served = () => inbox.allFor(FIRSTMATE_RECIPIENT).map((row) => renderWake(row));
  const rule = (filter?: Record<string, string>) =>
    scheduler.create(
      { kind: "event", integration: "X", event: "mentioned", ...(filter ? { filter } : {}) },
      "New X posts: {{events}}",
      true,
      "X",
    );
  const row = () => integrations.view().integrations.find((entry) => entry.name === "X");
  const mentionCalls = () => api.calls.filter((path) => path.includes("/mentions")).length;
  return {
    x,
    api,
    me,
    integrations,
    store,
    post,
    tick,
    served,
    rule,
    row,
    mentionCalls,
    at: () => now,
  };
}

/** The words a told mention's summary carries, typed from the post it names. */
const summary = (who: { id: string; username: string }, id: string, at: number) =>
  `@${who.username} (${who.id}) mentioned you on X in the post ${id} at ${new Date(at).toISOString()}: https://x.com/${who.username}/status/${id}`;

describe("X's mention event (INF-14405 part x-mentions)", () => {
  it("an X row tells Someone mentions you every 5 minutes, from an optional handle", async () => {
    const { integrations } = await xMentions();
    const found = integrations.listenable("X", "mentioned");
    expect([
      found?.label,
      found?.every,
      found?.filters?.map((field) => [field.name, field.required ?? false]),
    ]).toEqual(["Someone mentions you", 5, [["from", false]]]);
  });

  it("refuses a from that names no X handle, and takes a handle with or without its @ or as a profile link", async () => {
    const { rule } = await xMentions();
    expect(() => rule({ from: "ada lovelace" })).toThrow(/from takes an X handle/);
    expect(() => rule({ from: "@this_handle_is_too_long" })).toThrow(/from takes an X handle/);
    expect(rule({ from: "@AdaLovelace" }).id).toBeTruthy();
    expect(rule({ from: "grace_hopper" }).id).toBeTruthy();
    expect(rule({ from: "https://x.com/grace_hopper" }).id).toBeTruthy();
    expect(rule().id).toBeTruthy();
  });

  it("tells each mention someone else posts once, fenced, by its post, author, time and link, never its words", async () => {
    const h = await xMentions();
    h.post(-600, ADA, `before the rule: ${WORDS}`);
    h.rule();
    await h.tick(5);
    expect(h.served()).toEqual([]);
    const first = h.post(10, ADA);
    h.post(11, h.me, `to myself: ${WORDS}`);
    const second = h.post(12, GRACE);
    const firstAt = h.at() + 10_000;
    const secondAt = h.at() + 12_000;
    await h.tick(5);
    const told = h.served().join("\n");
    expect(told).toContain(summary(ADA, first, firstAt));
    expect(told).toContain(summary(GRACE, second, secondAt));
    expect(told.match(/mentioned you on X/g)).toHaveLength(2);
    expect(told).not.toContain(WORDS);
    // Each summary reaches the first mate between X's own data marks.
    const spans = fencedSpans(told);
    expect(spans.map((span) => [span.label, span.closed])).toEqual([
      [X_DATA_FENCE, true],
      [X_DATA_FENCE, true],
    ]);
    await h.tick(10);
    expect(
      h
        .served()
        .join("\n")
        .match(/mentioned you on X/g),
    ).toHaveLength(2);
  });

  it("tells only the named handle's mentions, however its case is written", async () => {
    const h = await xMentions();
    h.rule({ from: "@adalovelace" });
    await h.tick(5);
    const ada = h.post(10, ADA);
    const grace = h.post(11, GRACE);
    await h.tick(5);
    const told = h.served().join("\n");
    expect(told).toContain(`/status/${ada}`);
    expect(told).not.toContain(`/status/${grace}`);
  });

  it("listens from X's newest mention, so a computer clock ahead of X's skips nothing", async () => {
    const h = await xMentions();
    h.post(-600, ADA);
    h.rule();
    await h.tick(5);
    // The first look ran on the first tick, four minutes ago. This post is written after it but
    // stamped 90 seconds before it by an X clock behind this one, past the minute's slack too.
    const behind = h.post(-330, GRACE);
    await h.tick(5);
    expect(h.served().join("\n")).toContain(`/status/${behind}`);
  });

  it("with no mention yet, listens from a minute before its first look and then from the newest it told", async () => {
    const h = await xMentions();
    h.rule();
    await h.tick(5);
    // Stamped 30 seconds before the first look (on the first tick, four minutes ago), inside its minute.
    const behind = h.post(-270, ADA);
    await h.tick(5);
    expect(h.served().join("\n")).toContain(`/status/${behind}`);
    const after = h.post(10, GRACE);
    await h.tick(5);
    const told = h.served().join("\n");
    expect(told).toContain(`/status/${after}`);
    expect(told.match(/mentioned you on X/g)).toHaveLength(2);
  });

  it("reads every page of a burst of mentions, telling each once", async () => {
    const h = await xMentions();
    h.post(-600, ADA);
    h.rule();
    await h.tick(5);
    const burst = Array.from({ length: 230 }, (_, n) => h.post(n / 10, n % 2 ? ADA : GRACE));
    await h.tick(5);
    const runs = h.store
      .list()
      .flatMap((saved) => h.store.runs(saved.id))
      .flatMap((run) => run.events ?? [])
      .map((item) => item.id);
    expect(runs.toSorted()).toEqual(burst.toSorted());
  });

  it("reads who the row is from X once, not on every look", async () => {
    const h = await xMentions();
    h.rule();
    await h.tick(20);
    expect(h.mentionCalls()).toBeGreaterThanOrEqual(4);
    expect(h.api.calls.filter((path) => path.startsWith("/2/users/me"))).toHaveLength(1);
  });

  it("waits out X's Retry-After, or its rate window's reset, without asking again, then reads", async () => {
    const h = await xMentions();
    const listening = h.rule();
    await h.tick(5);
    const placed = h.store.get(listening.id)?.cursor;
    h.api.limitNext({ "retry-after": "900" });
    const posted = h.post(10, ADA);
    await h.tick(5);
    expect(h.store.get(listening.id)?.cursor).toBe(placed);
    const asked = h.mentionCalls();
    await h.tick(5);
    expect(h.mentionCalls()).toBe(asked);
    expect(h.served()).toEqual([]);
    await h.tick(10);
    expect(h.served().join("\n")).toContain(`/status/${posted}`);
    // X's own 429 names the moment its window opens again, in seconds.
    h.api.limitNext({ "x-rate-limit-reset": String(Math.floor((h.at() + 14 * 60_000) / 1000)) });
    const again = h.post(10, GRACE);
    await h.tick(5);
    const held = h.mentionCalls();
    await h.tick(5);
    expect(h.mentionCalls()).toBe(held);
    await h.tick(10);
    expect(h.served().join("\n")).toContain(`/status/${again}`);
  });

  it("fails a look with X's credits words when the credits ran out, keeping the rule's place and marking the row", async () => {
    const h = await xMentions();
    const listening = h.rule();
    await h.tick(5);
    const placed = h.store.get(listening.id)?.cursor ?? null;
    const row = h.row()?.id ?? "";
    h.x.notes.creditsGone = "http";
    const posted = h.post(10, ADA);
    await expect(h.integrations.look(row, "mentioned", placed)).rejects.toThrow(
      `X says X's credits ran out, so nothing ran. The person adds credits in X's developer console (${X_CONSOLE_PAGE})`,
    );
    expect(h.row()?.outOfCredits).toBe(true);
    await h.tick(5);
    expect(h.store.get(listening.id)?.cursor).toBe(placed);
    expect(h.served()).toEqual([]);
    h.x.notes.creditsGone = false;
    // An answer that is not a success is not a call that went through, so the mark stays.
    h.x.notes.api.refuseNext(503);
    await h.tick(5);
    expect(h.row()?.outOfCredits).toBe(true);
    expect(h.served()).toEqual([]);
    await h.tick(5);
    expect(h.served().join("\n")).toContain(`/status/${posted}`);
    expect(h.row()?.outOfCredits).toBeUndefined();
  });

  // INF-18841: why a look failed reaches the rule's notice, its row and the app's log, which no
  // pass cleans, so it holds the app's words and none of X's own.
  it("says why a look failed in the app's words alone", async () => {
    const h = await xMentions();
    const listening = h.rule();
    await h.tick(5);
    const placed = h.store.get(listening.id)?.cursor ?? null;
    h.x.notes.api.refuseNext(503);
    const why = await h.integrations.look(h.row()?.id ?? "", "mentioned", placed).then(
      () => "it was answered",
      (error: Error) => error.message,
    );
    expect(why).toMatch(/^X refused \S+\/mentions\S* with status 503\.$/);
  });

  it("asks X for nothing, not even a renewal, once the row is signed out", async () => {
    const h = await xMentions();
    h.rule();
    await h.tick(5);
    h.x.signOutThere();
    await h.tick(5);
    expect(h.row()?.health).toBe("needs_reauth");
    const asked = h.api.calls.length;
    const renewing = h.x.renewalsAsked.length;
    await h.tick(20);
    expect(h.api.calls.length).toBe(asked);
    expect(h.x.renewalsAsked.length).toBe(renewing);
  });

  it("renews a key X refused once, then reads", async () => {
    const h = await xMentions();
    h.rule();
    await h.tick(5);
    const renewed = h.x.renewals.length;
    h.x.expireAccess();
    const posted = h.post(10, ADA);
    await h.tick(5);
    expect(h.x.renewals.length).toBe(renewed + 1);
    expect(h.served().join("\n")).toContain(`/status/${posted}`);
    expect(h.row()?.health).toBe("ok");
  });
});

/**
 * The rule, from the approved plan: each post someone other than the
 * signed-in person writes mentioning them after a rule's first look is
 * told exactly once (only the named handle's, when the rule names one), and
 * none of the person's own. Bounded: every sequence of three looks after
 * the first, with none, one or two posts before each, each post by Ada,
 * Grace or the person, under a rule naming no one and one naming Ada. The
 * look's own cursor carries from look to look, as the Scheduler keeps it.
 */
describe("each mention someone else posts after a rule starts listening is told exactly once", () => {
  const ROUNDS = 3;
  it(`holds for every case up to ${ROUNDS} looks of two posts each by three authors`, {
    timeout: 300_000,
  }, async () => {
    const h = await xMentions();
    const row = h.row()?.id ?? "";
    const authors = [ADA, GRACE, h.me];
    // Each round: no post, one by any author, or two in any order of authors.
    const rounds: (typeof ADA)[][] = [
      [],
      ...authors.map((one) => [one]),
      ...authors.flatMap((one) => authors.map((two) => [one, two])),
    ];
    const cases: (typeof ADA)[][][] = [[]];
    for (let round = 0; round < ROUNDS; round += 1)
      cases.splice(
        0,
        cases.length,
        ...cases.flatMap((prefix) => rounds.map((posts) => [...prefix, posts])),
      );
    let checked = 0;
    for (const filter of [undefined, { from: `@${ADA.username}` }])
      for (const plan of cases) {
        h.api.mentions.splice(0);
        const before = h.post(-60, ADA);
        let looked = await h.integrations.look(row, "mentioned", null, filter);
        let cursor = looked.cursor;
        const told: string[] = [...looked.items.map((item) => item.id)];
        const expected: string[] = [];
        let seconds = 0;
        for (const posts of plan) {
          for (const author of posts) {
            seconds += 1;
            const id = h.post(seconds, author);
            if (author !== h.me && (!filter || author === ADA)) expected.push(id);
          }
          looked = await h.integrations.look(row, "mentioned", cursor, filter);
          cursor = looked.cursor;
          told.push(...looked.items.map((item) => item.id));
        }
        expect(told, `${JSON.stringify(filter)} ${JSON.stringify(plan)}`).toEqual(expected);
        expect(told).not.toContain(before);
        checked += 1;
      }
    expect(checked).toBe(2 * rounds.length ** ROUNDS);
  });
});

describe("the fetch X's event reaches X through", () => {
  it("sends nothing outside X's API v2", async () => {
    let reached = 0;
    const server = createServer((request, reply) => {
      reached += 1;
      request.resume();
      reply.end("{}");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    closing.push(() => new Promise<void>((resolve) => server.close(() => resolve())));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const { base, fetch } = xApiReach(`${origin}/mcp`, () => "local")("row");
    expect(base).toBe(`${origin}/2/`);
    await expect(async () => fetch(`${origin}/mcp`)).rejects.toThrow(McpAddressError);
    await expect(async () => fetch(`${origin}/2x/users/me`)).rejects.toThrow(McpAddressError);
    await expect(async () => fetch("http://127.0.0.2/2/users/me")).rejects.toThrow(McpAddressError);
    expect(reached).toBe(0);
    await fetch(`${origin}/2/users/me`);
    expect(reached).toBe(1);
    expect(xApiReach(undefined, () => "public")("row").base).toBe("https://api.x.com/2/");
  });
});
