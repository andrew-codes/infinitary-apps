import {
  type CallToolResult,
  Client,
  isInputRequiredResult,
  ProtocolError,
  type ResponseCacheStore,
  SdkHttpError,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";
import { IntegrationOutcomeUnknown, PlaceError } from "../../binding";
import type { GoogleKeptCalls, KeptCall } from "./keptCalls";

/**
 * Google's Gmail, Calendar, Drive, Docs and Sheets MCP servers (docs/integrations.md, "Google"):
 * one MCP client per service, reached over the SDK's streamable HTTP
 * transport with the Google sign-in's access key on every request. Google
 * speaks the 2026-07-28 protocol, so a confirmation it asks for arrives as
 * an `input_required` answer the client retries with the answer, never as a
 * request held open on a connection.
 *
 * The client declares that it can carry a form to a person
 * (`elicitation.form`) and registers no handler for one: the host never
 * answers Google's question itself. A tool call that comes back asking is a
 * `GoogleAsksToConfirm`, whose words and choices go to the captain on a card,
 * and whose `state` the same call takes back with the captain's pick.
 */

export type GoogleService = "gmail" | "calendar" | "drive" | "docs" | "sheets";

/**
 * A response cache that keeps nothing. Once the SDK's client holds a tool
 * list it checks each answer against the tool's output schema, and every
 * Google tool lists one, so Google's question, an `input_required` answer
 * with no structured content, would come back as a broken answer instead
 * of reaching the captain. Holding no list keeps that check off.
 */
const KEEPS_NOTHING: ResponseCacheStore = {
  get: () => undefined,
  set: () => 0,
  delete: () => undefined,
  evict: () => undefined,
  clear: () => undefined,
};

/** What Google said of one request, beyond its answer: the row's facts follow it. */
export type GoogleHeard =
  | { kind: "answered" }
  /** Google refused a key just renewed: the client is not marked for an AI-powered agent. */
  | { kind: "agent" }
  /** The service's MCP server is off in the person's Google project; `link` turns it on. */
  | { kind: "service"; link: string }
  /** Google could not be reached, or failed. */
  | { kind: "unavailable" };

export type GoogleMcpOptions = {
  service: GoogleService;
  /** The service's MCP address. */
  url: string;
  /** The service's name in words served to the crew: Gmail, Google Calendar, Google Drive, Google Docs, Google Sheets. */
  label: string;
  /** The app's version, named to Google as the client's. */
  version: string;
  fetch: typeof fetch;
  timeoutMs: number;
  /**
   * The access key for the next request: renewed first when it is about to
   * end. It throws words when there is no sign-in, or Google asked the app to
   * wait.
   */
  key: () => Promise<string>;
  /**
   * Google refused `refused`: a fresh key, renewed unless `refused` is a key
   * renewed so recently that renewing again cannot help, then undefined.
   */
  renewed: (refused: string) => Promise<string | undefined>;
  /**
   * Google answered 429, with its Retry-After and its body: the words the
   * refusal carries to the crew, once the service's wait is kept.
   */
  slowed: (retryAfter: string | null, body: unknown) => string;
  heard: (service: GoogleService, heard: GoogleHeard) => void;
};

/** Google's tool answered that it did not do it (`isError`), with Google's own words. */
export class GoogleToolRefused extends PlaceError {}

/** One of the choices Google's question offers, as Google names and words it. */
export type GoogleChoice = { value: string; label: string };

/**
 * Google's question about one tool call, for the captain: its words, its
 * question line, its choices, and the call to retry. `asker` is the service
 * the call went to, in the words its card names it by (Gmail, Google
 * Calendar, Google Drive, Google Docs, Google Sheets), never read from
 * Google's words.
 */
export type GoogleConfirm = {
  message: string;
  question?: string;
  options: GoogleChoice[];
  state: string;
  asker: string;
  /** The call Google stopped, by its tool's name, and whether it changes or sends something. */
  call: { tool: string; change: boolean };
  /**
   * Words for the crew naming the action's calls that changed or sent
   * something before Google asked, which no answer undoes; absent when none
   * did. The crew hears them with every outcome of the question, so a
   * question that never runs still says what already happened.
   */
  ran?: string;
};

/** The tool call stopped to ask the captain (`GoogleConfirm`). */
export class GoogleAsksToConfirm extends PlaceError {
  constructor(readonly confirm: GoogleConfirm) {
    // i18n-exempt: an error's words, which no person reads
    super(`Google asks to confirm: ${confirm.message}`, confirm.message);
  }
}

/** The captain's pick for a question Google asked, with the state the question came with. */
export type GoogleAnswer = { state: string; choice: string };

/**
 * What a confirmation's state keeps: the call it answers and where its
 * answer goes. `kept` names the action's calls that finished before Google
 * asked (`GoogleKeptCalls`), and `changed` says one of them changed or sent
 * something; a state from before either has neither, and one from before
 * `service` matches its call by tool and arguments alone.
 */
type ConfirmState = {
  service?: GoogleService;
  tool: string;
  args: string;
  key: string;
  property: string;
  requestState?: string;
  kept?: string;
  changed?: true;
};

/**
 * One run of one action, across every service it calls: the captain's
 * answer, given to the first call that matches its question; the calls an
 * earlier run finished before Google asked, whose answers this run takes in
 * place of sending them again; and the calls this run finished, kept for a
 * later question. Without `kept` nothing is kept, as for a look or a probe,
 * which put no question to the captain.
 */
export type GoogleRun = {
  answer?: { answer: GoogleAnswer; state: ConfirmState };
  reused: KeptCall[];
  finished: KeptCall[];
  kept?: GoogleKeptCalls;
};

/**
 * A run for one action. An answer whose earlier calls are no longer held,
 * after a restart, runs them again, unless one of them changed or sent
 * something: then nothing runs, since running it again would do it twice.
 */
export function googleRun(kept?: GoogleKeptCalls, answer?: GoogleAnswer): GoogleRun {
  if (!answer) return { reused: [], finished: [], ...(kept ? { kept } : {}) };
  const state = stateOf(answer);
  const reused = state.kept !== undefined ? kept?.take(state.kept) : [];
  if (!reused && state.changed)
    // i18n-exempt: words served to the crew, which stay English
    throw new Error(
      "A step of this action changed or sent something before Google asked, and the app no longer holds that step's answer, so nothing ran again. Check in Google what that step did before calling again.",
    );
  return {
    answer: { answer, state },
    reused: reused ?? [],
    finished: [],
    ...(kept ? { kept } : {}),
  };
}

/**
 * One request to a service's tool. `change` names a tool that changes
 * something or sends it: a failure after its request left is an unknown
 * outcome, never retried.
 */
export type GoogleTool = ((
  tool: string,
  args: Record<string, unknown>,
  change?: boolean,
) => Promise<Record<string, unknown>>) & {
  /** Whether the service's tool list names this tool, read once a connection. */
  lists: (tool: string) => Promise<boolean>;
};

/** A failure the transport's fetch raised; `left` when it was a tool call that may have reached Google. */
class GoogleStopped extends Error {
  constructor(
    message: string,
    readonly left: boolean,
  ) {
    super(message);
  }
}

const TOOL_CALL = /"method"\s*:\s*"tools\/call"/;

/** The console page that turns one of Google's MCP services on in a project. */
const ACTIVATION_PAGE =
  /https:\/\/console\.(?:developers|cloud)\.google\.com\/apis\/api\/[a-z0-9-]+mcp\.googleapis\.com\/overview\?project=[a-z0-9-]+/;

/**
 * The page a refusal names to turn an MCP service on, wherever in the answer
 * its words stand. Google's servers refuse a call to a service that is off
 * with a finished tool result whose only words name that page, and no
 * reason field to read instead.
 */
function disabledServiceLink(body: unknown): string | undefined {
  const seen = new Set<unknown>();
  const walk = (value: unknown): string | undefined => {
    if (typeof value === "string") return ACTIVATION_PAGE.exec(value)?.[0];
    if (!value || typeof value !== "object" || seen.has(value)) return undefined;
    seen.add(value);
    for (const inner of Object.values(value)) {
      const found = walk(inner);
      if (found) return found;
    }
    return undefined;
  };
  return walk(body);
}

function jsonOf(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Keys in a fixed order, so the same call compares equal however its object was built. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object")
    return `{${Object.keys(value)
      .sort()
      .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`)
      .join(",")}}`;
  return JSON.stringify(value);
}

/** The text of a tool's answer, for its refusal's words. */
function textOf(result: CallToolResult): string {
  const text = (result.content ?? [])
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("\n")
    .trim();
  return text || (result.structuredContent ? JSON.stringify(result.structuredContent) : "");
}

/**
 * What already happened before Google asked, for the crew: each change by
 * its service and tool, with the id Google gave what it made, so the crew
 * can find it in Google.
 */
function ranWords(changes: readonly KeptCall[]): string {
  const named = changes.map((call) =>
    typeof call.result.id === "string"
      ? `${call.label} ${call.tool} (id ${call.result.id})`
      : `${call.label} ${call.tool}`,
  );
  // i18n-exempt: words served to the crew, which stay English
  return `Before Google asked, this action already ran ${named.join(", ")}, which no answer undoes.`;
}

/**
 * Google's question, when it is one the captain can answer on a card: a
 * form with one choice among named values. Anything else is refused, since
 * the host answers nothing itself.
 */
function confirmOf(
  service: GoogleService,
  tool: string,
  args: Record<string, unknown>,
  change: boolean,
  result: { inputRequests?: Record<string, unknown>; requestState?: unknown },
  label: string,
  run: GoogleRun,
): GoogleConfirm {
  const entries = Object.entries(result.inputRequests ?? {});
  const cannot = new Error(
    `${label} asked for something the app cannot put to the captain, so nothing ran.`,
  );
  if (entries.length !== 1) throw cannot;
  const [key, request] = entries[0] as [string, { method?: unknown; params?: unknown }];
  if (request.method !== "elicitation/create") throw cannot;
  const params = (request.params ?? {}) as {
    mode?: unknown;
    message?: unknown;
    requestedSchema?: { properties?: Record<string, unknown> };
  };
  if (params.mode !== undefined && params.mode !== "form") throw cannot;
  const properties = Object.entries(params.requestedSchema?.properties ?? {});
  if (properties.length !== 1 || typeof params.message !== "string") throw cannot;
  const [property, schema] = properties[0] as [
    string,
    {
      title?: unknown;
      enum?: unknown;
      enumNames?: unknown;
      oneOf?: { const?: unknown; title?: unknown }[];
    },
  ];
  let options: GoogleChoice[] = [];
  if (Array.isArray(schema.enum)) {
    const names = Array.isArray(schema.enumNames) ? schema.enumNames : [];
    options = schema.enum.flatMap((value, index) =>
      typeof value === "string"
        ? [{ value, label: typeof names[index] === "string" ? names[index] : value }]
        : [],
    );
  } else if (Array.isArray(schema.oneOf)) {
    options = schema.oneOf.flatMap((entry) =>
      typeof entry.const === "string"
        ? [
            {
              value: entry.const,
              label: typeof entry.title === "string" ? entry.title : entry.const,
            },
          ]
        : [],
    );
  }
  if (options.length === 0) throw cannot;
  // Kept only once the question is one the captain can answer, so a refused one holds nothing.
  const kept = run.kept && run.finished.length > 0 ? run.kept.keep(run.finished) : undefined;
  const state: ConfirmState = {
    service,
    tool,
    args: canonical(args),
    key,
    property,
    ...(typeof result.requestState === "string" ? { requestState: result.requestState } : {}),
    ...(kept !== undefined ? { kept } : {}),
    ...(kept !== undefined && run.finished.some((call) => call.change)
      ? { changed: true as const }
      : {}),
  };
  const changes = run.finished.filter((call) => call.change);
  return {
    message: params.message,
    ...(changes.length > 0 ? { ran: ranWords(changes) } : {}),
    // Google words its question line in the choice's own title.
    ...(typeof schema.title === "string" && schema.title.trim() ? { question: schema.title } : {}),
    options,
    state: JSON.stringify(state),
    asker: label,
    call: { tool, change },
  };
}

function stateOf(answer: GoogleAnswer): ConfirmState {
  const parsed = jsonOf(answer.state) as Partial<ConfirmState> | undefined;
  if (
    !parsed ||
    typeof parsed.tool !== "string" ||
    typeof parsed.args !== "string" ||
    typeof parsed.key !== "string" ||
    typeof parsed.property !== "string"
  )
    throw new Error("The confirmation no longer reads as Google's question; ask again.");
  return parsed as ConfirmState;
}

/**
 * One service's MCP client: connected on its first call and kept, and let
 * go after a failure of the connection itself, so the next call connects
 * again. `tools(run)` gives the calls of one action (`GoogleRun`): a call
 * an earlier run finished answers from it, and the first call that matches
 * the question's own carries the captain's answer.
 */
export function googleMcp(options: GoogleMcpOptions): {
  tools: (run?: GoogleRun) => GoogleTool;
  close: () => Promise<void>;
} {
  let connecting: Promise<Client> | undefined;
  let current: Client | undefined;
  let listed: Promise<ReadonlySet<string>> | undefined;

  const send: typeof fetch = async (input, init) => {
    const body = typeof init?.body === "string" ? init.body : undefined;
    const call = body !== undefined && TOOL_CALL.test(body);
    const attempt = async (token: string): Promise<Response> => {
      const headers = new Headers(init?.headers);
      // i18n-exempt: an HTTP header, not words
      headers.set("authorization", `Bearer ${token}`);
      const signal = AbortSignal.timeout(options.timeoutMs);
      try {
        return await options.fetch(input, {
          ...init,
          headers,
          redirect: "error",
          signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal,
        });
      } catch {
        options.heard(options.service, { kind: "unavailable" });
        // i18n-exempt: words served to the crew, which stay English
        throw new GoogleStopped(`Could not reach ${options.label}.`, call);
      }
    };
    // A key that cannot be had stops the request before it leaves: nothing changed.
    const before = async <T>(get: () => Promise<T>): Promise<T> => {
      try {
        return await get();
      } catch (error) {
        throw new GoogleStopped(error instanceof Error ? error.message : String(error), false);
      }
    };
    const token = await before(options.key);
    let response = await attempt(token);
    if (response.status === 401) {
      const again = await before(() => options.renewed(token));
      if (again !== undefined) response = await attempt(again);
      if (response.status === 401) {
        options.heard(options.service, { kind: "agent" });
        throw new GoogleStopped(
          `Google refused this Google client for ${options.label}: it is not marked for an AI-powered agent. The captain ticks "Use this client for an AI-powered agent" on the client in Google Cloud; Settings -> Integrations links to it.`,
          false,
        );
      }
    }
    if (response.status === 403) {
      const link = disabledServiceLink(jsonOf(await response.clone().text()));
      if (link) {
        options.heard(options.service, { kind: "service", link });
        // i18n-exempt: words served to the crew, which stay English
        throw new GoogleStopped(
          `${options.label}'s MCP service is off in the captain's Google Cloud project. The captain turns it on there; Settings -> Integrations links to it.`,
          false,
        );
      }
    }
    if (response.status === 429) {
      const body = jsonOf(await response.clone().text());
      throw new GoogleStopped(options.slowed(response.headers.get("retry-after"), body), false);
    }
    if (response.status >= 500) {
      options.heard(options.service, { kind: "unavailable" });
      // i18n-exempt: words served to the crew, which stay English
      throw new GoogleStopped(`${options.label} failed (status ${response.status}).`, call);
    }
    if (response.ok) options.heard(options.service, { kind: "answered" });
    return response;
  };

  const connected = (): Promise<Client> => {
    connecting ??= (async () => {
      const client = new Client(
        { name: "infinitary", version: options.version },
        {
          versionNegotiation: { mode: "auto" },
          // A form can reach a person, but no handler answers one: the captain does, on a card.
          capabilities: { elicitation: { form: {} } },
          inputRequired: { autoFulfill: false },
          responseCacheStore: KEEPS_NOTHING,
        },
      );
      try {
        await client.connect(
          new StreamableHTTPClientTransport(new URL(options.url), { fetch: send }),
        );
      } catch (error) {
        await client.close().catch(() => undefined);
        throw error;
      }
      client.onclose = () => {
        if (current === client) connecting = undefined;
      };
      current = client;
      return client;
    })();
    connecting.catch(() => {
      connecting = undefined;
    });
    return connecting;
  };

  const letGo = async () => {
    const client = current;
    current = undefined;
    connecting = undefined;
    listed = undefined;
    await client?.close().catch(() => undefined);
  };

  /** Words for a failure that is not Google's answer to the call. */
  const failed = async (error: unknown, change: boolean): Promise<never> => {
    if (error instanceof GoogleStopped) {
      if (error.left) await letGo();
      if (change && error.left)
        // i18n-exempt: words served to the crew, which stay English
        throw new IntegrationOutcomeUnknown(`${error.message} The change may have happened.`);
      throw new Error(error.message);
    }
    if (ProtocolError.isInstance(error)) {
      const link = disabledServiceLink(error.data);
      if (link) {
        options.heard(options.service, { kind: "service", link });
        throw new Error(
          `${options.label}'s MCP service is off in the captain's Google Cloud project. The captain turns it on there; Settings -> Integrations links to it.`,
        );
      }
      // Google failed while it held a change: whether it happened is not known.
      if (change && error.code === -32603)
        throw new IntegrationOutcomeUnknown(
          `${options.label} failed: ${error.message}`,
          error.message,
        );
      throw new PlaceError(`${options.label} refused: ${error.message}`, error.message);
    }
    await letGo();
    if (SdkHttpError.isInstance(error))
      throw new Error(`${options.label} refused (status ${error.status}).`);
    if (change)
      // i18n-exempt: words served to the crew, which stay English
      throw new IntegrationOutcomeUnknown(
        `${options.label} did not answer: ${error instanceof Error ? error.message : String(error)}`,
      );
    throw new Error(
      `Could not reach ${options.label}: ${error instanceof Error ? error.message : String(error)}`,
    );
  };

  const lists = async (tool: string): Promise<boolean> => {
    listed ??= (async () => {
      const client = await connected();
      const names = new Set<string>();
      let cursor: string | undefined;
      do {
        const page = await client.listTools(cursor ? { cursor } : undefined);
        for (const entry of page.tools) names.add(entry.name);
        cursor = page.nextCursor;
      } while (cursor);
      return names;
    })();
    const reading = listed;
    try {
      return (await reading).has(tool);
    } catch (error) {
      if (listed === reading) listed = undefined;
      return failed(error, false);
    }
  };

  const tools = (run: GoogleRun = googleRun()): GoogleTool => {
    const call = async (tool: string, args: Record<string, unknown>, change = false) => {
      const same = (entry: { service?: string; tool: string; args: string }) =>
        (entry.service === undefined || entry.service === options.service) &&
        entry.tool === tool &&
        entry.args === canonical(args);
      const at = run.reused.findIndex(same);
      if (at !== -1) {
        const [earlier] = run.reused.splice(at, 1) as [KeptCall];
        run.finished.push(earlier);
        return earlier.result;
      }
      const finished = (result: Record<string, unknown>) => {
        run.finished.push({
          service: options.service,
          label: options.label,
          tool,
          args: canonical(args),
          result,
          change,
        });
        return result;
      };
      let client: Client;
      try {
        client = await connected();
      } catch (error) {
        // Nothing was called yet, so nothing changed.
        return failed(error, false);
      }
      const answering = run.answer && same(run.answer.state) ? run.answer : undefined;
      if (answering) delete run.answer;
      let result: unknown;
      try {
        result = await client.callTool(
          {
            name: tool,
            arguments: args,
            ...(answering
              ? {
                  inputResponses: {
                    [answering.state.key]: {
                      action: "accept",
                      content: { [answering.state.property]: answering.answer.choice },
                    },
                  },
                  ...(answering.state.requestState !== undefined
                    ? { requestState: answering.state.requestState }
                    : {}),
                }
              : {}),
          } as never,
          { allowInputRequired: true } as never,
        );
      } catch (error) {
        return failed(error, change);
      }
      if (isInputRequiredResult(result))
        throw new GoogleAsksToConfirm(
          confirmOf(options.service, tool, args, change, result as never, options.label, run),
        );
      const done = result as CallToolResult;
      if (done.isError) {
        const said = textOf(done);
        throw new GoogleToolRefused(`${options.label} refused${said ? `: ${said}` : "."}`, said);
      }
      if (done.structuredContent && typeof done.structuredContent === "object")
        return finished(done.structuredContent as Record<string, unknown>);
      const parsed = jsonOf(textOf(done));
      return finished(
        parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {},
      );
    };
    return Object.assign(call, { lists });
  };

  return { tools, close: letGo };
}
