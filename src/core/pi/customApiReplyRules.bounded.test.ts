import type { AssistantMessage, Context, Message, Tool } from "@earendil-works/pi-ai";
import type { CustomReplyRule } from "@shared/customReplyRules";
import { Type } from "typebox";
import { describe, expect, it } from "vitest";
import { customCallsReply, type SentCall } from "../../../tests/helpers/customApiCalls";
import { customChatText, customResponsesText } from "../../../tests/helpers/customApiDialect";
import type { CustomApiProtocol } from "./customApiProtocol";
import { customApiStream, customReplyRefusal } from "./customApiStream";
import type { CustomApiTransport } from "./customApiTransport";

/**
 * Outside issue #1350: a custom connection's reply the app cannot use failed
 * with words that blamed the server, and one it could not send back blocked
 * the conversation for good. Two rules, each over every case up to a bound:
 *
 * 1. A finished reply that breaks a text or tool rule is refused by the first
 *    rule it breaks, and nothing of the reply is in what the turn keeps.
 * 2. Whatever replies a server sends, the next request of the conversation is
 *    sent: a reply that would block it never joins it.
 */
const PROTOCOLS = ["openai-completions", "openai-responses", "anthropic-messages"] as const;
/** In every text the stand-in server writes, so any of it kept by a refusal shows. */
const MARK = "zqreply";
const read: Tool = { name: "read", description: "Read.", parameters: Type.Object({}) };
const user = (content: string): Message => ({ role: "user", content, timestamp: 0 });
const OPENING: Message[] = [
  { role: "system", content: "", toolsAdded: [read], timestamp: 0 },
  user("Read it."),
];

async function send(protocol: CustomApiProtocol, reply: string, messages: Message[]) {
  let sent = 0;
  const stream = customApiStream(async () => ({
    transport: {
      request: async () => {
        sent++;
        return new Response(reply, { headers: { "Content-Type": "text/event-stream" } });
      },
      assertSafeOutput() {},
      close() {},
    } satisfies CustomApiTransport,
    release() {},
    generation: {
      protocol,
      model: "stand-in-model",
      limits: { context: 131_072, output: 4_096 },
      storage: { kind: "no-store" },
    },
  }));
  const model = { api: "custom", provider: "custom", id: "stand-in-model", maxTokens: 4_096 };
  const message = await (
    await stream(model as unknown as Parameters<typeof stream>[0], { messages } as Context as never)
  ).result();
  return { message, sent };
}

const answered = (reply: AssistantMessage): Message[] =>
  reply.content.flatMap((block) =>
    block.type === "toolCall"
      ? [
          {
            role: "toolResult" as const,
            toolCallId: block.id,
            toolName: block.name,
            content: [{ type: "text" as const, text: "The file's words." }],
            isError: false,
            timestamp: 0,
          },
        ]
      : [],
  );

type Shape = readonly [value: unknown, breaks?: CustomReplyRule];
const filled = (length: number) => MARK.repeat(length / MARK.length + 1).slice(0, length);

/** Ids alone; one used before, with its item or a new one, and Pi's own `|`, are worked out in `cases`. */
const IDS: readonly Shape[] = [
  [`${MARK}_new`],
  [`${MARK}_used`],
  [`${MARK}|1`],
  ["", "call-id-empty"],
  [null, "call-id-empty"],
  [undefined, "call-id-empty"],
  [`${MARK}\n1`, "call-id-characters"],
  [`${MARK}é`, "call-id-characters"],
  [filled(524_289), "call-id-long"],
];
const NAMES: readonly Shape[] = [
  ["read"],
  [`${MARK}_not_offered`],
  [filled(64)],
  ["", "tool-name-empty"],
  [null, "tool-name-empty"],
  [undefined, "tool-name-empty"],
  [filled(65), "tool-name-long"],
  [`${MARK}.read`, "tool-name-characters"],
  [`1${MARK}`, "tool-name-characters"],
  [7, "tool-name-characters"],
];
/** Arguments that are no JSON object break no rule: Pi tells the model instead. */
const ARGS = [`{"text":"${MARK}"}`, `["${MARK}"]`];

type Case = { call: SentCall; breaks: CustomReplyRule | undefined };
function cases(protocol: CustomApiProtocol): Case[] {
  const responses = protocol === "openai-responses";
  const items = (id: unknown) => (id === `${MARK}_used` ? ["fc_1", "fc_2"] : ["fc_1"]);
  return IDS.flatMap(([id, idBreaks]) =>
    NAMES.flatMap(([name, nameBreaks]) =>
      ARGS.flatMap((args) =>
        items(id).map((item) => {
          // On Responses Pi writes a null or missing id as a word, which goes back as it came.
          const idRule = responses && (id === null || id === undefined) ? undefined : idBreaks;
          const cut = responses && id === `${MARK}|1` ? ("call-id-characters" as const) : undefined;
          // Responses joins a call's id to its item's, so a new item makes an earlier call id a new one.
          const same = !responses || item === "fc_1";
          const again = id === `${MARK}_used` && same ? ("call-id-reused" as const) : undefined;
          return {
            call: { id, name, args, item },
            breaks: idRule ?? nameBreaks ?? cut ?? again,
          };
        }),
      ),
    ),
  );
}

