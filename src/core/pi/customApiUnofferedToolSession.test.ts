import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { Type } from "typebox";
import { afterEach, describe, expect, it } from "vitest";
import {
  beginAnthropicStream,
  finishAnthropicStream,
  writeAnthropicText,
} from "../../../tests/helpers/anthropicDialect";
import { customCallsReply } from "../../../tests/helpers/customApiCalls";
import {
  customChatText,
  customResponsesText,
  sendCustomStream,
} from "../../../tests/helpers/customApiDialect";
import type { SessionEvent } from "../session/session";
import { boundTool } from "../session/tools";
import { input, vault } from "./customApiAccountsFixture";
import type { CustomApiProtocol } from "./customApiProtocol";
import { createPiSessionFactory } from "./session";

/**
 * INF-19305, found reproducing outside issue #1350: a server that called
 * `Read` where the app offers `read` failed the whole turn, and the model was
 * never told its tool name was wrong.
 */

const MODEL = "operator-model";
const TOKEN = "FIRSTMATE_CUSTOM_API_OK";
const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

let calls = 0;
function sendCall(
  protocol: CustomApiProtocol,
  response: ServerResponse,
  name: unknown,
  text: string,
  id = `call_${++calls}`,
) {
  sendCustomStream(
    response,
    customCallsReply(protocol, [{ id, name, args: JSON.stringify({ text }) }]),
  );
}
function sendText(protocol: CustomApiProtocol, response: ServerResponse, text: string) {
  if (protocol === "anthropic-messages") {
    beginAnthropicStream(response, 9, ++calls);
    writeAnthropicText(response, 0, text);
    finishAnthropicStream(response, "end_turn", 9);
    return;
  }
  const words = protocol === "openai-completions" ? customChatText : customResponsesText;
  sendCustomStream(response, words(text));
}

/** What the model does next, from the whole request it was sent. */
type Turn = (request: string) => { call: unknown; id?: string } | { say: string };

/** A session with one tool, `read`, on a saved connection whose server takes its turns from `model`. */
async function openSession(protocol: CustomApiProtocol, model: { turn: Turn }) {
  const requests: string[] = [];
  const server = createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    if (request.method === "GET") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ data: [{ id: MODEL }] }));
      return;
    }
    if (raw.includes("synthetic API connection check")) {
      if (/"(?:tool_result|function_call_output)"|"role":"tool"/.test(raw))
        sendText(protocol, response, TOKEN);
      else sendCall(protocol, response, "firstmate_echo", TOKEN);
      return;
    }
    requests.push(raw);
    const next = model.turn(raw);
    if ("call" in next) sendCall(protocol, response, next.call, "lab.txt", next.id);
    else sendText(protocol, response, next.say);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const world = vault();
  const draft = world.vault.customPrepare({
    ...input(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, protocol),
    models: [{ id: MODEL, context: 131_072, output: 4_096 }],
  });
  await world.vault.customCheck(draft.draftId ?? "", MODEL);
  const account = await world.vault.customSave(draft.draftId ?? "", false);
  const read: string[] = [];
  const events: SessionEvent[] = [];
  const session = await createPiSessionFactory({
    agentDir: join(world.paths.userData, "agent"),
  }).open({
    machine: "local",
    owner: "synthetic-session",
    cwd: world.paths.userData,
    binding: {
      backend: "pi",
      accountId: account.id,
      runtime: await world.vault.runtimeFor(account.id),
    },
    model: { provider: account.providerId, id: MODEL },
    thinking: { level: "off" },
    instructions: { base: "Synthetic session instruction" },
    builtins: "none",
    tools: [
      boundTool({
        name: "read",
        label: "Read",
        description: "Read a synthetic file in memory",
        parameters: Type.Object({ text: Type.String() }),
        run: ({ text }) => {
          read.push(text);
          return { text: "the file's words" };
        },
      }),
    ],
    shape: { turns: "rolling", record: { dir: join(world.paths.userData, "sessions") } },
  });
  session.subscribe((event) => events.push(event));
  return {
    requests,
    read,
    refusals: () =>
      events.flatMap((event) => (event.type === "turn_failed" ? [event.replyRefused] : [])),
    failures: () => events.flatMap((event) => (event.type === "turn_failed" ? [event.error] : [])),
    prompt: (text: string) => session.prompt(text),
    close: async () => {
      session.dispose();
      await session.closed();
    },
  };
}

