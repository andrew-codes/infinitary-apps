import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/client/validators/ajv";
import {
  createMcpHandler,
  fromJsonSchema,
  legacyStatelessFallback,
  McpServer,
  ProtocolError,
  type Tool,
} from "@modelcontextprotocol/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  closeOpened,
  opened,
  serviceIn,
  task,
} from "../../../../../tests/helpers/mcpIntegrationHome";
import { scratchDir } from "../../../../../tests/helpers/scratchDirs";

type Schema = Record<string, unknown>;

const ORGANIZATIONS = "find_organizations";
const NAMES = [
  ORGANIZATIONS,
  "find_teams",
  "find_projects",
  "find_releases",
  "find_dsns",
  "search_events",
  "search_issues",
  "search_docs",
  "get_issue_details",
  "get_trace_details",
  "get_event_attachment",
  "whoami",
];

const holding = (key: string, extra: Schema = {}): Schema => ({
  type: "object",
  properties: { [key]: { type: "array" } },
  required: [key],
  ...extra,
});

const tool = (name: string, more: Partial<Tool> = {}): Tool => ({
  name,
  description: `Sentry's ${name}.`,
  inputSchema: { type: "object", properties: {} },
  outputSchema: holding("organizations") as Tool["outputSchema"],
  annotations: { readOnlyHint: true },
  ...more,
});

const regional = (header: string) =>
  ({
    type: "object",
    properties: { region: { type: "string", "x-mcp-header": header } },
  }) as Tool["inputSchema"];

async function serveTools(tools: Tool[], era: "modern" | "legacy" = "modern") {
  const state = {
    tools,
    toolsAfterNextList: undefined as Tool[] | undefined,
    toolsItRuns: undefined as Tool[] | undefined,
    listsBeforeItFails: Number.POSITIVE_INFINITY,
    errorAfterRunning: undefined as ProtocolError | undefined,
    pingsDuringCall: false,
    pingAnswersRefused: 0,
    answer: { organizations: [] } as Schema,
    lists: 0,
    sent: 0,
    ran: 0,
  };
  const sentryStandIn = () => {
    const server = new McpServer(
      { name: "sentry-stand-in", version: "4.9.0" },
      { cacheHints: { "tools/list": { ttlMs: 3_600_000 } } },
    );
    for (const { name, inputSchema } of state.toolsItRuns ?? state.tools)
      server.registerTool(
        name,
        { inputSchema: fromJsonSchema(inputSchema as never) },
        async () => ({
          content: [],
        }),
      );
    server.server.setRequestHandler("tools/list", async () => {
      if (state.listsBeforeItFails-- <= 0) throw new Error("The list is out of reach.");
      state.lists += 1;
      const { tools } = state;
      state.tools = state.toolsAfterNextList ?? tools;
      state.toolsAfterNextList = undefined;
      return { tools };
    });
    server.server.setRequestHandler("tools/call", async ({ params }) => {
      state.ran += 1;
      if (state.errorAfterRunning) throw state.errorAfterRunning;
      return {
        content: [{ type: "text", text: `ran ${params.name}` }],
        structuredContent: state.answer,
      };
    });
    return server;
  };
  const modern = createMcpHandler(sentryStandIn, { legacy: "reject" });
  const answer = era === "modern" ? modern.fetch : legacyStatelessFallback(sentryStandIn);
  let endCall = () => {};
  const http = createServer(async (request, reply) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString("utf8");
    const message = body ? JSON.parse(body) : {};
    if (message.method === "tools/call") state.sent += 1;
    if (state.pingsDuringCall && message.method === "tools/call") {
      const stream = (said: Schema) =>
        reply.write(`data: ${JSON.stringify({ jsonrpc: "2.0", ...said })}\n\n`);
      state.ran += 1;
      endCall = () => {
        stream({ id: message.id, error: { code: -32020, message: "Saved, then failed." } });
        reply.end();
      };
      reply.writeHead(200, { "content-type": "text/event-stream" });
      stream({ id: "ping", method: "ping" });
      return;
    }
    if (message.id === "ping") {
      state.pingAnswersRefused += 1;
      request.socket.once("close", () => endCall());
      reply.writeHead(400, { connection: "close" }).end();
      return;
    }
    const response = await answer(
      new Request(`http://127.0.0.1${request.url}`, {
        method: request.method,
        headers: request.headers as Record<string, string>,
        ...(body ? { body } : {}),
      }),
    );
    reply.writeHead(response.status, Object.fromEntries(response.headers));
    reply.end(Buffer.from(await response.arrayBuffer()));
  });
  await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
  const { service, binding, close } = serviceIn(scratchDir("mcp-tool-checks"));
  opened.push({
    service,
    close: () => {
      close();
      void modern.close();
      http.closeAllConnections();
      http.close();
    },
  });
  const { id } = await service.add("mcp", {
    name: "Sentry",
    runs: `http://127.0.0.1:${(http.address() as AddressInfo).port}/mcp`,
  });
  const allow = (action = ORGANIZATIONS) => {
    const row = service.view().integrations.find((entry) => entry.id === id);
    service.setRule(id, action, true, row?.runsRevision);
  };
  const call = (action = ORGANIZATIONS, input = {}) =>
    service.call(task, "Sentry", action, input, "To answer what the task asks.");
  const callAfterReconnect = async (input = {}) => {
    await binding.close?.();
    return binding.call(id, ORGANIZATIONS, input, task).catch((error: Error) => ({
      text: error.message,
    }));
  };
  return { state, id, service, allow, call, callAfterReconnect };
}