describe.each(PROTOCOLS)("a finished reply on %s", (protocol) => {
  it("is refused by the first rule it breaks, alone or after a good call, with nothing of it kept", async () => {
    const used = await send(
      protocol,
      customCallsReply(protocol, [{ id: `${MARK}_used`, name: "read", args: "{}", item: "fc_1" }]),
      OPENING,
    );
    const messages = [...OPENING, used.message, ...answered(used.message)];
    const good: SentCall = { id: `${MARK}_good`, name: "read", args: "{}", item: "fc_0" };
    const wrong: unknown[] = [];
    let checked = 0;
    for (const { call, breaks } of cases(protocol))
      for (const calls of [[call], [good, call]]) {
        const { message } = await send(protocol, customCallsReply(protocol, calls), messages);
        const refused = customReplyRefusal(message);
        const right = breaks
          ? message.stopReason === "error" &&
            refused?.rule === breaks &&
            refused.conversation === undefined &&
            !JSON.stringify(message).includes(MARK)
          : message.stopReason === "toolUse" && refused === undefined;
        if (!right)
          wrong.push([
            calls.length,
            String(call.id).slice(0, 20),
            call.name,
            call.args,
            breaks,
            refused,
          ]);
        checked++;
      }
    expect(wrong).toEqual([]);
    // The one id used before comes with its own item and with a new one.
    expect(checked).toBe((IDS.length + 1) * NAMES.length * ARGS.length * 2);
  });

  // Earlier versions let a second use of one id join the conversation, so saved ones hold it.
  it("refuses a saved conversation that holds one id twice before anything is sent, and says no later try can pass", async () => {
    const reply = customCallsReply(protocol, [
      { id: "call_0", name: "read", args: "{}", item: "fc_0" },
    ]);
    const { message } = await send(protocol, reply, OPENING);
    const turn = [message, ...answered(message)];
    const next = await send(protocol, reply, [...OPENING, ...turn, ...turn, user("Go on.")]);
    expect(next.sent).toBe(0);
    expect(customReplyRefusal(next.message)).toEqual({
      rule: "call-id-reused",
      conversation: true,
    });
  });

  it("never blocks the conversation's next request, in every order of four replies", async () => {
    const call = (id: string, name = "read"): SentCall => ({
      id,
      name,
      args: "{}",
      item: `fc_${id}`,
    });
    const words = {
      "openai-completions": customChatText("Done."),
      "openai-responses": customResponsesText("Done."),
      "anthropic-messages": undefined,
    }[protocol];
    /** The ids each reply calls by, and whether it breaks a rule whatever came before. */
    const replies = [
      { ids: ["a"], stream: customCallsReply(protocol, [call("a")]) },
      { ids: ["b"], stream: customCallsReply(protocol, [call("b")]) },
      // The first call's id with a new item: another id on Responses alone, where the item joins it.
      ...(protocol === "openai-responses"
        ? [
            {
              ids: ["a, new item"],
              stream: customCallsReply(protocol, [{ ...call("a"), item: "fc_a2" }]),
            },
          ]
        : []),
      { ids: ["a", "b"], stream: customCallsReply(protocol, [call("a"), call("b")]) },
      // Chat streams a call in pieces, so Pi reads two calls of one id there as one.
      {
        ids: protocol === "openai-completions" ? ["c"] : ["c", "c"],
        stream: customCallsReply(protocol, [call("c"), call("c")]),
      },
      { ids: ["d"], bad: true, stream: customCallsReply(protocol, [call("d", "read.file")]) },
      { ids: ["e"], bad: true, stream: customCallsReply(protocol, [call("e", null as never)]) },
      { ids: [], empty: true, stream: customCallsReply(protocol, []) },
      ...(words ? [{ ids: [], stream: words }] : []),
    ];
    const LENGTH = 4;
    const wrong: string[] = [];
    let asked = 0;
    const walk = async (path: string[], messages: Message[], used: readonly string[]) => {
      if (path.length === LENGTH) return;
      for (const reply of replies) {
        const { message, sent } = await send(protocol, reply.stream, messages);
        asked++;
        const name = reply.empty ? "nothing" : reply.ids.join("+") || "words";
        const next = [...path, reply.bad ? `${name} (bad name)` : name];
        const all = [...used, ...reply.ids];
        // A model may end its turn with nothing to add only once its tool results are answered.
        const refuses =
          reply.bad === true ||
          (reply.empty === true && messages.at(-1)?.role !== "toolResult") ||
          new Set(all).size !== all.length;
        if (sent !== 1 || (message.stopReason === "error") !== refuses)
          wrong.push(next.join(" > "));
        // The next prompt joins what a refused reply left untouched.
        if (refuses) await walk(next, [...messages, message, user("Go on.")], used);
        else
          await walk(
            next,
            [...messages, message, ...(reply.ids.length ? answered(message) : [user("Go on.")])],
            all,
          );
      }
    };
    await walk([], OPENING, []);
    expect(wrong).toEqual([]);
    const n = replies.length;
    expect(asked).toBe(n + n ** 2 + n ** 3 + n ** 4);
  });
});