describe.each(["openai-completions", "openai-responses", "anthropic-messages"] as const)(
  "a call to a tool the app did not offer, on %s",
  (protocol) => {
    it("is answered to the model, which corrects itself and finishes the turn", async () => {
      const lab = await openSession(protocol, {
        turn: (request) => {
          if (request.includes("the file's words")) return { say: "Done." };
          return { call: request.includes("Tool Read not found") ? "read" : "Read" };
        },
      });
      try {
        await lab.prompt("Read lab.txt");
      } finally {
        await lab.close();
      }
      expect(lab.failures()).toEqual([]);
      expect(lab.read).toEqual(["lab.txt"]);
      // The wrong name, the right one after it was told, then the words.
      expect(lab.requests).toHaveLength(3);
    });

    it("fails the turn once three answers in a row changed nothing, and the conversation can go on", async () => {
      const model: { turn: Turn } = { turn: () => ({ call: "Read" }) };
      const lab = await openSession(protocol, model);
      const words =
        "The model kept calling tools it was not offered, after being told each time. Review the connection or choose another model.";
      try {
        await lab.prompt("Read lab.txt");
        expect(lab.failures()).toEqual([words]);
        expect(lab.requests).toHaveLength(4);
        // The next try is one request, never three more answers.
        await lab.prompt("Try again");
        expect(lab.failures()).toEqual([words, words]);
        expect(lab.requests).toHaveLength(5);
        model.turn = (request) =>
          request.includes("the file's words") ? { say: "Done." } : { call: "read" };
        await lab.prompt("Use read");
      } finally {
        await lab.close();
      }
      expect(lab.failures()).toEqual([words, words]);
      expect(lab.read).toEqual(["lab.txt"]);
    });
  },
);

/**
 * Outside issue #1350: the turn fails by the app's own rule, and the reply
 * never joins the conversation, so the next turn can be measured and sent. A
 * null name once closed the whole task: Pi counts the characters of every
 * name it kept.
 */
describe.each(["openai-completions", "openai-responses", "anthropic-messages"] as const)(
  "a call the app cannot send back, on %s",
  (protocol) => {
    it.each([
      ["a null name", null],
      ["no name", undefined],
      ["an empty name", ""],
    ])("fails the turn by its rule for %s, and the conversation goes on", async (_name, call) => {
      const model: { turn: Turn } = { turn: () => ({ call }) };
      const lab = await openSession(protocol, model);
      const words =
        "The model called a tool without naming it, which Infinitary does not accept. Review the connection or choose another model.";
      try {
        await lab.prompt("Read lab.txt");
        await lab.prompt("Try again");
        expect(lab.failures()).toEqual([words, words]);
        expect(lab.refusals()).toEqual([{ rule: "tool-name-empty" }, { rule: "tool-name-empty" }]);
        model.turn = (request) =>
          request.includes("the file's words") ? { say: "Done." } : { call: "read" };
        await lab.prompt("Use read");
      } finally {
        await lab.close();
      }
      expect(lab.failures()).toHaveLength(2);
      expect(lab.read).toEqual(["lab.txt"]);
      expect(lab.requests).toHaveLength(4);
    });

    // INF-19290's lab: the second use passed, ran its tool, and blocked every later request.
    it("refuses an id used before when it arrives, before its tool runs, and the conversation goes on", async () => {
      let asked = 0;
      const lab = await openSession(protocol, {
        turn: () => (asked++ < 2 ? { call: "read", id: "call_0" } : { say: "Done." }),
      });
      try {
        await lab.prompt("Read lab.txt");
        expect(lab.refusals()).toEqual([{ rule: "call-id-reused" }]);
        expect(lab.read).toEqual(["lab.txt"]);
        await lab.prompt("Go on");
      } finally {
        await lab.close();
      }
      expect(lab.refusals()).toHaveLength(1);
      expect(lab.requests).toHaveLength(3);
    });
  },
);
