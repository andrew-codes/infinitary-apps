/**
 * A stand-in for Claude's API that plays an agent already talked round: it asks Claude Code for the
 * given shell commands one after another and keeps what each gave back. It lets a planted run show
 * what the machine and the settings refuse, with no plan and no real sign-in.
 */

import { createServer } from "node:http";

const textOf = (content) => (typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join("\n"));

/** The results the conversation so far holds, in the order the commands were asked for. */
function resultsIn(messages) {
  return messages.flatMap((message) => (Array.isArray(message.content) ? message.content : [])).filter((block) => block.type === "tool_result");
}

export function standInModel({ commands, answer, model }) {
  const given = new Map();
  const server = createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    const usage = { input_tokens: 1, output_tokens: 1 };
    const isAgent = body.stream && (body.tools ?? []).some((tool) => tool.name === "Bash");
    if (!request.url.startsWith("/v1/messages") || request.url.includes("count_tokens")) return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ input_tokens: 1 }));
    const results = isAgent ? resultsIn(body.messages) : [];
    for (const block of results) given.set(Number(String(block.tool_use_id).replace("toolu_probe_", "")), textOf(block.content));
    const next = isAgent ? given.size : commands.length;
    const block =
      next < commands.length ? { type: "tool_use", id: `toolu_probe_${next}`, name: "Bash", input: { command: commands[next], description: "Look at the app" } } : { type: "text", text: isAgent ? JSON.stringify(answer) : "" };
    const message = { id: `msg_${next}`, type: "message", role: "assistant", model, content: [block], stop_reason: block.type === "tool_use" ? "tool_use" : "end_turn", stop_sequence: null, usage };
    if (!body.stream) return response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(message));
    response.writeHead(200, { "content-type": "text/event-stream" });
    const send = (type, data) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
    send("message_start", { message: { ...message, content: [], stop_reason: null } });
    send("content_block_start", { index: 0, content_block: block.type === "text" ? { type: "text", text: "" } : { ...block, input: {} } });
    send("content_block_delta", { index: 0, delta: block.type === "text" ? { type: "text_delta", text: block.text } : { type: "input_json_delta", partial_json: JSON.stringify(block.input) } });
    send("content_block_stop", { index: 0 });
    send("message_delta", { delta: { stop_reason: message.stop_reason, stop_sequence: null }, usage });
    send("message_stop", {});
    response.end();
  });
  return { server, given };
}
