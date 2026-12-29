/**
 * Outside issue #1509: a crewmate on an OpenAI-compatible custom model with a
 * 32,768-token context and a 2,048-token output limit, whose first prompt did
 * not fit, folded its conversation again and again and showed the fold notice
 * each time; no turn failed, so the fresh-conversation recovery never ran. The
 * reporter expected the overflow to end the turn and start that recovery.
 *
 * A real CrewSupervisor (tests/helpers/crewHarness.ts) runs a real Pi coding
 * session through a real custom connection (prepare, check, save) against a
 * node:http stand-in. Real timers: Pi skips an overflow whose reply is no
 * newer than its latest fold (`assistantIsFromBeforeCompaction`), so a frozen
 * clock would end the loop on its own.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { fakeCrewmate, intentOf, setup } from "../../../tests/helpers/crewHarness";
import {
  chatFrame,
  customChatCall,
  customChatText,
  sendCustomStream,
} from "../../../tests/helpers/customApiDialect";
import { input, vault } from "../pi/customApiAccountsFixture";
import { createPiSessionFactory, NO_HISTORY_ROOM_TEXT } from "../pi/session";
import type { ModelSession, SessionEvent } from "../session/session";

const MODEL = "operator-model";
const OUTPUT = 2_048;
/** The first mate's wake once the fresh conversation fails on the limit too (`turnWakes.ts`). */
const OVER_LIMIT = "Its conversation is over the model's context limit";
/** Folds that would mean the turn never ends: well past the bound under test. */
const ENDLESS = 8;
/** Below the stand-in cuts a reply at max_tokens, as a real server stops there. */
const REPLY_TOKENS = 20;
/** Real English prose a project's own instructions add to a crewmate's. */
const PROSE = readFileSync(join(__dirname, "../../../docs/architecture.md"), "utf8").replace(
  /[^\x20-\x7e\n]/g,
  " ",
);

type Seen = { kind: "check" | "summary" | "turn"; tokens: number; refused: boolean };

const servers: Server[] = [];
const opened: ModelSession[] = [];
afterEach(async () => {
  for (const session of opened.splice(0)) {
    session.dispose();
    await session.closed().catch(() => {});
  }
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

/**
 * A Chat server with a `context`-token window that counts a request's
 * messages and tool schemas at four bytes a token, refuses one whose count
 * and max_tokens pass the window in vLLM's words, and stops a reply at a
 * max_tokens too small for it.
 */
async function standIn(context: number) {
  const bytesPerToken = 4;
  const seen: Seen[] = [];
  const server = createServer(async (req, res) => {
    let raw = "";
    for await (const chunk of req) raw += chunk;
    if (req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: MODEL }] }));
      return;
    }
    const body = raw ? JSON.parse(raw) : {};
    if (raw.includes("synthetic API connection check")) {
      seen.push({ kind: "check", tokens: 0, refused: false });
      sendCustomStream(
        res,
        raw.includes('"role":"tool"')
          ? customChatText("FIRSTMATE_CUSTOM_API_OK")
          : customChatCall("firstmate_echo", '{"text":"FIRSTMATE_CUSTOM_API_OK"}'),
      );
      return;
    }
    const tokens = Math.ceil(
      Buffer.byteLength(JSON.stringify({ messages: body.messages, tools: body.tools ?? [] })) /
        bytesPerToken,
    );
    const max = Number(body.max_completion_tokens ?? body.max_tokens ?? 0);
    const summary = !Array.isArray(body.tools) || body.tools.length === 0;
    const refused = tokens + max > context;
    seen.push({ kind: summary ? "summary" : "turn", tokens, refused });
    if (!refused && !summary && max > 0 && max < REPLY_TOKENS) {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.end(
        chatFrame({ content: "Read" }) +
          chatFrame({}, "length") +
          `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: tokens, completion_tokens: max } })}\n\n` +
          "data: [DONE]\n\n",
      );
      return;
    }
    if (refused) {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          object: "error",
          message: `This model's maximum context length is ${context} tokens. However, you requested ${tokens + max} tokens (${tokens} in the messages, ${max} in the completion). Please reduce the length of the messages or completion.`,
          type: "BadRequestError",
          param: null,
          code: 400,
        }),
      );
      return;
    }
    sendCustomStream(
      res,
      customChatText(
        summary
          ? "## Goal\nRead the deploy logs and report what failed.\n## Progress\nNothing done yet."
          : "Read the logs; the third part failed.",
        { input: tokens, output: 20 },
      ),
    );
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, seen };
}

/**
 * A crewmate on the stand-in's model, whose instructions carry `pad` bytes of
 * project instructions, with each conversation's events in the order they came.
 * Waits until `done` holds or a conversation folds past any bound.
 */
