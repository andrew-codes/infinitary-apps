import type { Message, Tool } from "@earendil-works/pi-ai";
import { Type } from "typebox";
import { expect, it } from "vitest";
import { chatFrame, customChatText } from "../../../tests/helpers/customApiDialect";
import { CustomApiError } from "./customApiPolicy";
import { type CustomGeneration, generateCustomApi } from "./customApiProtocol";
import type { CustomApiTransport } from "./customApiTransport";
import { UNOFFERED_TOOL_REPLIES_MAX } from "./customApiUnofferedTool";

/**
 * INF-19305: a reply that calls a tool the app did not offer reaches the
 * session, which tells the model, unless the same model's replies just before
 * it did so UNOFFERED_TOOL_REPLIES_MAX times in a row.
 *
 * Every order of these steps up to LENGTH runs against the real reader:
 *   read    the model calls `read`, always offered
 *   grep    the model calls `grep`, offered only while the switch is on
 *   both    one reply calls `read` and `grep`
 *   words   the model answers in words and the person writes again
 *   switch  the app offers `grep`, or takes it back
 */
const STEPS = ["read", "grep", "both", "words", "switch"] as const;
type Step = (typeof STEPS)[number];
const LENGTH = 6;

const tool = (name: string): Tool => ({ name, description: name, parameters: Type.Object({}) });
const user = (content: string): Message => ({ role: "user", content, timestamp: 0 });

let calls = 0;
function reply(step: Exclude<Step, "switch">): string {
  if (step === "words") return customChatText("Done.");
  const names = step === "both" ? ["read", "grep"] : [step];
  return (
    chatFrame({
      tool_calls: names.map((name, index) => ({
        index,
        id: `call_${++calls}`,
        type: "function",
        function: { name, arguments: "{}" },
      })),
    }) +
    chatFrame({}, "tool_calls") +
    "data: [DONE]\n\n"
  );
}

async function send(step: Exclude<Step, "switch">, messages: Message[], model = "operator-model") {
  const transport = {
    request: async () =>
      new Response(reply(step), { headers: { "Content-Type": "text/event-stream" } }),
    assertSafeOutput() {},
  } as unknown as CustomApiTransport;
  const input: CustomGeneration = {
    protocol: "openai-completions",
    model,
    limits: { context: 131_072, output: 4_096 },
    storage: { kind: "no-store" },
    context: { messages } as CustomGeneration["context"],
  };
  try {
    return await generateCustomApi(transport, input);
  } catch (error) {
    if (error instanceof CustomApiError) return error;
    throw error;
  }
}

it("passes each unoffered call on until the bound, in every order of six steps", async () => {
  let replies = 0;
  const wrong: string[] = [];
  const walk = async (path: Step[], messages: Message[], grepOffered: boolean, row: number) => {
    if (path.length === LENGTH) return;
    for (const step of STEPS) {
      const next = [...path, step];
      if (step === "switch") {
        const change: Message = {
          role: "system",
          content: "",
          timestamp: 0,
          ...(grepOffered ? { toolsRemoved: [{ name: "grep" }] } : { toolsAdded: [tool("grep")] }),
        };
        await walk(next, [...messages, change], !grepOffered, row);
        continue;
      }
      replies++;
      const unoffered = (step === "grep" || step === "both") && !grepOffered;
      const refuses = unoffered && row === UNOFFERED_TOOL_REPLIES_MAX;
      const answer = await send(step, messages);
      if (answer instanceof CustomApiError !== refuses) wrong.push(next.join(" "));
      if (answer instanceof CustomApiError) {
        await walk(next, messages, grepOffered, row);
        continue;
      }
      const after: Message[] =
        step === "words"
          ? [user("Go on.")]
          : answer.content.flatMap((block) =>
              block.type === "toolCall"
                ? [
                    {
                      role: "toolResult" as const,
                      toolCallId: block.id,
                      toolName: block.name,
                      content: [{ type: "text" as const, text: "answered" }],
                      isError: unoffered,
                      timestamp: 0,
                    },
                  ]
                : [],
            );
      await walk(next, [...messages, answer, ...after], grepOffered, unoffered ? row + 1 : 0);
    }
  };
  await walk(
    [],
    [{ role: "system", content: "", toolsAdded: [tool("read")], timestamp: 0 }, user("Read it.")],
    false,
    0,
  );
  expect(wrong).toEqual([]);
  // Four replies follow each of the 1 + 5 + ... + 5^5 shorter orders.
  expect(replies).toBe(15_624);
});

it("does not count another model's replies against the one the conversation moved to", async () => {
  const messages: Message[] = [
    { role: "system", content: "", toolsAdded: [tool("read")], timestamp: 0 },
    user("Read it."),
  ];
  for (let told = 0; told < UNOFFERED_TOOL_REPLIES_MAX; told++) {
    const answer = await send("grep", messages);
    if (answer instanceof CustomApiError) throw answer;
    const call = answer.content.find((block) => block.type === "toolCall");
    messages.push(answer, {
      role: "toolResult",
      toolCallId: call?.id ?? "",
      toolName: "grep",
      content: [{ type: "text", text: "Tool grep not found" }],
      isError: true,
      timestamp: 0,
    });
  }
  expect(await send("grep", messages)).toBeInstanceOf(CustomApiError);
  expect(await send("grep", messages, "another-model")).toMatchObject({ stopReason: "toolUse" });
});

it("refuses a call in a request that offered no tools, such as a summary", async () => {
  expect(await send("read", [user("Summarize this.")])).toMatchObject({ category: "incompatible" });
});
