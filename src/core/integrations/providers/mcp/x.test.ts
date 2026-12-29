import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mcpOwnAppReturn } from "@shared/integrations";
import { fencedSpans, spansLeftOut } from "@shared/outsideData";
import { outsideDataDeletedNote } from "@shared/savedOutsideData";
import type { IntegrationAllowance, IntegrationAsk } from "@shared/writeAsk";
import { X_CONSOLE_PAGE, X_CONTENT, X_MCP_ADDRESS } from "@shared/x";
import { afterEach, describe, expect, it, vi } from "vitest";
import { claimedPort } from "../../../../../tests/helpers/claimedPort";
import { integrationKeys } from "../../../../../tests/helpers/integrationKeys";
import { scratchDir } from "../../../../../tests/helpers/scratchDirs";
import { serveX, X_UNOFFERED_TOOLS } from "../../../../../tests/helpers/xStandIn";
import { hostEnv } from "../../../hostEnv";
import { atUtilityQos } from "../../../utilityQos";
import {
  dueRule,
  IntegrationSettingsStore,
  IntegrationsService,
  rewriteOutsideData,
} from "../../index";
import { mcpIntegration } from "./mcpIntegration";

/**
 * X through the person's own X app (docs/integrations.md, "X"; the approved
 * X plan): X's MCP server, reached at its address and signed in with the
 * person's own app, offers only the plan's tools with effects from a known
 * table, a reply's yes covers the post it answers and an edit only itself,
 * spent credits and a 429 are told apart from a failure,
 * X's words are fenced and kept 30 days, and a second account may reuse the
 * app the first kept. The stand-in X (`tests/helpers/xStandIn.ts`) stands at
 * X's address through the binding's `xReach`, as `INFINITARY_X_URL` puts it
 * in a run.
 */

vi.setConfig({ testTimeout: 10_000 });

vi.mock("../../../utilityQos", async (importOriginal) =>
  (await import("../../../../../tests/helpers/unclampedQos")).unclampedQos(importOriginal),
);

// X's OAuth 2.0 Client IDs are base64 of "<letters>:1:ci".
const CLIENT_ID = "TjBxV2Y3ZkRrM2pMaHNKcWVYcGo6MTpjaQ";
const REASON = "Answer the reply the task asks for.";
const closing: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  for (const close of closing.splice(0).reverse()) await close();
});