async function crewOn(
  context: number,
  pad: number,
  done: (crew: {
    folds: (n: number) => number;
    woken: () => boolean;
    closed: () => boolean;
  }) => boolean,
) {
  const api = await standIn(context);
  const world = vault();
  const draft = world.vault.customPrepare({
    ...input(api.baseUrl, "openai-completions"),
    models: [{ id: MODEL, context, output: OUTPUT }],
  });
  await world.vault.customCheck(draft.draftId ?? "", MODEL);
  const account = await world.vault.customSave(draft.draftId ?? "", false);
  const runtime = await world.vault.runtimeFor(account.id);
  const factory = createPiSessionFactory({ agentDir: join(world.paths.userData, "agent") });
  const events: { conversation: number; event: SessionEvent }[] = [];
  const mine: ModelSession[] = [];
  const project = PROSE.repeat(Math.ceil(pad / PROSE.length) || 1).slice(0, pad);
  const h = setup(fakeCrewmate(), {
    open: async (spec) => {
      mkdirSync(spec.cwd, { recursive: true });
      const session = await factory.open({
        ...spec,
        ...(pad > 0
          ? {
              instructions: {
                ...spec.instructions,
                base: `${spec.instructions.base}\n\n<project_instructions>\n${project}\n</project_instructions>`,
              },
            }
          : {}),
        binding: { backend: "pi", accountId: account.id, runtime },
        model: { provider: account.providerId, id: MODEL },
      });
      const conversation = mine.length;
      mine.push(session);
      opened.push(session);
      session.subscribe((event) => events.push({ conversation, event }));
      return session;
    },
  });
  await h.supervisor.intake.commission({
    title: "Read the deploy logs",
    intent: intentOf("read every deploy log part and report what failed"),
  });
  const folds = (conversation: number) =>
    events.filter((e) => e.conversation === conversation && e.event.type === "context_compacted")
      .length;
  const failures = (conversation: number) =>
    events
      .filter((e) => e.conversation === conversation && e.event.type === "turn_failed")
      .map((e) => e.event);
  const woken = () => h.ops.some((line) => line.includes(OVER_LIMIT));
  const closed = () => events.some((e) => e.event.type === "turn_closed");
  const endless = () => folds(0) >= ENDLESS || folds(1) >= ENDLESS;
  await vi.waitFor(() => expect(done({ folds, woken, closed }) || endless()).toBe(true), {
    timeout: 60_000,
    interval: 50,
  });
  // A turn that folds without end is stopped here, as the reporter stopped theirs.
  if (endless()) for (const session of mine) await session.abort().catch(() => {});
  return { api, folds, failures, woken };
}

it("ends a turn that folds without end after two folds, so the recovery runs", async () => {
  const window = 32_768;
  // A crewmate with only its own instructions fits this model with room to
  // spare: the server counts its first request.
  const roomy = await crewOn(window, 0, ({ closed }) => closed());
  const first = roomy.api.seen.find((seen) => seen.kind === "turn")?.tokens ?? window;
  const room = window - OUTPUT - first;
  expect(room).toBeGreaterThan(1_000);
  // Project instructions that leave about 400 tokens of history room, so its
  // kept turns, a quarter of it, cannot keep the fold line: every fold has
  // that line to summarize and Pi always finds something to fold, as in the
  // report. Any history room left keeps the turn from being refused unsent.
  const { api, folds, failures, woken } = await crewOn(window, 4 * (room - 400), ({ woken }) =>
    woken(),
  );
  expect(api.seen.some((seen) => seen.kind === "turn")).toBe(true);
  // Pi's one retry for the prompt, and one for the fold line steered after
  // that retry's fold; the second retry's fold is not steered, so the next
  // overflow ends the turn.
  expect(folds(0)).toBe(2);
  expect(failures(0)).toMatchObject([{ type: "turn_failed", contextOverflow: true }]);
  // The fresh conversation fails the same way, and the first mate hears.
  expect(folds(1)).toBe(2);
  expect(failures(1)).toMatchObject([{ type: "turn_failed", contextOverflow: true }]);
  expect(woken()).toBe(true);
}, 120_000);

it("refuses a turn unsent as the context limit when instructions, tools and output fill the window", async () => {
  // An 8,192-token window less the 2,048-token output limit cannot hold a
  // crewmate's instructions and tool schemas.
  const { api, folds, failures, woken } = await crewOn(8_192, 0, ({ woken }) => woken());

  expect(api.seen.filter((seen) => seen.kind !== "check")).toEqual([]);
  for (const conversation of [0, 1]) {
    expect(folds(conversation)).toBe(0);
    expect(failures(conversation)).toEqual([
      expect.objectContaining({ error: NO_HISTORY_ROOM_TEXT, contextOverflow: true }),
    ]);
  }
  expect(woken()).toBe(true);
}, 90_000);
