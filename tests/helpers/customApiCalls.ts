import type { CustomApiProtocol } from "../../src/core/pi/customApiProtocol";
import { chatFrame, responseFrame } from "./customApiDialect";

/** A call as a server may send it: its id and name can be null, missing or no text at all. */
export type SentCall = {
  id: unknown;
  name: unknown;
  /** The arguments' own JSON text. */
  args: string;
  /** The Responses item's id, which Pi joins to the call's. */
  item?: string;
};

const messagesFrame = (event: { type: string; [key: string]: unknown }) =>
  `event: ${event.type}\n${responseFrame(event)}`;

/** One finished reply holding `calls`, or an empty finished reply for none, in the protocol's own events. */
export function customCallsReply(protocol: CustomApiProtocol, calls: readonly SentCall[]): string {
  if (protocol === "openai-completions")
    return (
      chatFrame({
        tool_calls: calls.map(({ id, name, args }, index) => ({
          index,
          id,
          type: "function",
          function: { name, arguments: args },
        })),
      }) +
      chatFrame({}, calls.length ? "tool_calls" : "stop") +
      "data: [DONE]\n\n"
    );
  if (protocol === "openai-responses") {
    const output = calls.map(({ id, name, args, item }, index) => ({
      type: "function_call",
      id: item ?? `fc_${index + 1}`,
      call_id: id,
      name,
      arguments: args,
      status: "completed",
    }));
    return [
      { type: "response.created", response: { id: "resp_1", status: "in_progress" } },
      ...output.flatMap((item, output_index) => [
        {
          type: "response.output_item.added",
          output_index,
          item: { ...item, status: "in_progress" },
        },
        {
          type: "response.function_call_arguments.delta",
          output_index,
          item_id: item.id,
          delta: item.arguments,
        },
        { type: "response.output_item.done", output_index, item },
      ]),
      { type: "response.completed", response: { id: "resp_1", status: "completed", output } },
    ]
      .map(responseFrame)
      .join("");
  }
  return [
    {
      type: "message_start",
      message: {
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "stand-in-model",
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 9, output_tokens: 1 },
      },
    },
    ...calls.flatMap(({ id, name, args }, index) => [
      {
        type: "content_block_start",
        index,
        content_block: { type: "tool_use", id, name, input: {} },
      },
      {
        type: "content_block_delta",
        index,
        delta: { type: "input_json_delta", partial_json: args },
      },
      { type: "content_block_stop", index },
    ]),
    {
      type: "message_delta",
      delta: { stop_reason: calls.length ? "tool_use" : "end_turn", stop_sequence: null },
      usage: { output_tokens: 9 },
    },
    { type: "message_stop" },
  ]
    .map(messagesFrame)
    .join("");
}
