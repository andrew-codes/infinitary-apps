/**
 * Outside issue #984: a first mate on a custom connection sent every summary
 * of a long conversation with its 8,192-token reply cap, never the
 * connection's own 32,768, so a longer summary was cut, nothing was saved and
 * the same request went out again on every message. The fix: a summary gets
 * the connection's own limit, and one cut at that whole limit moves the first
 * mate to a fresh conversation (docs/firstmate-runaway-hardening.md,
 * "Conversation length").
 *
 * The real FirstmateAgent on a real Pi session, through a real custom
 * connection (prepare, check, save) against a node:http stand-in that cuts a
 * summary sent with less room than it takes. Real timers, as Pi compares a
 * reply's own stamp with its latest summary's.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import {
  chatFrame,
  customChatCall,
  customChatText,
  sendCustomStream,
} from "../../../tests/helpers/customApiDialect";
import { setup } from "../../../tests/helpers/firstmateHarness";
import { input, vault } from "../pi/customApiAccountsFixture";
import { createPiSessionFactory } from "../pi/session";
import type { ModelSession, SessionEvent, SessionSpec } from "../session/session";
import { FIRSTMATE_MAX_OUTPUT_TOKENS } from "./seat";

const MODEL = "operator-model";
const WINDOW = 200_000;
// Under the room a summary of a nearly full window leaves, so Pi trims no request sent at it.
const OUTPUT = 24_000;
const EARLIEST = "Note that the release waits on the migration check.";
const SUMMARY = "## Goal\nShip the release once the migration check passes.";
/** One long answer, about 8,000 tokens at the stand-in's four bytes a token. */
const LONG_REPLY = "The crew keeps this fact about the release on record. ".repeat(600);

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
});

type Seen = { summary: boolean; limit: number; raw: string };

/** A Chat server whose summaries take `needs` output tokens, and stop for length when sent fewer. */
async function standIn(needs: number) {
  const seen: Seen[] = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    if (req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: MODEL }] }));
      return;
    }
    if (raw.includes("synthetic API connection check")) {
      sendCustomStream(
        res,
        raw.includes('"role":"tool"')
          ? customChatText("FIRSTMATE_CUSTOM_API_OK")
          : customChatCall("firstmate_echo", '{"text":"FIRSTMATE_CUSTOM_API_OK"}'),
      );
      return;
    }
    const body = JSON.parse(raw);
    const limit = Number(body.max_completion_tokens ?? body.max_tokens);
    const summary = !body.tools?.length;
    const tokens = Math.ceil(Buffer.byteLength(raw) / 4);
    seen.push({ summary, limit, raw });
    if (summary && limit < needs) {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.end(
        chatFrame({ content: "## Goal\nShip the" }) +
          chatFrame({}, "length") +
          `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: tokens, completion_tokens: limit } })}\n\n` +
          "data: [DONE]\n\n",
      );
      return;
    }
    const text = summary ? SUMMARY : LONG_REPLY;
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end(
      customChatText(text, { input: tokens, output: summary ? needs : Math.ceil(text.length / 4) }),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
  return { baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, seen };
}

/** The first mate on that connection, told things until its first summary was asked for. */
async function untilSummary(needs: number) {
  const lab = await standIn(needs);
  const world = vault();
  const draft = world.vault.customPrepare({
    ...input(lab.baseUrl, "openai-completions"),
    models: [{ id: MODEL, context: WINDOW, output: OUTPUT }],
  });
  await world.vault.customCheck(draft.draftId ?? "", MODEL);
  const account = await world.vault.customSave(draft.draftId ?? "", false);
  const runtime = await world.vault.runtimeFor(account.id);
  const factory = createPiSessionFactory({ agentDir: join(world.paths.userData, "agent") });
  const sessions: ModelSession[] = [];
  const events: SessionEvent[] = [];
  const fm = setup({
    piSeat: async (spec: SessionSpec) => {
      const session = await factory.open({
        ...spec,
        binding: { backend: "pi", accountId: account.id, runtime },
        model: { provider: account.providerId, id: MODEL },
      });
      session.subscribe((event) => events.push(event));
      sessions.push(session);
      return session;
    },
  });
  closers.push(async () => {
    await fm.agent.dispose();
    for (const session of sessions) await session.closed();
  });
  const answered = () => events.filter((event) => event.type === "turn_closed" && event.text);
  /** Say one thing and wait for its answer, in this conversation or a fresh one. */
  const say = async (text: string) => {
    const before = answered().length;
    await fm.agent.converse(text);
    await vi.waitFor(
      () => {
        expect(answered().length).toBeGreaterThan(before);
        expect(fm.agent.isBusy()).toBe(false);
      },
      { timeout: 10_000, interval: 10 },
    );
  };
  const summaries = () => lab.seen.filter((request) => request.summary);
  await say(EARLIEST);
  for (let turn = 0; summaries().length === 0 && turn < 40; turn++) await say(`Go on, ${turn}.`);
  return { lab, fm, sessions, say, summaries };
}

it("saves a summary that needs more than the reply cap, sent with the connection's own limit", async () => {
  const { lab, fm, sessions, say, summaries } = await untilSummary(20_000);
  // Pi writes this summary in two parts, the older turns and the start of the turn it splits.
  // Each part's smaller first try was cut, and the whole limit held it.
  const limits = summaries().map((request) => request.limit);
  expect(limits).toEqual([expect.any(Number), OUTPUT, expect.any(Number), OUTPUT]);
  expect(limits[0]).toBeLessThan(20_000);
  await say("What is left to do?");
  // It was saved, so the next message asks for no other.
  expect(summaries()).toHaveLength(4);
  // The same conversation goes on from the saved summary, its replies at the reply cap.
  expect(sessions).toHaveLength(1);
  const last = lab.seen.at(-1);
  expect(last?.raw).toContain("Ship the release once the migration check passes.");
  expect(last?.raw).not.toContain(EARLIEST);
  const replies = lab.seen.filter((request) => !request.summary);
  expect(new Set(replies.map((request) => request.limit))).toEqual(
    new Set([FIRSTMATE_MAX_OUTPUT_TOKENS]),
  );
  expect(fm.cards().map((card) => card.title)).not.toContain("Your first mate hit a problem");
}, 60_000);

it("answers in a fresh conversation once a summary is cut at the connection's whole limit", async () => {
  const { lab, fm, sessions, say, summaries } = await untilSummary(40_000);
  await say("What is left to do?");
  await say("And after that?");
  // The failing summary went out once at the whole limit and never again.
  expect(summaries().map((request) => request.limit)).toEqual([expect.any(Number), OUTPUT]);
  expect(sessions).toHaveLength(2);
  expect(lab.seen.at(-1)?.raw).toContain("And after that?");
  expect(lab.seen.at(-1)?.raw.length).toBeLessThan(lab.seen.at(-4)?.raw.length ?? 0);
  expect(fm.cards().map((card) => card.title)).not.toContain("Your first mate hit a problem");
}, 60_000);