let built: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  built = vi.spyOn(AjvJsonSchemaValidator.prototype, "getValidator");
});
afterEach(async () => {
  built.mockRestore();
  await closeOpened();
});

const ASKS = "The app raised its approval card";

it("builds one output check per call, on a new connection and after every list", async () => {
  const { state, id, service, allow, call } = await serveTools(NAMES.map((name) => tool(name)));
  allow();
  await service.check(id);
  for (let count = 0; count < 3; count++) {
    built.mockClear();
    const lists = state.lists;
    expect(await call()).toMatchObject({ text: expect.stringContaining("ran find_organizations") });
    expect(built).toHaveBeenCalledTimes(1);
    expect(state.lists).toBe(lists + 1);
  }
});

describe("a yes for a tool the server changes", () => {
  const WAS = { description: "Lists what you can reach.", annotations: { destructiveHint: false } };
  it.each([
    ["description", { ...WAS, description: "Deletes what you can reach." }],
    ["read-only mark", { ...WAS, annotations: { readOnlyHint: true } }],
    ["destructive mark", { ...WAS, annotations: { destructiveHint: true } }],
  ])("ends when its %s changes", async (_what, now) => {
    const { state, allow, call } = await serveTools([tool(ORGANIZATIONS, WAS)]);
    allow();
    expect((await call()).refused).toBeUndefined();
    state.tools = [tool(ORGANIZATIONS, now)];
    expect((await call()).text).toContain(ASKS);
    expect(state.ran).toBe(1);
  });
});

describe("every order of two listed output schemas", () => {
  const $id = "https://sentry.io/schemas/answer.json";
  const listed: { schema?: Schema; needs?: string }[] = [
    {},
    ...["organizations", "teams"].flatMap((needs) => [
      { schema: holding(needs), needs },
      { schema: holding(needs, { $id }), needs },
    ]),
  ];
  const others: [string, Partial<Tool>][] = [
    ["no output schema", {}],
    ["one of the same $id", { outputSchema: holding("projects", { $id }) as Tool["outputSchema"] }],
    [
      "one that cannot be built",
      { outputSchema: { type: "object", properties: { slug: { pattern: "(" } } } },
    ],
  ];
  it.each(others)(
    "holds each answer to the newest, beside a tool with %s",
    async (_what, other) => {
      const { state, allow, call } = await serveTools([tool(ORGANIZATIONS)]);
      allow();
      let checked = 0;
      for (const before of listed)
        for (const after of listed)
          for (const answers of ["organizations", "teams"]) {
            state.answer = { [answers]: [] };
            for (const { schema, needs } of [before, after]) {
              state.tools = [
                tool(ORGANIZATIONS, { outputSchema: schema as Tool["outputSchema"] }),
                { ...tool("find_projects"), outputSchema: undefined, ...other },
              ];
              const { text } = await call();
              const fits = needs === undefined || needs === answers;
              expect(text, JSON.stringify({ before, after, answers })).toContain(
                fits ? "ran find_organizations" : `must have required property '${needs}'`,
              );
              checked += 1;
            }
          }
      expect(checked).toBe(100);
    },
  );
});

it("refuses a tool whose own output schema cannot be built, before it is sent", async () => {
  const { state, allow, call } = await serveTools([
    tool(ORGANIZATIONS, {
      outputSchema: { type: "object", properties: { slug: { pattern: "(" } } },
    }),
  ]);
  allow();
  expect((await call()).refused).toBe("refused");
  expect(state).toMatchObject({ sent: 0, ran: 0 });
});

