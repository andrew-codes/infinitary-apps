import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { Type } from "typebox";
import { afterEach, expect, it } from "vitest";
import {
  customChatCall,
  customChatText,
  sendCustomStream,
} from "../../../tests/helpers/customApiDialect";
import type { SessionEvent } from "../session/session";
import { boundTool } from "../session/tools";
import { input, vault } from "./customApiAccountsFixture";
import { createPiSessionFactory } from "./session";

/**
 * Outside issue #665: a crewmate's turn on a custom connection ended without
 * running its tool when the server's call id was long, and a saved
 * conversation holding such an id could not go on.
 */

const MODEL = "operator-model";
const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

it.each([
  ["256 characters", "abcdefghijklmnop".repeat(16)],
  ["a dot and a colon", "functions.read:0"],
  ["a thought signature past 65,536 characters", `call_1__thought__${"AY89a1/C".repeat(9_000)}A=`],
])("runs the tool and goes on after reopening when the call id has %s", async (_name, id) => {
  const resultIds: unknown[][] = [];
  const server = createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    if (request.method === "GET") {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ data: [{ id: MODEL }] }));
      return;
    }
    const checking = raw.includes("synthetic API connection check");
    const results = (JSON.parse(raw).messages as Record<string, unknown>[]).filter(
      (message) => message.role === "tool",
    );
    if (!checking) resultIds.push(results.map((message) => message.tool_call_id));
    if (results.length)
      sendCustomStream(response, customChatText(checking ? "FIRSTMATE_CUSTOM_API_OK" : "Done."));
    else if (checking)
      sendCustomStream(
        response,
        customChatCall("firstmate_echo", JSON.stringify({ text: "FIRSTMATE_CUSTOM_API_OK" })),
      );
    else sendCustomStream(response, customChatCall("session_echo", '{"text":"value"}', id));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const world = vault();
  const draft = world.vault.customPrepare({
    ...input(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, "openai-completions"),
    models: [{ id: MODEL, context: 131_072, output: 4_096 }],
  });
  await world.vault.customCheck(draft.draftId ?? "", MODEL);
  const account = await world.vault.customSave(draft.draftId ?? "", false);
  const runtime = await world.vault.runtimeFor(account.id);
  const factory = createPiSessionFactory({ agentDir: join(world.paths.userData, "agent") });
  const echoed: string[] = [];
  const events: SessionEvent[] = [];
  const open = async (resume?: ReturnType<Awaited<ReturnType<typeof factory.open>>["resume"]>) => {
    const session = await factory.open({
      machine: "local",
      owner: "synthetic-session",
      cwd: world.paths.userData,
      binding: { backend: "pi", accountId: account.id, runtime },
      model: { provider: account.providerId, id: MODEL },
      thinking: { level: "off" },
      instructions: { base: "Synthetic session instruction" },
      builtins: "none",
      tools: [
        boundTool({
          name: "session_echo",
          label: "Synthetic echo",
          description: "Echo a synthetic value in memory",
          parameters: Type.Object({ text: Type.String() }),
          run: ({ text }) => {
            echoed.push(text);
            return { text };
          },
        }),
      ],
      shape: {
        turns: "rolling",
        record: { dir: join(world.paths.userData, "sessions"), ...(resume ? { resume } : {}) },
      },
    });
    session.subscribe((event) => events.push(event));
    return session;
  };
  const session = await open();
  await session.prompt("Synthetic tool work");
  const resume = session.resume();
  session.dispose();
  await session.closed();
  const reopened = await open(resume);
  try {
    await reopened.prompt("Synthetic words after reopening");
  } finally {
    reopened.dispose();
    await reopened.closed();
  }
  expect(events.filter((event) => event.type === "turn_failed")).toEqual([]);
  expect(echoed).toEqual(["value"]);
  // The call, the answer after its tool, then the reopened conversation.
  expect(resultIds).toEqual([[], [id], [id]]);
});
