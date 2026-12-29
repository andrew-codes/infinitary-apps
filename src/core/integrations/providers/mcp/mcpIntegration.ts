import { randomUUID } from "node:crypto";
import {
  type CallToolResult,
  type Client,
  extractWWWAuthenticateParams,
  type McpSubscription,
  SdkError,
  SdkErrorCode,
  SdkHttpError,
  StreamableHTTPClientTransport,
  type Tool,
  type Transport,
} from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import * as m from "@shared/i18n/messages.generated";
import {
  INTEGRATION_KIND_NAMES,
  integrationMcpAddSchema,
  MCP_OWN_APP_PORT,
  mcpOwnAppReturn,
} from "@shared/integrations";
import {
  allowedWords,
  loaderSettings,
  type McpPolicy,
  type McpServerFacts,
  NO_MCP_POLICY,
  serverAllowed,
  toolDenied,
} from "@shared/mcpPolicy";
import { isSlackAddress } from "@shared/slack";
import { cutTextEnd } from "@shared/textCut";
import { isXAddress, X_DATA_FENCE, X_NAME } from "@shared/x";
import { seatTool } from "../../../axi/appToolWords";
import { type ProgramStarted, programSecretBroker } from "../../../secrets/programBroker";
import type { KeyUnavailable, UseState } from "../../../secrets/requests";
import { ANSWER_CHANGED, lookAtAction } from "../../answerWatch";
import {
  type IntegrationBinding,
  type IntegrationCaller,
  type IntegrationConnection,
  type IntegrationLook,
  IntegrationOutcomeUnknown,
} from "../../binding";
import { type HeldReason, serverBlockedWords, toolDeniedWords } from "../../heldWords";
import { type IntegrationKeys, REDACTED } from "../../secrets";
import { mcpCommandSwap } from "./commandSwap";
import {
  followsLoopbackRule,
  guardedMcpFetch,
  guardedSignInFetch,
  holdMcpDestination,
  type McpFetch,
  readMcpDestination,
} from "./guardedFetch";
import {
  actionsOf,
  eventsOf,
  listed,
  MCP_READ_RESOURCE,
  MCP_RESOURCE_EVENT,
  offeredTools,
  resourceAnswer,
  titleOf,
  toolAnswer,
} from "./mcpActions";
import type { McpIntegrationOptions } from "./mcpIntegrationOptions";
import { mcpProgramKeys, namedRefs } from "./mcpProgramKeys";
import { McpConnectError, McpSignedOutError, unavailableWords, wordsOf } from "./mcpRefusals";
import { isAddress, mcpSignIns, type PendingSignIn } from "./mcpSignIns";
import { mcpOwnAppPlace } from "./ownAppPlace";
import { findProgram } from "./program";
import {
  factsOf,
  type McpRuns,
  McpRunsError,
  mcpService,
  parseRuns,
  runsWithKey,
  STAYS_ON_LINE,
  serverFacts,
} from "./runs";
import { serviceEventLooks, serviceOf } from "./serviceEvents";
import { appDestinationOf, type McpChallenge, SIGN_IN_REQUEST_MS } from "./signIn";
import { rateWaits, SLACK_ABOUT } from "./slack";
import { type McpSavedServer, McpServerStore } from "./store";
import {
  callListedTool,
  declaresSame,
  HeadersRefusedError,
  newMcpClient,
  notingCallStatus,
  takeLists,
} from "./toolCall";
import { X_ABOUT } from "./x";
import { X_KEPT, xCredits } from "./xRow";

/**
 * MCP servers as integrations (docs/integrations.md, "MCP servers"; INF-775
 * piece 2): each server the person adds is one row, reached over the MCP
 * client of the SDK's second version, which speaks both the 2025 protocol
 * and the 2026-07-28 one. A server runs as a program on this computer - a
 * child with the host's environment, below the UI - or answers at an
 * address, reached through the guarded fetch.
 *
 * The server's own list is trusted (the captain's q7): every tool becomes
 * an action, one the server marks read-only `reads` and every other
 * `changes`, and the row shows the list after it connects. A read runs; a
 * change asks the captain on a card, which the service keeps as an ask and
 * runs here once on his click. A server that tells when its resources change
 * has one event, `resource_changed`, which a listening rule looks for.
 *
 * A program starts on its first call, or when a rule listens, and stops
 * when nobody has used it for a while; a server nobody uses is a row, not
 * a process.
 *
 * A NAME=value word before the program is a key, but for PATH, which
 * stays on the line: it goes into Secrets as the server is added, or as an
 * earlier version's line moves, and the line keeps NAME={secret:REF}. Such
 * a program starts inside Secrets, through the broker this binding
 * registers. Putting a key on the line is the captain's consent to the
 * server's use of it, so no start asks (docs/secrets.md, "Programs that
 * keep running").
 *
 * A server at an address that answers its first request asking for a
 * sign-in is signed in to in the person's browser as it is added from
 * Settings (`./signIn.ts`; docs/integrations.md, "MCP servers that sign
 * in"). Its lasting key is kept in Secrets and renewed there through the
 * sign-in broker in `./mcpSignIns.ts`, which signing in is the consent for,
 * so no renewal asks; the access key lives only in the app's memory. A
 * refused lasting key, or a server that refuses a key just renewed, turns
 * the row to signed out until the person signs in again.
 */

export {
  actionName,
  MCP_READ_RESOURCE,
  MCP_RESOURCE_EVENT,
  READ_RESOURCE_DESCRIPTION,
} from "./mcpActions";
export type { McpIntegrationOptions } from "./mcpIntegrationOptions";
export { McpConnectError, McpSignedOutError } from "./mcpRefusals";

/** Five minutes unused stops a program; a rule that listens looks every minute, so it stays. */
const IDLE_MS = 5 * 60_000;
/** Changes kept for looks; a look whose cursor is older starts again from now. */
const CHANGES_KEPT = 500;
/** The broker that starts a server with its kept keys, registered once with Secrets. */
const MCP_BROKER = "mcp-server-keys";
/** The longest line `mcp.json` keeps (`store.ts`). */
const RUNS_LENGTH = 2048;
/**
 * The wait for an address's answer to the version probe before it connects
 * the older way. The library's own wait is its 60 s request timeout, which a
 * server whose probe answer carries another id spends in full (#1379).
 */