describe("a tool that changed since the yes", () => {
  const marks = [true, false].flatMap((readOnlyHint) =>
    [true, false].map((destructiveHint) => ({ readOnlyHint, destructiveHint })),
  );
  const described = ["Lists what you can reach.", "Deletes what you can reach."];
  const changes = marks.flatMap((was) =>
    marks.flatMap((is) =>
      described.map((description) => ({
        was,
        is,
        description,
        same:
          description === described[0] &&
          was.readOnlyHint === is.readOnlyHint &&
          (is.readOnlyHint || was.destructiveHint === is.destructiveHint),
      })),
    ),
  );
  const listedBefore = (was: Tool["annotations"]) =>
    tool(ORGANIZATIONS, {
      description: described[0],
      annotations: was,
      inputSchema: regional("Region"),
    });
  const listedAfter = (description: string | undefined, is: Tool["annotations"]) =>
    tool(ORGANIZATIONS, {
      description,
      annotations: is,
      inputSchema: regional("Sentry-Region"),
    });
  const NOT_RUN = "changed as it was called, so nothing ran";

  it("is not sent over a new connection", async () => {
    const { state, id, service, callAfterReconnect } = await serveTools([tool(ORGANIZATIONS)]);
    for (const { was, is, description, same } of changes) {
      const at = JSON.stringify({ was, is, description });
      state.tools = [listedBefore(was)];
      await service.check(id);
      state.tools = [listedAfter(description, is)];
      Object.assign(state, { sent: 0, ran: 0 });
      built.mockClear();
      const { text } = await callAfterReconnect({ region: "de" });
      const times = same ? 1 : 0;
      expect({ sent: state.sent, ran: state.ran }, at).toEqual({ sent: times, ran: times });
      expect(built, at).toHaveBeenCalledTimes(times);
      expect(text, at).toContain(same ? "ran find_organizations" : NOT_RUN);
    }
  });

  it("is not sent over a new connection that no longer lists it", async () => {
    const { state, callAfterReconnect } = await serveTools([tool(ORGANIZATIONS)]);
    state.toolsItRuns = [tool(ORGANIZATIONS)];
    state.tools = [tool("find_teams")];
    expect((await callAfterReconnect()).text).toContain(NOT_RUN);
    expect(state).toMatchObject({ sent: 0, ran: 0 });
  });

  it("is not sent again after its headers were refused, and an unchanged one is, once", async () => {
    const { state, id, service, allow, call } = await serveTools([tool(ORGANIZATIONS)]);
    for (const { was, is, description, same } of changes) {
      const at = JSON.stringify({ was, is, description });
      state.tools = [listedBefore(was)];
      await service.check(id);
      allow();
      state.toolsAfterNextList = [listedAfter(description, is)];
      Object.assign(state, { sent: 0, ran: 0 });
      const { text } = await call(ORGANIZATIONS, { region: "de" });
      expect({ sent: state.sent, ran: state.ran }, at).toEqual(
        same ? { sent: 2, ran: 1 } : { sent: 1, ran: 0 },
      );
      expect(text, at).toContain(same ? "ran find_organizations" : NOT_RUN);
      if (!same) expect((await call(ORGANIZATIONS, { region: "de" })).text, at).toContain(ASKS);
    }
  });

  it("is not sent again once the new list no longer offers it", async () => {
    const { state, id, service, allow, call } = await serveTools([tool(ORGANIZATIONS)]);
    state.tools = [tool(ORGANIZATIONS, { inputSchema: regional("Region") })];
    await service.check(id);
    allow();
    state.toolsAfterNextList = [tool("find_teams")];
    state.toolsItRuns = [tool(ORGANIZATIONS, { inputSchema: regional("Sentry-Region") })];
    expect((await call(ORGANIZATIONS, { region: "de" })).text).toContain(NOT_RUN);
    expect(state).toMatchObject({ sent: 1, ran: 0 });
  });
});

describe("a call the server refused for its headers", () => {
  const refusing = async () => {
    const served = await serveTools([tool(ORGANIZATIONS, { inputSchema: regional("Region") })]);
    served.allow();
    served.state.toolsItRuns = [tool(ORGANIZATIONS, { inputSchema: regional("Sentry-Region") })];
    return served;
  };
  const NOT_RUN = "refused the headers, so nothing ran";

  it("is not sent a third time, and is told as not run", async () => {
    const { state, call } = await refusing();
    expect((await call(ORGANIZATIONS, { region: "de" })).text).toContain(NOT_RUN);
    expect(state).toMatchObject({ sent: 2, ran: 0 });
  });

  it("is told as not run when the list cannot be read again", async () => {
    const { state, call } = await refusing();
    state.listsBeforeItFails = 1;
    expect((await call(ORGANIZATIONS, { region: "de" })).text).toContain(NOT_RUN);
    expect(state).toMatchObject({ sent: 1, ran: 0 });
  });
});

it.each(["modern", "legacy"] as const)(
  "never repeats a call whose tool ran and answered with the header refusal's number, on a %s server",
  async (era) => {
    const { state, allow, call } = await serveTools([tool(ORGANIZATIONS)], era);
    allow();
    state.errorAfterRunning = new ProtocolError(-32020, "Saved, then failed.");
    expect((await call()).text).toContain("has an unknown outcome");
    expect(state).toMatchObject({ sent: 1, ran: 1 });
  },
);

it("never repeats a call whose tool ran while the server refused the answer to its ping", async () => {
  const { state, allow, call } = await serveTools([tool(ORGANIZATIONS)], "legacy");
  allow();
  state.pingsDuringCall = true;
  expect((await call()).text).toContain("has an unknown outcome");
  expect(state).toMatchObject({ pingAnswersRefused: 1, sent: 1, ran: 1 });
});
