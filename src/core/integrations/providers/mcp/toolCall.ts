import { AsyncLocalStorage } from "node:async_hooks";
import {
  type CallToolResult,
  Client,
  ProtocolError,
  type Tool,
} from "@modelcontextprotocol/client";
import { AjvJsonSchemaValidator } from "@modelcontextprotocol/client/validators/ajv";
import { actionSignature } from "../../../yeses/integrationYeses";
import type { McpFetch } from "./guardedFetch";
import { actionsOf, type listed, savedLists } from "./mcpActions";
import { serviceOf } from "./serviceEvents";
import type { McpSavedServer } from "./store";

/** The 2026 protocol's `HeaderMismatch`, which the library does not export. */
const HEADER_MISMATCH = -32020;
/**
 * The HTTP status of a 2026-protocol tool call's own request. The library
 * throws the same `ProtocolError` for a header refusal, which that protocol
 * sends as HTTP 400 before a tool runs, and for an error a tool that ran
 * answered with. It also answers a server's ping by a request of its own while
 * it reads the call's stream, so only the header it puts on a call tells them apart.
 */
const callStatus = new AsyncLocalStorage<{ http?: number }>();

/** The server refused the call's headers, so its tool never ran; `cause` is why it was not sent again. */
export class HeadersRefusedError extends Error {
  constructor(cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
  }
}

/** Notes each tool call's own HTTP status for `callListedTool`. */
export function notingCallStatus(reached: McpFetch): McpFetch {
  return async (url, init) => {
    const response = await reached(url, init);
    const status = callStatus.getStore();
    if (status && new Headers(init?.headers).get("mcp-method") === "tools/call")
      status.http = response.status;
    return response;
  };
}

export function newMcpClient(version: string): Client {
  return new Client(
    { name: "infinitary", version },
    {
      versionNegotiation: { mode: "auto" },
      // The library's own validator keeps the first schema it built for an
      // `$id`, so a tool that changed its output schema and kept the `$id`
      // would still be held to the old one.
      jsonSchemaValidator: {
        getValidator: (schema) => new AjvJsonSchemaValidator().getValidator(schema),
      },
    },
  );
}

/** Keeps a server's latest tools on its link for the next call, and gives its lists as the row saves them. */
export function takeLists(
  link: { tools: ReadonlyMap<string, Tool> },
  lists: Awaited<ReturnType<typeof listed>>,
  before?: McpSavedServer,
) {
  link.tools = new Map(lists.tools.map((tool) => [tool.name, tool]));
  return savedLists(lists, before);
}

/** Whether a tool's signature is the same in two readings of its server. */
export function declaresSame(before: McpSavedServer, now: McpSavedServer, tool: string): boolean {
  const signature = (server: McpSavedServer) => {
    const spec = actionsOf(server, serviceOf(server)).find((entry) => entry.mcpTool === tool);
    return spec && actionSignature(spec);
  };
  return signature(before) === signature(now);
}

/**
 * Calls a tool by its listed definition, and once more after a refusal of its
 * headers. The library reads the list again and resends only for a call made
 * without `toolDefinition`, and would resend whatever the list now says.
 * `ready` runs before each send and throws when the tool may not be sent.
 */
export async function callListedTool(
  input: Record<string, unknown>,
  ready: () => { client: Client; definition: Tool },
  relist: () => Promise<void>,
): Promise<CallToolResult> {
  const send = async () => {
    const { client, definition } = ready();
    const status: { http?: number } = {};
    try {
      return (await callStatus.run(status, () =>
        client.callTool(
          { name: definition.name, arguments: input },
          { toolDefinition: definition },
        ),
      )) as CallToolResult;
    } catch (error) {
      if (status.http === 400 && error instanceof ProtocolError && error.code === HEADER_MISMATCH)
        throw new HeadersRefusedError(error);
      throw error;
    }
  };
  try {
    return await send();
  } catch (error) {
    if (!(error instanceof HeadersRefusedError)) throw error;
    await relist().catch((failed) => {
      throw new HeadersRefusedError(failed);
    });
    return send();
  }
}