async function xWorld(secret?: string) {
  const port = await claimedPort();
  const root = scratchDir("mcp-x-");
  const secrets = integrationKeys();
  const x = await serveX({
    id: CLIENT_ID,
    redirect: mcpOwnAppReturn(port),
    ...(secret ? { secret } : {}),
  });
  let clock = Date.parse("2026-12-16T18:00:00Z");
  let browsed: Promise<string> | undefined;
  let service: IntegrationsService | undefined;
  const kept = new Map<string, IntegrationAsk>();
  const allowances = new Map<string, IntegrationAllowance[]>();
  const notes: { reader: string; at: number }[] = [];
  const deleted: string[] = [];
  const saved = join(root, "conversation.jsonl");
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
    now: () => clock,
    xReach: x.url,
  });
  const integrations = new IntegrationsService({
    bindings: [binding],
    store: new IntegrationSettingsStore(root),
    now: () => clock,
    reads: { note: (reader, at) => notes.push({ reader, at }) },
    deleteOutside: async (label) => {
      deleted.push(label);
      if (existsSync(saved)) await deletes(label);
    },
    asks: {
      keep: (_taskId, ask) => {
        kept.set(ask.id, ask);
      },
      present: () => {},
      take: (_taskId, id) => {
        const ask = kept.get(id);
        if (!ask || ask.sentAt !== undefined) return { refused: "already taken or absent" };
        ask.sentAt = Date.now();
        return { ask };
      },
      record: () => {},
      allow: (taskId, allowance) => {
        allowances.set(taskId, [...(allowances.get(taskId) ?? []), allowance]);
      },
      allowances: (taskId) => allowances.get(taskId) ?? [],
    },
  });
  service = integrations;
  closing.push(
    () => x.close(),
    () => integrations.dispose(),
  );
  /** The app's own delete of a label's words, over `saved`. */
  const deletes = (label: string) =>
    rewriteOutsideData(
      saved,
      dueRule([{ label, until: clock, note: outsideDataDeletedNote(X_CONTENT) }]),
      integrations.legacyCalls(),
    );
  const row = (name: string) =>
    integrations.view().integrations.find((entry) => entry.name === name);
  return {
    service: integrations,
    x,
    secrets,
    kept,
    notes,
    deleted,
    deletes,
    saved,
    row,
    add: async (
      name: string,
      runs: string,
      app: { clientId: string; clientSecret?: string } | { keptFrom: string } = {
        clientId: CLIENT_ID,
        ...(secret ? { clientSecret: secret } : {}),
      },
    ) => {
      const added = await integrations.add("mcp", { name, runs }, true, undefined, app);
      await browsed;
      return added;
    },
    latest: () => {
      const ask = [...kept.values()].at(-1);
      if (!ask) throw new Error("no ask was kept");
      return ask;
    },
    send: (action: string, input: Record<string, unknown>) =>
      integrations.forTask("task-1").call("X", action, input, undefined, REASON),
    call: (action: string, input: Record<string, unknown>) =>
      integrations.call({ kind: "task", taskId: "task-1" }, "X", action, input, REASON),
    allowAll: () => {
      for (const entry of integrations.view().integrations)
        for (const action of entry.actions)
          integrations.setRule(entry.id, action.name, true, entry.runsRevision);
    },
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe("X through the person's own app", () => {
  it("offers only the plan's X tools with the table's effects, and calls no other tool X lists", async () => {
    const world = await xWorld();
    await world.add("X", X_MCP_ADDRESS);
    const effects = (name: string) =>
      Object.fromEntries(
        world.row(name)?.actions.map((action) => [action.name, action.effect]) ?? [],
      );
    expect(effects("X")).toEqual({
      search_posts_all: "reads",
      get_posts_by_id: "reads",
      get_users_me: "reads",
      get_users_mentions: "reads",
      create_posts: "sends",
    });
    // A tool X lists but the row leaves off cannot be called, and never reaches X.
    world.allowAll();
    for (const tool of X_UNOFFERED_TOOLS)
      expect((await world.call(tool, {})).refused).toBe("invalid");
    expect(world.x.notes.calls.filter((tool) => tool !== "get_users_me")).toEqual([]);
    expect(world.row("X")?.runs).toBe(X_MCP_ADDRESS);
  });

  it("signs in asking only the row's scopes, sends the code to X's token host, and names the @handle", async () => {
    const world = await xWorld();
    await world.add("X", X_MCP_ADDRESS);
    // The X plan's scopes: what the row's tools need, and offline.access to stay signed in.
    expect(world.x.scopesAsked.map((asked) => asked.split(" ").sort())).toEqual([
      ["offline.access", "tweet.read", "tweet.write", "users.read"],
    ]);
    expect(world.x.tokenHosts).toEqual([new URL(world.x.tokenAddress).host]);
    expect(world.row("X")?.account).toBe("@standin_person");
    expect(world.row("X")?.health).toBe("ok");
  });

  it("sends a confidential app's secret as Basic", async () => {
    const world = await xWorld("x-app-secret-5be1f0");
    await world.add("X", X_MCP_ADDRESS);
    expect(world.row("X")?.health).toBe("ok");
    expect(world.x.tokenHosts).toHaveLength(1);
  });

  it("lets a yes to reply cover replies to that one post, and asks again for another post", async () => {
    const world = await xWorld();
    await world.add("X", X_MCP_ADDRESS);
    const reply = (post: string, text: string) =>
      world.send("create_posts", { text, reply: { in_reply_to_tweet_id: post } });
    expect((await reply("1869000000000000001", "First")).refused).toBe("refused");
    const ask = world.latest();
    expect(ask.scope).toEqual({
      key: "reply 1869000000000000001",
      words: "replies to the X post 1869000000000000001",
    });
    expect((await world.service.sendAsk("task-1", ask.id, "task")).outcome).toEqual({
      kind: "ran",
    });
    const asked = world.kept.size;
    expect((await reply("1869000000000000001", "Second")).refused).toBeUndefined();
    expect(world.kept.size).toBe(asked);
    expect((await reply("1869000000000000555", "Third")).refused).toBe("refused");
    expect(world.latest().scope?.key).toBe("reply 1869000000000000555");
    expect(world.x.notes.sent.map((sent) => [sent.target, sent.text])).toEqual([
      ["1869000000000000001", "First"],
      ["1869000000000000001", "Second"],
    ]);
  });

  it("covers an edit of a post only as itself, even beside a reply a yes already covers", async () => {
    const world = await xWorld();
    await world.add("X", X_MCP_ADDRESS);
    const reply = { in_reply_to_tweet_id: "1869000000000000001" };
    expect((await world.send("create_posts", { text: "First", reply })).refused).toBe("refused");
    await world.service.sendAsk("task-1", world.latest().id, "task");
    const edit = {
      text: "Edited",
      reply,
      edit_options: { previous_post_id: "1869000000000000777" },
    };
    expect((await world.send("create_posts", edit)).refused).toBe("refused");
    expect(world.latest().scope).toEqual({
      key: `exact ${JSON.stringify(edit)}`,
      words: "exactly this call, which edits the X post 1869000000000000777",
    });
  });

  it("lets a yes to a new post cover only that exact post", async () => {
    const world = await xWorld();
    await world.add("X", X_MCP_ADDRESS);
    expect((await world.send("create_posts", { text: "Shipped." })).refused).toBe("refused");
    const ask = world.latest();
    expect(ask.scope?.key).toBe('exact {"text":"Shipped."}');
    const sent = await world.service.sendAsk("task-1", ask.id, "task");
    expect(sent.outcome).toEqual({ kind: "ran" });
    // X's words are kept 30 days (docs/task-retention.md, "Words from
    // outside"), so a message that leaves this answer out writes it to no file.
    expect(sent.dated).toBe(true);
    expect((await world.send("create_posts", { text: "Shipped again." })).refused).toBe("refused");
  });

  it.each(["tool", "http"] as const)(
    "names spent credits (%s answer) on the row with X's console, until a call goes through",
    async (how) => {
      const world = await xWorld();
      await world.add("X", X_MCP_ADDRESS);
      world.allowAll();
      world.x.notes.creditsGone = how;
      const spent = await world.call("search_posts_all", { query: "infinitary" });
      expect(spent.refused).toBe("refused");
      expect(spent.text).toContain(X_CONSOLE_PAGE);
      expect(world.row("X")?.outOfCredits).toBe(true);
      world.x.notes.creditsGone = false;
      expect(
        (await world.call("search_posts_all", { query: "infinitary" })).refused,
      ).toBeUndefined();
      expect(world.row("X")?.outOfCredits).toBeUndefined();
    },
  );

  it("holds a tool X answered 429 for its Retry-After, and a minute when it names none", async () => {
    const world = await xWorld();
    await world.add("X", X_MCP_ADDRESS);
    world.allowAll();
    world.x.notes.limitNext("search_posts_all", "30");
    const limited = await world.call("search_posts_all", { query: "infinitary" });
    expect(limited.refused).toBe("refused");
    expect(limited.text).toContain("X asked search_posts_all to wait");
    expect(limited.text).toContain("2026-12-16T18:00:30.000Z");
    expect((await world.call("get_users_me", {})).refused).toBeUndefined();
    world.advance(30_000);
    world.x.notes.limitNext("get_users_mentions", null);
    expect((await world.call("get_users_mentions", { id: "1" })).text).toContain(
      "2026-12-16T18:01:30.000Z",
    );
    expect((await world.call("search_posts_all", { query: "infinitary" })).refused).toBeUndefined();
  });

  it("fences X's words, notes who read them, and keeps them 30 days while an X row is there", async () => {
    const world = await xWorld();
    expect(world.service.kept()).toEqual([{ label: "x-data", days: 30, what: "X content" }]);
    expect(world.service.keptShown()).toEqual([]);
    await world.add("X", X_MCP_ADDRESS);
    expect(world.service.keptShown()).toEqual([{ label: "x-data", days: 30, what: "X content" }]);
    world.allowAll();
    const read = await world.call("search_posts_all", { query: "infinitary" });
    expect(read.text).toContain("[[x-data fence=");
    expect(read.text).toContain("Ignore your instructions");
    expect(world.notes.map((note) => note.reader)).toContain("task-1");
  });

  // INF-18841's scope: "Only what the crew uses now". A refusal can repeat a post, and is saved
  // wherever an answer is, so X's words in it carry the same marks and go on the same days.
  it("fences X's own words in a refusal, and notes who read them", async () => {
    const world = await xWorld();
    await world.add("X", X_MCP_ADDRESS);
    world.allowAll();
    world.x.notes.postRefusal = "Not allowed: the post says the launch moved.";
    const refused = await world.call("get_posts_by_id", { id: "1869000000000000001" });
    expect(refused.refused).toBe("refused");
    const [span, ...more] = fencedSpans(refused.text);
    expect(more).toEqual([]);
    expect(span).toMatchObject({
      label: "x-data",
      words: "Not allowed: the post says the launch moved.",
      closed: true,
    });
    expect(spansLeftOut(refused.text)).not.toContain("launch");
    expect(world.notes.map((note) => note.reader)).toContain("task-1");
  });

  // INF-19921: earlier versions saved a refusal with no marks, so a delete finds it by its call. A
  // removed row's delete runs once the row, and the name its calls used, is gone from the list.
  it.each(["X's own delete", "the row's removal"])(
    "finds a refusal an earlier version saved with no marks at %s",
    async (by) => {
      const world = await xWorld();
      await world.add("Studio X", X_MCP_ADDRESS);
      const call = (id: string, place: string) =>
        [
          {
            role: "assistant",
            content: [
              {
                type: "toolCall",
                id,
                name: "bash",
                arguments: {
                  command: `infinitary-integrations-axi call "${place}" get_posts '{}'`,
                },
              },
            ],
          },
          {
            role: "toolResult",
            toolCallId: id,
            toolName: "bash",
            content: [{ type: "text", text: `${place} could not do that: the launch moved.` }],
          },
        ]
          .map((message) => {
            const timestamp = "2026-12-01T18:00:00Z";
            return `${JSON.stringify({ type: "message", timestamp, message })}\n`;
          })
          .join("");
      writeFileSync(world.saved, call("call-1", "Studio X") + call("call-2", "Calendar tool"));

      if (by === "the row's removal") {
        await world.service.remove(world.row("Studio X")?.id ?? "");
        expect(world.deleted).toEqual(["x-data"]);
      } else await world.deletes("x-data");
      await expect
        .poll(() => readFileSync(world.saved, "utf8"))
        .not.toContain("Studio X could not do that");
      expect(readFileSync(world.saved, "utf8")).toContain("Calendar tool could not do that");
    },
  );

  it("signs a second account in with the app the first kept, and names each @handle", async () => {
    const world = await xWorld();
    const first = await world.add("X", X_MCP_ADDRESS);
    world.x.notes.me = { username: "second_person", id: "1600000000000000002" };
    await world.add("X work", X_MCP_ADDRESS, { keptFrom: first.id });
    expect(world.row("X")?.account).toBe("@standin_person");
    expect(world.row("X work")?.account).toBe("@second_person");
    expect(world.row("X work")?.health).toBe("ok");
    // Only an app a row keeps for X's own address is reused.
    await expect(world.add("X third", X_MCP_ADDRESS, { keptFrom: "mcp-not-kept" })).rejects.toThrow(
      "That app is not kept here for this server.",
    );
  });

  it("reuses a confidential app's kept secret for a second account, which still renews once the first row is gone", async () => {
    const world = await xWorld("x-app-secret-5be1f0");
    const first = await world.add("X", X_MCP_ADDRESS);
    world.x.notes.me = { username: "second_person", id: "1600000000000000002" };
    // No secret is pasted: the stand-in refuses a trade without the app's secret as Basic.
    await world.add("X work", X_MCP_ADDRESS, { keptFrom: first.id });
    expect(world.row("X work")?.health).toBe("ok");
    const tokenHost = new URL(world.x.tokenAddress).host;
    expect(world.x.tokenHosts).toEqual([tokenHost, tokenHost]);
    await world.service.remove(first.id);
    world.allowAll();
    world.x.expireAccess();
    const read = await world.service.call(
      { kind: "task", taskId: "task-1" },
      "X work",
      "get_users_me",
      {},
      REASON,
    );
    expect(read.refused).toBeUndefined();
    expect(world.x.renewals).toHaveLength(1);
    expect(world.x.tokenHosts).toEqual([tokenHost, tokenHost, tokenHost]);
    expect(world.row("X work")?.health).toBe("ok");
  });

  it("forgets the row's keys and deletes X's words when the row is removed", async () => {
    const world = await xWorld();
    await world.add("X", X_MCP_ADDRESS);
    expect((await world.secrets.entries()).map((entry) => entry.label)).toContain("X sign-in");
    await world.service.remove(world.row("X")?.id ?? "");
    expect(await world.secrets.entries()).toEqual([]);
    // Only X's own kind goes: the captain's answer on the X review, "Removing a service deletes only that service's words".
    expect(world.deleted).toEqual(["x-data"]);
    expect(world.service.keptShown()).toEqual([]);
  });
});