const PROBE_WAIT_MS = 10_000;
/**
 * The label an address server's answers and event summaries reach agents
 * under: words anyone who can write to that service wrote
 * (docs/integrations.md, "Data from outside"). A program's answers are its
 * own and stay unfenced.
 */
export const MCP_DATA_FENCE = "mcp-data";

/** A server's program or connection while it runs. */
type Link = {
  client: Client;
  /**
   * The tools of its latest list, by name. A call hands its own to the
   * library, which otherwise builds the output check of every tool listed.
   */
  tools: ReadonlyMap<string, Tool>;
  /** A new one each time the server starts, or its change stream drops: a cursor from another missed changes. */
  generation: string;
  seq: number;
  changes: { seq: number; uri: string }[];
  /** The resources it was asked to tell about, for this generation. */
  listening: boolean;
  subscription?: McpSubscription;
  idle?: ReturnType<typeof setTimeout>;
  /** The end of what the program wrote to stderr, for the words when it fails to start. */
  stderr: string;
  closed: boolean;
  /** It reaches Slack's MCP server, whose refusals have words of their own. */
  slack?: true;
  /** It reaches X's MCP server, whose 429s hold one tool as Slack's do. */
  x?: true;
};

export function mcpIntegration(
  options: McpIntegrationOptions,
): IntegrationBinding & { moveKeys: () => Promise<void>; policyChanged: () => Promise<void> } {
  const store = new McpServerStore(options.root);
  const restrict = () => options.restrictLoopback?.() === true;
  const mcpPolicy = (caller?: IntegrationCaller): McpPolicy =>
    options.mcpPolicy?.(caller) ?? NO_MCP_POLICY;
  /**
   * Why the administrator's allowlist refuses a line, in the person's words,
   * or undefined while it allows it: a line setting PATH or a loader
   * variable, or a server no entry of some list names. A line this build
   * cannot read names no server an entry could match, so it is refused too.
   */
  const policyRefusal = (line: string, policy = mcpPolicy()): string | undefined => {
    const lists = policy.allowedMcpServers;
    if (lists === null) return undefined;
    let facts: McpServerFacts | undefined;
    try {
      const runs = parseRuns(line);
      if (runs.kind === "program") {
        const named = loaderSettings([...Object.keys(runs.env), ...Object.keys(runs.keys)]);
        if (named.length > 0) return m.integrationsMcpPolicySetting({ names: named.join(", ") });
      }
      facts = factsOf(runs);
    } catch {
      facts = undefined;
    }
    if (facts && serverAllowed(lists, facts)) return undefined;
    const allowed = allowedWords(lists);
    return allowed.length === 0
      ? m.integrationsMcpPolicyNone()
      : m.integrationsMcpPolicyOnly({ servers: allowed.join(", ") });
  };
  /**
   * What holds a saved server listed and never started: the allowlist that
   * does not name it, or, on this computer, the loopback rule's address.
   */
  const heldByPolicy = (
    server: Pick<McpSavedServer, "runs" | "network">,
  ): HeldReason | undefined => {
    if (policyRefusal(server.runs) !== undefined) return "server-policy";
    if (!restrict() || server.network !== "local") return undefined;
    try {
      const runs = parseRuns(server.runs);
      return runs.kind === "address" && !followsLoopbackRule(new URL(runs.url))
        ? "loopback-policy"
        : undefined;
    } catch {
      return undefined;
    }
  };
  const heldWords = (server: Pick<McpSavedServer, "runs">, held: HeldReason) =>
    held === "server-policy"
      ? (policyRefusal(server.runs) ?? m.integrationsMcpBlockedDetail())
      : m.integrationsMcpLoopbackRule();
  // Undefined when the file is there but not read whole: then no key is
  // forgotten for seeming unnamed.
  const launched = store.read();
  let servers = launched ?? [];
  const links = new Map<string, Promise<Link>>();
  const editing = new Map<string, string>();
  const idleMs = options.idleMs ?? IDLE_MS;
  const probeWaitMs = options.probeWaitMs ?? PROBE_WAIT_MS;
  const now = options.now ?? Date.now;
  const ownAppPort = options.ownAppPort ?? MCP_OWN_APP_PORT;
  /**
   * What each web server's last 401 said about its sign-in, heard on any
   * request: a server that asks for a key only at a tool call names its
   * documents there and nowhere a sign-in made later could ask (#1613).
   * Memory only; after a restart a sign-in falls back to the well-known
   * addresses.
   */
  const challenges = new Map<string, McpChallenge>();
  // i18n-exempt: a service's name
  const slackWaits = rateWaits(now, "Slack");
  const xWaits = rateWaits(now, X_NAME);
  const credits = xCredits(options.changed);
  /** The address a saved line's address is reached at: Slack's or X's stand-in in a run that names one. */
  const reachOf = (address: string): string =>
    options.slackReach && isSlackAddress(address)
      ? options.slackReach
      : options.xReach && isXAddress(address)
        ? options.xReach
        : address;

  const save = (next: McpSavedServer[]) => {
    store.write(next);
    servers = next;
  };
  const serverOf = (id: string): McpSavedServer => {
    const server = servers.find((entry) => entry.id === id);
    if (!server) throw new McpConnectError(`No MCP server ${id}.`);
    return server;
  };
  const update = (id: string, patch: Partial<McpSavedServer>) => {
    const before = serverOf(id);
    const after = { ...before, ...patch };
    if (JSON.stringify(after) === JSON.stringify(before)) return;
    save(servers.map((entry) => (entry.id === id ? after : entry)));
    options.changed();
  };

  const hostEnv = (): Record<string, string> => {
    const env: Record<string, string> = {};
    for (const [name, value] of Object.entries(options.env()))
      if (value !== undefined) env[name] = value;
    return env;
  };

  /**
   * The program a line names, found here, before it starts below the
   * window: a program that is not there would otherwise fail inside the
   * wrapper that lowers its priority, and the words would name the wrapper.
   */
  const programOf = (runs: Extract<McpRuns, { kind: "program" }>, env: NodeJS.ProcessEnv) => {
    const program = findProgram(runs.command, { cwd: options.cwd(), env });
    if ("opensWithApp" in program)
      throw new McpConnectError(
        m.integrationsMcpWindowsOpensWithApp({ file: program.opensWithApp }),
      );
    if ("missing" in program)
      throw new McpConnectError(`${runs.command} could not be found on this computer.`);
    return program.found;
  };

  const stdioOf = (
    program: { program: string; args: string[]; cwd: string; env: Record<string, string> },
    link: Link,
  ): Transport => {
    const spawn = options.belowUi(program.program, program.args);
    const transport = new StdioClientTransport({
      command: spawn.file,
      args: spawn.args,
      env: program.env,
      cwd: program.cwd,
      stderr: "pipe",
    });
    transport.stderr?.on("data", (chunk: Buffer) => {
      link.stderr = cutTextEnd(`${link.stderr}${chunk.toString("utf8")}`, 2048);
    });
    return transport;
  };

  const transportOf = (
    server: Pick<McpSavedServer, "id" | "runs" | "network">,
    link: Link,
    heard?: (challenge: McpChallenge) => void,
  ): Transport => {
    const runs = parseRuns(server.runs);
    if (runs.kind === "address") {
      const destination = holdMcpDestination(
        reachOf(runs.url),
        server.network ?? "public",
        restrict(),
      );
      const reached = notingCallStatus(guardedMcpFetch(destination, options.resolve));
      if (isSlackAddress(runs.url)) link.slack = true;
      if (isXAddress(runs.url)) link.x = true;
      const watched = link.slack
        ? slackWaits.watch(server.id, reached)
        : link.x
          ? xWaits.watch(server.id, reached)
          : reached;
      const guarded: McpFetch = async (url, init) => {
        const response = await watched(url, init);
        if (response.status === 401) challenges.set(server.id, challengeOf(response));
        return response;
      };
      // Listening for a sign-in's ask sends no key: it is what a server says
      // before anyone has signed in.
      if (heard) {
        const listening: McpFetch = async (url, init) => {
          const response = await guarded(url, init);
          if (response.status === 401) heard(challengeOf(response));
          return response;
        };
        return new StreamableHTTPClientTransport(new URL(destination.baseUrl), {
          fetch: listening,
        });
      }
      return new StreamableHTTPClientTransport(new URL(destination.baseUrl), {
        fetch: guarded,
        ...(signInOf(server.id) ? { authProvider: authOf(server.id) } : {}),
      });
    }
    const env = { ...hostEnv(), ...runs.env };
    return stdioOf(
      { program: programOf(runs, env), args: runs.args, cwd: options.cwd(), env },
      link,
    );
  };

  const newLink = (): Link => {
    const client = newMcpClient(options.version);
    const link: Link = {
      client,
      tools: new Map(),
      generation: randomUUID().slice(0, 8),
      seq: 0,
      changes: [],
      listening: false,
      stderr: "",
      closed: false,
    };
    client.setNotificationHandler("notifications/resources/updated", (notification) => {
      link.seq += 1;
      link.changes.push({ seq: link.seq, uri: notification.params.uri });
      if (link.changes.length > CHANGES_KEPT) link.changes.shift();
    });
    client.onclose = () => {
      link.closed = true;
      clearTimeout(link.idle);
    };
    return link;
  };

  const connectOver = async (
    link: Link,
    transport: () => Transport,
    id?: string,
  ): Promise<Link> => {
    let made: Transport;
    try {
      made = transport();
    } catch (error) {
      throw new McpConnectError(wordsOf(error, link));
    }
    try {
      if (made instanceof StreamableHTTPClientTransport) {
        link.client.setVersionNegotiation({ mode: "auto", probe: { timeoutMs: probeWaitMs } });
        try {
          await link.client.connect(made);
        } catch (error) {
          // Over HTTP the library calls an unanswered probe an outage, but a
          // 2025-era server that answers the unknown `server/discover` with
          // another request's id leaves it just as unanswered and connects the
          // older way (#1379). The library has already closed `made`.
          if (!isProbeTimeout(error, probeWaitMs)) throw error;
          await link.client.connect(transport(), { prior: { kind: "legacy" } });
        }
      } else await link.client.connect(made);
    } catch (error) {
      await link.client.close().catch(() => undefined);
      throw (id ? signedOutBy(id, error) : undefined) ?? new McpConnectError(wordsOf(error, link));
    }
    return link;
  };

  /** Servers being added: their line, so the broker starts one before it is saved. */
  const adding = new Map<string, Pick<McpSavedServer, "name" | "runs" | "network">>();
  const nameOf = (id: string): string =>
    servers.find((entry) => entry.id === id)?.name ?? adding.get(id)?.name ?? id;
  const networkOf = (id: string): NonNullable<McpSavedServer["network"]> =>
    servers.find((entry) => entry.id === id)?.network ?? adding.get(id)?.network ?? "public";
  const setHealth = (id: string, health: McpSavedServer["health"]) => {
    if (servers.some((entry) => entry.id === id)) update(id, { health });
  };

  const {
    signIns,
    signInsReadWhole,
    saveSignIns,
    signInOf,
    pendingSignIns,
    access,
    signedOut,
    signedOutBy,
    authOf,
    forgetSignIn,
    noteWho,
    signInFor,
    dropPending,
    givenApps,
    stillNamed,
  } = mcpSignIns(options, {
    servers: () => servers,
    nameOf,
    networkOf,
    setHealth,
    reachOf,
    restrict,
    now,
    ownAppPort,
  });

  let registered = false;
  /**
   * The broker that starts a server with its kept keys: only a line the
   * person saved or is adding, never one a caller made up. Secrets binds the
   * program, its interpreter, its file arguments and folder and which
   * variable gets which key, and gives the keys to the program as it
   * starts, through this binding's own pipes.
   */
  const register = (keys: IntegrationKeys) => {
    if (registered) return;
    registered = true;
    keys.registerBroker(
      programSecretBroker<Link>({
        id: MCP_BROKER,
        hidden: REDACTED,
        resolve: (input) => {
          if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
          const { server: id, runs: line } = input;
          if (typeof id !== "string" || typeof line !== "string") return undefined;
          const server = servers.find((entry) => entry.id === id) ?? adding.get(id);
          if (!server || server.runs !== line) return undefined;
          let runs: McpRuns;
          try {
            runs = parseRuns(line);
          } catch {
            return undefined;
          }
          if (runs.kind !== "program" || Object.keys(runs.keys).length === 0) return undefined;
          const env = { ...hostEnv(), ...runs.env };
          let program: string;
          try {
            program = programOf(runs, env);
          } catch {
            return undefined;
          }
          return {
            label: server.name,
            program,
            args: runs.args,
            cwd: options.cwd(),
            env,
            keys: runs.keys,
            operation: `Start ${server.name}, an ${INTEGRATION_KIND_NAMES.mcp}, and keep talking to it`,
            result: "Its connection, which Infinitary keeps until the server stops",
          };
        },
        start: (program) => {
          const link = newLink();
          return connectOver(link, () => stdioOf(program, link));
        },
      }),
    );
  };

  /** Start a server whose line names kept keys, through Secrets, or throw words saying why not. */
  const startKept = async (
    server: Pick<McpSavedServer, "id" | "name" | "runs">,
    runs: Extract<McpRuns, { kind: "program" }>,
  ): Promise<Link> => {
    const keys = options.keys;
    if (!keys?.shown())
      throw new McpConnectError(
        `${server.name} keeps its keys in Secrets, which this computer does not offer, so it cannot start here.`,
      );
    // Not there is said here, in words; Secrets would only say it could not.
    programOf(runs, { ...hostEnv(), ...runs.env });
    register(keys);
    const used = await keys.use({
      id: randomUUID(),
      reason: `Infinitary starts ${server.name}, an ${INTEGRATION_KIND_NAMES.mcp} you added in Integrations, with its keys.`,
      broker: MCP_BROKER,
      input: { server: server.id, runs: server.runs },
    });
    const started = (used.state === "completed" ? used.result : undefined) as
      | ProgramStarted<Link>
      | undefined;
    if (!started) throw new McpConnectError(keptWords(used, server.name, keys));
    if ("started" in started) return started.started;
    if ("failed" in started) throw new McpConnectError(started.failed);
    throw new McpConnectError(
      `${server.name} did not start: its program changed as it was starting. Try again.`,
    );
  };

  /** Start or reach a server; with `heard`, an address's ask for a sign-in is heard rather than answered. */
  const connect = async (
    server: Pick<McpSavedServer, "id" | "name" | "runs" | "network">,
    heard?: (challenge: McpChallenge) => void,
  ): Promise<Link> => {
    // Every start - an addition, an edit's candidate, a sign-in's probe, a
    // call's or a look's link - is held to the allowlist here once more.
    const refused = policyRefusal(server.runs);
    if (refused) throw new McpConnectError(refused);
    let runs: McpRuns;
    try {
      runs = parseRuns(server.runs);
    } catch (error) {
      throw new McpConnectError(wordsOf(error));
    }
    if (runs.kind === "program" && Object.keys(runs.keys).length > 0)
      return startKept(server, runs);
    const link = newLink();
    return connectOver(link, () => transportOf(server, link, heard), heard ? undefined : server.id);
  };

  /** Reach a server with the sign-in just made: a refusal now is the server's, not an ended sign-in. */
  const connectSignedIn = async (
    server: Pick<McpSavedServer, "id" | "name" | "runs" | "network">,
  ): Promise<Link> => {
    try {
      return await connect(server);
    } catch (error) {
      if (!(error instanceof McpSignedOutError)) throw error;
      throw new McpConnectError(
        `${server.name} refused the sign-in you just made. Check that the account you signed in with can use it.`,
      );
    }
  };

  const currentLink = (id: string, pending: Promise<Link>, link: Link): Link => {
    if (links.get(id) !== pending || link.closed)
      throw new McpConnectError(m.integrationsMcpEditChanged());
    return link;
  };

  const linkOf = async (id: string): Promise<() => Link> => {
    const server = serverOf(id);
    // Held by the policy: refused with its words, and the row's health stays
    // as it was, so turning the key off starts it again as before.
    const held = heldByPolicy(server);
    if (held) {
      await stop(id);
      throw new McpConnectError(heldWords(server, held));
    }
    // A signed-out row, or a web row that asked for a sign-in, asks for
    // nothing until the person signs in, so Check now cannot read it as ok.
    if (server.health === "needs_reauth" && (signInOf(id) || isAddress(server.runs))) {
      await stop(id);
      throw signedOut(id);
    }
    let pending = links.get(id);
    if (!pending) {
      // Publish the promise before connecting, so all waiters select the same link
      // and see its discovered actions before they decide whether a call can run.
      const starting: Promise<Link> = Promise.resolve().then(async () => {
        let link: Link | undefined;
        try {
          link = await connect(server);
          currentLink(id, starting, link);
          const lists = await listed(link.client);
          currentLink(id, starting, link);
          update(id, { ...takeLists(link, lists, serverOf(id)), health: "ok" });
          return link;
        } catch (error) {
          if (links.get(id) === starting) {
            links.delete(id);
            if (!(error instanceof McpSignedOutError)) setHealth(id, "unavailable");
          }
          await link?.client.close().catch(() => undefined);
          throw error;
        }
      });
      pending = starting;
      links.set(id, starting);
    }
    const link = await pending;
    if (links.get(id) === pending && link.closed) {
      links.delete(id);
      return linkOf(id);
    }
    return () => touch(id, currentLink(id, pending, link));
  };

  const touch = (id: string, link: Link): Link => {
    clearTimeout(link.idle);
    const owner = links.get(id);
    link.idle = setTimeout(() => {
      if (links.get(id) === owner) void stop(id);
    }, idleMs);
    link.idle.unref?.();
    return link;
  };

  const installLink = (id: string, link: Link) => {
    links.set(id, Promise.resolve(link));
    touch(id, link);
  };

  const stop = async (id: string): Promise<void> => {
    const running = links.get(id);
    if (!running) return;
    links.delete(id);
    const link = await running.catch(() => undefined);
    if (!link) return;
    clearTimeout(link.idle);
    await link.subscription?.close().catch(() => undefined);
    await link.client.close().catch(() => undefined);
  };

  const refresh = async (id: string, link: Link) => {
    const active = links.get(id);
    if ((await active) !== link || links.get(id) !== active) return;
    const lists = await listed(link.client);
    if (links.get(id) === active)
      update(id, { ...takeLists(link, lists, serverOf(id)), health: "ok" });
  };

  /** Ask the server to tell about every resource it listed, once for each start. */
  const listen = async (server: McpSavedServer, link: Link) => {
    if (link.listening) return;
    const uris = server.resources.map((resource) => resource.uri);
    if (link.client.getProtocolEra() === "modern") {
      const subscription = await link.client.listen({ resourceSubscriptions: uris });
      link.subscription = subscription;
      void subscription.closed.then((how) => {
        if (how === "local" || link.subscription !== subscription) return;
        // The stream dropped: changes since are not known, so a look starts again.
        link.subscription = undefined;
        link.listening = false;
        link.generation = randomUUID().slice(0, 8);
      });
    } else {
      for (const uri of uris) await link.client.subscribeResource({ uri });
    }
    link.listening = true;
  };

  const { keepValues, forgetKept, moveKeys } = mcpProgramKeys({
    keysOf: () => options.keys,
    servers: () => servers,
    signIns,
    serversReadWhole: launched !== undefined,
    signInsReadWhole,
    adding,
    saveSignIns,
    update,
    runsLength: RUNS_LENGTH,
  });

  const serviceLook = serviceEventLooks(options, {
    now,
    name: nameOf,
    signedOut,
    network: networkOf,
    account: (id) => signIns().find((entry) => entry.id === id)?.account,
    auth: (id) => (signInOf(id) && serverOf(id).health !== "needs_reauth" ? authOf(id) : undefined),
    credits,
  });

  const connectionOf = (server: McpSavedServer): IntegrationConnection => ({
    id: server.id,
    account: signIns().find((entry) => entry.id === server.id)?.account ?? null,
    health: server.health,
    ...withHeld(heldByPolicy(server)),
    ...withFacts(serverFacts(server.runs)),
    name: server.name,
    runs: server.runs,
    service: mcpService(server.runs),
    ...runsAtOf(server.runs),
    ...(!isAddress(server.runs) ? { canEditRuns: true as const } : {}),
    actions: actionsOf(server, serviceOf(server)),
    ...(serviceOf(server) === "slack" ? { about: SLACK_ABOUT } : {}),
    ...(serviceOf(server) === "x" ? { about: X_ABOUT } : {}),
    ...eventsOf(server, serviceOf(server)),
    ...(signIns().some((entry) => entry.id === server.id)
      ? { signIn: true as const }
      : server.health === "needs_reauth" && isAddress(server.runs)
        ? { signIn: true as const, firstSignIn: true as const }
        : {}),
    ...(serviceOf(server) === "x"
      ? { fence: X_DATA_FENCE, kept: X_KEPT }
      : isAddress(server.runs)
        ? { fence: MCP_DATA_FENCE }
        : {}),
    ...(credits.has(server.id) ? { outOfCredits: true as const } : {}),
  });

  const { editLine, giveKey, keyPlace } = mcpCommandSwap<Link>({
    keys: () => options.keys,
    keepValues,
    forgetKept,
    policyRefusal,
    editing,
    adding,
    runsLength: RUNS_LENGTH,
    connect,
    serverOf,
    save: (current, patch) =>
      save(servers.map((entry) => (entry === current ? { ...entry, ...patch } : entry))),
    replaceLink: (id, link) => {
      const stopped = stop(id);
      installLink(id, link);
      return stopped;
    },
  });

  /** Where a server's own app sends its secret, asked of the server as a sign-in again asks. */
  const appDestination = async ({
    id,
    name,
    address,
    network,
  }: Parameters<Parameters<typeof mcpOwnAppPlace>[0]["destination"]>[0]) => {
    const server = reachOf(address);
    const under = network ?? (await readMcpDestination(server, options.resolve, restrict())).mode;
    // An id no server has: what this probe hears is never taken for a saved server's.
    const probing = randomUUID();
    let challenge: McpChallenge | undefined;
    const probe = await connect({ id: probing, name, runs: address, network: under }, (heard) => {
      challenge = heard;
    }).catch(() => undefined);
    challenges.delete(probing);
    await probe?.client.close().catch(() => undefined);
    const to = await appDestinationOf({
      name,
      server,
      network: under,
      challenge: challenge ?? (id === undefined ? undefined : challenges.get(id)) ?? {},
      signal: AbortSignal.timeout(SIGN_IN_REQUEST_MS),
      restrictLoopback: restrict(),
      ...(options.resolve ? { resolve: options.resolve } : {}),
    });
    return { ...to, network: under };
  };

  const binding: IntegrationBinding & {
    moveKeys: () => Promise<void>;
    policyChanged: () => Promise<void>;
  } = {
    kind: "mcp",
    // X's words go after their days even once every X row is removed.
    keptLabels: [{ label: X_DATA_FENCE, ...X_KEPT }],
    // A file that could not be read may hold servers, so it is never read as none.
    saved: () => servers.length > 0 || launched === undefined,
    connections: () => servers.map(connectionOf),

    redact: (text) => {
      let out = text;
      for (const { token } of access.values()) if (token) out = out.split(token).join(REDACTED);
      return out;
    },

    add: async (input, claim, signIn, key) => {
      const { name, runs: typed } = integrationMcpAddSchema.parse(input);
      // The id is held before anything waits, so an overlapping addition takes another.
      const id = freeId(name, servers, claim);
      let network: McpSavedServer["network"];
      let address: string | undefined;
      try {
        const parsed = parseRuns(typed);
        // A line names only keys kept for its own server, which start it with no
        // question; a typed reference could name another server's.
        if (parsed.kind === "program" && Object.keys(parsed.keys).length > 0)
          throw new McpConnectError(
            "Runs names a key kept in Secrets: write the key itself, and Infinitary keeps it in Secrets for this server.",
          );
        // A kept secret goes only to a program, and never beside a value typed on its line.
        if (
          key &&
          (parsed.kind !== "program" ||
            Object.keys(parsed.env).some((name) => !STAYS_ON_LINE.has(name)))
        )
          throw new McpConnectError(m.integrationsMcpEditUnavailable());
        // Before its keys are kept or anything is reached.
        const refused = policyRefusal(typed);
        if (refused) throw new McpConnectError(refused);
        if (parsed.kind === "address") {
          address = parsed.url;
          network = (await readMcpDestination(reachOf(address), options.resolve, restrict())).mode;
        }
      } catch (error) {
        throw new McpConnectError(wordsOf(error));
      }
      // Its values go into Secrets first, so the line it saves names them.
      adding.set(id, { name, runs: typed, ...(network ? { network } : {}) });
      let kept: string[] = [];
      let mine: PendingSignIn | undefined;
      try {
        let runs = typed;
        const keys = options.keys;
        if (key) {
          const ref = await key.keep(`${name}: ${key.variable}`);
          if (!ref) throw new McpConnectError(m.integrationsMcpEditSecretsLocked());
          kept = [ref];
          runs = runsWithKey(typed, key.variable, ref);
          if (runs.length > RUNS_LENGTH) throw new McpConnectError(m.integrationsMcpEditTooLong());
          adding.set(id, { name, runs });
        } else if (keys?.shown()) {
          const moved = await keepValues(keys, name, typed);
          if (!moved)
            throw new McpConnectError(
              "Infinitary keeps a server's keys in Secrets, which is locked, not set up or cannot open now. Unlock or set it up in Settings → Secrets.",
            );
          kept = moved.kept;
          runs = moved.runs;
          if (runs.length > RUNS_LENGTH)
            throw new McpConnectError(
              "Runs is too long once its keys are kept in Secrets: shorten it.",
            );
          adding.set(id, { name, runs, ...(network ? { network } : {}) });
        }
        let link: Link;
        let discovered: Awaited<ReturnType<typeof listed>>;
        let challenge: McpChallenge | undefined;
        try {
          link = await connect(
            { id, name, runs, network },
            address
              ? (heard) => {
                  challenge = heard;
                }
              : undefined,
          );
          // Listed under the same ear: a server may answer the handshake
          // without a key and ask for one only when its tools are listed.
          try {
            discovered = await listed(link.client);
          } catch (error) {
            await link.client.close().catch(() => undefined);
            if (challenge && address) throw error;
            throw new McpConnectError(wordsOf(error, link));
          }
        } catch (error) {
          // A server that asks for a sign-in: the person signs in in their browser.
          if (!challenge || !address) throw error;
          // Only the first mate's add comes here (Settings passes signIn), so
          // the words name its passing call with the values it holds: a
          // refusal carries what passes (docs/principles.md).
          if (!signIn)
            throw new McpConnectError(
              `${name} asks for a sign-in, which the captain makes in their browser. Offer it with ${seatTool("app_change")} integration-add, value ${JSON.stringify({ kind: "mcp", name, runs: address })}: its card opens the ${INTEGRATION_KIND_NAMES.mcp} form filled in.`,
            );
          mine = await signInFor(id, name, address, network ?? "public", challenge, signIn);
          link = await connectSignedIn({ id, name, runs, network });
          try {
            discovered = await listed(link.client);
          } catch (error) {
            await link.client.close().catch(() => undefined);
            throw new McpConnectError(wordsOf(error, link));
          }
        }
        try {
          const lists = takeLists(link, discovered);
          if (address && pendingSignIns.has(id)) await noteWho(id, address, link);
          // A sign-in its wait ended (cancelled, replaced or past its time
          // limit) while the server answered is never saved.
          if (pendingSignIns.has(id)) signIn?.signal.throwIfAborted();
          // The sign-in first: one left without its server is forgotten at the next start.
          const made = pendingSignIns.get(id);
          if (made) saveSignIns([...signIns().filter((entry) => entry.id !== id), made]);
          pendingSignIns.delete(id);
          save([
            ...servers,
            {
              id,
              name,
              runs,
              ...(network ? { network } : {}),
              health: "ok",
              ...lists,
            },
          ]);
        } catch (error) {
          await link.client.close().catch(() => undefined);
          throw new McpConnectError(wordsOf(error, link));
        }
        kept = [];
        installLink(id, link);
        return id;
      } finally {
        await dropPending(id, network ?? "public", mine);
        adding.delete(id);
        if (!servers.some((entry) => entry.id === id)) challenges.delete(id);
        if (kept.length > 0 && options.keys) await forgetKept(options.keys, kept);
      }
    },

    editRuns: async (id, typed, commit) => {
      const before = serverOf(id);
      const earlier = parseRuns(before.runs);
      const proposed = parseRuns(typed);
      if (earlier.kind !== "program" || proposed.kind !== "program")
        throw new McpConnectError(m.integrationsMcpEditUnavailable());
      if (editing.has(id)) throw new McpConnectError(m.integrationsMcpEditChanged());
      if (before.runs === typed) return;
      for (const [name, ref] of Object.entries(proposed.keys))
        if (!Object.hasOwn(earlier.keys, name) || earlier.keys[name] !== ref)
          throw new McpConnectError(m.integrationsMcpEditForeignKey());

      const line = [before.runs.trim().slice(0, earlier.assignmentsEnd), typed]
        .filter(Boolean)
        .join(" ");
      await editLine(before, line, commit);
    },

    keyField: mcpOwnAppPlace({
      servers: () => servers,
      signIns,
      saveSignIns,
      given: givenApps,
      destination: appDestination,
      addressOf: (runs) => {
        try {
          const parsed = parseRuns(runs);
          return parsed.kind === "address" ? new URL(parsed.url).href : undefined;
        } catch {
          return undefined;
        }
      },
      held: (runs, saved) => {
        const held = saved && heldByPolicy(saved);
        return held ? heldWords(saved, held) : policyRefusal(runs);
      },
      fetchUnder: (network) => guardedSignInFetch(network, options.resolve, restrict()),
      returnTo: mcpOwnAppReturn(ownAppPort),
      forget: async (ref) => {
        if (!stillNamed(ref)) await options.keys?.forgetHidden(ref).catch(() => false);
      },
      keptIn: () => signInsReadWhole && options.keys?.shown() === true,
      now,
      changed: options.changed,
    }),
    giveKey,
    keyPlace,
    heldKeys: (id) => [...(namedRefs([serverOf(id)]) ?? [])],

    signInAgain: async (id, handle) => {
      const server = serverOf(id);
      if (!isAddress(server.runs))
        throw new McpConnectError(`${server.name} runs on this computer and has no sign-in.`);
      const { url } = parseRuns(server.runs) as Extract<McpRuns, { kind: "address" }>;
      const network = server.network ?? "public";
      // Before the probe and the browser: a blocked server is never signed in to.
      const held = heldByPolicy(server);
      if (held) throw new McpConnectError(heldWords(server, held));
      await stop(id);
      const earlier = signIns().find((entry) => entry.id === id);
      const earlierToken = access.get(id)?.token;
      // What the server asks for now, heard before any key is sent.
      let challenge: McpChallenge | undefined;
      const probe = await connect(server, (heard) => {
        challenge = heard;
      }).catch(() => undefined);
      // A server that answers the handshake without a key asked at a later request.
      challenge ??= challenges.get(id) ?? {};
      await probe?.client.close().catch(() => undefined);
      // A later Sign in again may have signed in while the server answered.
      handle.signal.throwIfAborted();
      access.delete(id);
      let mine: PendingSignIn | undefined;
      try {
        mine = await signInFor(id, server.name, url, network, challenge, handle, earlier);
        const link = await connectSignedIn(server);
        try {
          await noteWho(id, url, link);
          handle.signal.throwIfAborted();
          const made = pendingSignIns.get(id);
          if (made) saveSignIns([...signIns().filter((entry) => entry.id !== id), made]);
          pendingSignIns.delete(id);
          installLink(id, link);
          await refresh(id, link);
        } catch (error) {
          await link.client.close().catch(() => undefined);
          throw error;
        }
      } catch (error) {
        await dropPending(id, network, mine);
        throw error;
      }
      // The sign-in this one replaced: the server forgets it, and so does Secrets.
      if (earlier) await forgetSignIn(earlier, network, earlierToken);
    },

    check: async (id) => {
      await stop(id);
      await linkOf(id)
        .then(
          (linked) => linked(),
          () => undefined,
        )
        .catch(() => undefined);
      options.changed();
    },

    remove: async (id) => {
      editing.delete(id);
      credits.forget(id);
      challenges.delete(id);
      const removed = servers.find((entry) => entry.id === id);
      void stop(id);
      save(servers.filter((entry) => entry.id !== id));
      // Its sign-in goes with it: the server forgets it where it offers that, and Secrets either way.
      const signIn = signIns().find((entry) => entry.id === id);
      if (signIn) {
        saveSignIns(signIns().filter((entry) => entry.id !== id));
        const token = access.get(id)?.token;
        access.delete(id);
        await forgetSignIn(signIn, removed?.network ?? "public", token, removed?.name);
      }
      // Its keys go with it, unless another line names them.
      const keys = options.keys;
      if (launched !== undefined) await givenApps.sweep(servers, now());
      if (!removed || !keys) return;
      // A line this build cannot read names none it can be sure of.
      const named = namedRefs([removed]);
      const kept = named && (await keys.programKeys().catch(() => undefined));
      if (kept)
        await forgetKept(
          keys,
          [...named].filter((ref) => kept.includes(ref)),
        );
    },

    prepare: async (id) => {
      const linked = await linkOf(id);
      await refresh(id, linked());
    },

    call: async (id, action, input, caller) => {
      const server = serverOf(id);
      // The service checked the caller's policy; this holds the call to it once more.
      const policy = mcpPolicy(caller);
      if (policyRefusal(server.runs, policy))
        return { text: serverBlockedWords(server.name), refused: "refused" };
      if (action === MCP_READ_RESOURCE) {
        const { uri } = input as { uri: string };
        const linked = await linkOf(id);
        const link = linked();
        try {
          return resourceAnswer(await link.client.readResource({ uri }));
        } catch (error) {
          throw signedOutBy(id, error) ?? error;
        }
      }
      const service = serviceOf(server);
      const tool = offeredTools(server, service).find((entry) => entry.action === action);
      if (!tool) return { text: `${server.name} has no action ${action}.`, refused: "invalid" };
      const facts = serverFacts(server.runs);
      if (facts && toolDenied(policy.deniedMcpTools, facts, tool.tool))
        return { text: toolDeniedWords(server.name, tool.tool), refused: "refused" };
      const slack = service === "slack";
      const waits = slack ? slackWaits : service === "x" ? xWaits : undefined;
      const waiting = waits?.refusal(id, tool.tool);
      if (waiting) return waiting;
      // The service checked this tool's current declaration and either a
      // persistent grant or the captain's once-only choice before reaching it.
      const linked = await linkOf(id);
      const ready = () => {
        const { client, tools } = linked();
        const definition = tools.get(tool.tool);
        if (!definition || !declaresSame(server, serverOf(id), tool.tool))
          throw new McpConnectError(
            // i18n-exempt: words served to the crew, which stay English
            `its ${action} changed as it was called, so nothing ran. Call it again with a reason.`,
          );
        return { client, definition };
      };
      let result: CallToolResult;
      try {
        result = await callListedTool(input as Record<string, unknown>, ready, async () =>
          refresh(id, linked()),
        );
      } catch (thrown) {
        const refusedUnrun = thrown instanceof HeadersRefusedError;
        const error = refusedUnrun ? thrown.cause : thrown;
        // A key the server refused, or one that could not be renewed, never reached the tool.
        const out = signedOutBy(id, error);
        if (out) throw out;
        if (error instanceof McpConnectError) throw error;
        // Slack or X refused the call for its rate: the tool did not run, and waits out its Retry-After.
        const waited =
          waits && SdkHttpError.isInstance(error) && error.status === 429
            ? waits.limited(id, tool.tool)
            : undefined;
        if (waited) return waited;
        // X refused the call because the person's credits ran out: nothing ran.
        if (service === "x" && SdkHttpError.isInstance(error) && error.status === 402)
          return credits.ranOut(id, server.name);
        const why = error instanceof Error ? error.message : String(error);
        if (refusedUnrun)
          // i18n-exempt: words served to the crew, which stay English
          throw new McpConnectError(`it refused the headers, so nothing ran: ${why}`, why);
        // The call left for the server: whether its tool acted is not known.
        throw new IntegrationOutcomeUnknown(why, why);
      }
      // X passes its API's 402 on in the tool's own failed answer.
      return service === "x"
        ? credits.answered(id, server.name, result)
        : toolAnswer(result, tool.tool);
    },

    look: async (id, event, cursor, filter): Promise<IntegrationLook> => {
      const server = serverOf(id);
      if (event === ANSWER_CHANGED)
        return lookAtAction(
          connectionOf(server).events?.find((spec) => spec.name === ANSWER_CHANGED),
          (action, input) => binding.call(id, action, input, { kind: "firstmate" }),
          cursor,
          filter,
        );
      const told = serviceLook(server, id, event, cursor, filter);
      if (told) return told;
      if (event !== MCP_RESOURCE_EVENT || !server.subscribe || server.resources.length === 0)
        throw new McpConnectError(`${server.name} tells of nothing called ${event}.`);
      const linked = await linkOf(id);
      const link = linked();
      await listen(server, link);
      linked();
      const now = `${link.generation}:${link.seq}`;
      if (cursor === null) return { cursor: now, items: [] };
      const [generation, seqText] = cursor.split(":");
      const since = Number(seqText);
      const oldest = link.changes[0]?.seq ?? link.seq + 1;
      if (
        generation !== link.generation ||
        !Number.isInteger(since) ||
        since > link.seq ||
        oldest > since + 1
      )
        return { cursor: now, items: [], resynced: true };
      const titles = new Map(server.resources.map((resource) => [resource.uri, titleOf(resource)]));
      return {
        cursor: now,
        items: link.changes
          .filter((change) => change.seq > since)
          .map((change) => ({
            id: `${link.generation}-${change.seq}`,
            summary: `${titles.get(change.uri) ?? change.uri} changed (${change.uri})`,
          })),
      };
    },

    close: async () => {
      await Promise.all([...links.keys()].map((id) => stop(id)));
    },

    moveKeys: async () => {
      await moveKeys();
      if (launched !== undefined) await givenApps.sweep(servers, now());
    },

    /** The policy changed: a server it now holds stops at once, and every row says where it stands. */
    policyChanged: async () => {
      await Promise.all(
        servers.filter((server) => heldByPolicy(server)).map((server) => stop(server.id)),
      );
      options.changed();
    },
  };
  return binding;
}

/** Where a saved line runs, for its row's line; a line that cannot be read names nowhere. */
function runsAtOf(line: string): Pick<IntegrationConnection, "runsAt"> {
  try {
    const runs = parseRuns(line);
    if (runs.kind === "program") return { runsAt: { kind: "program" } };
    return { runsAt: { kind: "address", host: new URL(runs.url).host } };
  } catch {
    return {};
  }
}

/**
 * The library's verdict on a probe that heard no answer with its own id
 * within `wait`; a later request's timeout carries the 60 s default instead.
 */
function isProbeTimeout(error: unknown, wait: number): boolean {
  if (!SdkError.isInstance(error) || error.code !== SdkErrorCode.RequestTimeout) return false;
  const data = error.data as { timeout?: unknown } | undefined;
  return data?.timeout === wait;
}

/** What a server's 401 said about its sign-in (RFC 9728 §5.1). */
function challengeOf(response: Response): McpChallenge {
  const { resourceMetadataUrl, scope } = extractWWWAuthenticateParams(response);
  return { ...(resourceMetadataUrl ? { resourceMetadataUrl } : {}), ...(scope ? { scope } : {}) };
}

function keptWords(
  { state, why }: { state: UseState; why?: KeyUnavailable },
  name: string,
  keys: IntegrationKeys,
): string {
  switch (state) {
    case "denied":
      return `You did not allow ${name} its keys, so it did not start.`;
    case "cancelled":
      return `${name} did not start: its start was cancelled before it had its keys.`;
    case "expired":
      return `${name} did not start: nobody answered whether it may have its keys.`;
    case "unavailable":
      return keys.shown()
        ? `${name} could not get its keys: ${unavailableWords(why, name, "remove")}`
        : `${name} keeps its keys in Secrets, which this computer does not offer, so it cannot start here.`;
    default:
      return `${name} did not start: a key or your decisions changed while it waited. Try again.`;
  }
}

/**
 * An id for a new server from its name: `mcp-` and the name's words, never
 * one in use or one `claim` refuses.
 */
function freeId(
  name: string,
  servers: readonly McpSavedServer[],
  claim: (id: string) => boolean = () => true,
): string {
  const words =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 36)
      .replace(/-+$/, "") || "server";
  const base = `mcp-${words}`;
  const taken = new Set(servers.map((server) => server.id));
  let id = base;
  for (let count = 2; taken.has(id) || !claim(id); count++) id = `${base}-${count}`;
  return id;
}

const withHeld = (held: HeldReason | undefined) =>
  held === "server-policy" ? { blocked: true as const } : held ? { held } : {};
const withFacts = (mcpServer: McpServerFacts | undefined) => (mcpServer ? { mcpServer } : {});
