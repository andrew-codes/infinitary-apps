import { forgeSignInStateSchema } from "@shared/forges";
import { z } from "zod";
import { readSaved, saveWhile, saveWhole } from "./savedFile";

/**
 * The MCP servers the person added (docs/integrations.md, "Where it
 * lives"): `userData/integrations/mcp.json` (0600 in the integrations'
 * 0700 folder) - each server's name, what it runs, and the tools and
 * resources it listed when it last answered, so its row shows them with no
 * program running - and `NO_RESOURCES_FILE` beside it. The MCP binding
 * writes them, only as the integrations service adds, removes or uses a
 * server.
 */

const MCP_FILE = "mcp.json";
/**
 * The servers that declare resources but list none now (`noResources`), by
 * id: a file of its own, as the sign-ins are, so a build that does not know
 * the mark still reads `mcp.json` whole and keeps every server and its yeses.
 * It is there only while some server carries the mark.
 */
const NO_RESOURCES_FILE = "mcp-no-resources.json";
const noResourcesSchema = z.object({ servers: z.array(z.string().min(1).max(48)) }).strict();
/**
 * The tools each server marks destructive (`destructiveHint`), by server id
 * and the server's own tool name: a file of its own, as `NO_RESOURCES_FILE`
 * is, so a build that does not know the mark still reads `mcp.json` whole.
 * It is there only while some tool carries the mark. A missing or unreadable
 * file marks none until the server's next listing marks them again; every
 * yes binds the mark (`actionSignature`), so a yes kept while it was
 * missing ends when it comes back. While it is missing, a tool no group or
 * action press made known is unmarked and can follow a standing Changes
 * rule (`groupFollows`), so `write` saves it before `mcp.json`. An older
 * build's listing still saves a new tool without its mark, until this
 * build lists the server again.
 */
const DESTRUCTIVE_FILE = "mcp-destructive.json";
const destructiveSchema = z
  .object({
    servers: z.array(
      z.object({ id: z.string().min(1).max(48), tools: z.array(z.string().min(1)) }).strict(),
    ),
  })
  .strict();

const toolSchema = z
  .object({
    /** The server's own name for the tool, which a call sends. */
    tool: z.string().min(1),
    /** The action's name here: the tool's, in lowercase words joined by underscores. */
    action: z.string().min(1).max(48),
    title: z.string().optional(),
    description: z.string().optional(),
    /** The server marked it read-only (`readOnlyHint`): it changes nothing. */
    readOnly: z.boolean(),
    /** Its input as the server declared it. */
    schema: z.record(z.string(), z.unknown()),
  })
  .strict();
export type McpSavedTool = z.infer<typeof toolSchema> & {
  /**
   * The server marked it destructive (`destructiveHint`) and not read-only.
   * Kept in `DESTRUCTIVE_FILE`, never in `mcp.json`.
   */
  destructive?: true;
};

const resourceSchema = z
  .object({ uri: z.string().min(1), name: z.string(), title: z.string().optional() })
  .strict();
export type McpSavedResource = z.infer<typeof resourceSchema>;

const serverSchema = z
  .object({
    id: z.string().min(1).max(48),
    name: z.string().min(1).max(64),
    runs: z.string().min(1).max(2048),
    /** An address's network class, read when it was added and held on every request. */
    network: z.enum(["public", "private", "local"]).optional(),
    health: forgeSignInStateSchema,
    tools: z.array(toolSchema),
    resources: z.array(resourceSchema),
    /** The server tells when a resource changes (`resources.subscribe`). */
    subscribe: z.boolean(),
  })
  .strict();
export type McpSavedServer = Omit<z.infer<typeof serverSchema>, "tools"> & {
  tools: McpSavedTool[];
  /**
   * The server declares resources but lists none now, so its read of a
   * resource stays; absent whenever it lists one or declares none. Kept in
   * `NO_RESOURCES_FILE`, never in `mcp.json`.
   */
  noResources?: true;
};

const fileSchema = z.object({ servers: z.array(serverSchema) }).strict();

export class McpServerStore {
  constructor(readonly root: string) {}

  /**
   * Every server, none when there is no file yet, or undefined, with a
   * warning, when the file is there but cannot be read whole - damaged, or
   * written by a build that saves what this one does not know - so nothing
   * is decided from what it seems not to hold.
   */
  read(): McpSavedServer[] | undefined {
    let raw: string;
    try {
      raw = readSaved(this.root, MCP_FILE);
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "ENOENT" ? [] : undefined;
    }
    let servers: McpSavedServer[];
    try {
      servers = fileSchema.parse(JSON.parse(raw)).servers;
    } catch {
      console.warn("[integrations] the MCP servers file could not be read; showing none");
      return undefined;
    }
    const marked = this.readNoResources();
    const destructive = this.readDestructive();
    return servers.map((server) => {
      const tools = destructive.get(server.id);
      const read = tools
        ? {
            ...server,
            tools: server.tools.map((tool) =>
              tools.has(tool.tool) ? { ...tool, destructive: true as const } : tool,
            ),
          }
        : server;
      return marked.has(server.id) ? { ...read, noResources: true } : read;
    });
  }

  /**
   * A missing or unreadable mark file marks none: such a server then lacks
   * its read of a resource until its next listing, which marks it again;
   * reconciling forgets that action's Always allow, and its next read asks
   * once.
   */
  private readNoResources(): Set<string> {
    try {
      const raw = readSaved(this.root, NO_RESOURCES_FILE);
      return new Set(noResourcesSchema.parse(JSON.parse(raw)).servers);
    } catch {
      return new Set();
    }
  }

  /** Each server's destructive tools by its own names; a missing or unreadable file marks none. */
  private readDestructive(): Map<string, Set<string>> {
    try {
      const raw = readSaved(this.root, DESTRUCTIVE_FILE);
      return new Map(
        destructiveSchema
          .parse(JSON.parse(raw))
          .servers.map((server) => [server.id, new Set(server.tools)]),
      );
    } catch {
      return new Map();
    }
  }

  /**
   * Write the destructive mark file, then `mcp.json` whole, then the
   * no-resources mark file (or remove each mark file when nothing is
   * marked), each never readable by anyone else even mid-write. They are not
   * written as one: a stop between them leaves an earlier file, which the
   * next listing writes again. The destructive marks go first, so a stop
   * leaves a newly listed destructive tool marked, asking, never following
   * a group's standing rule unmarked.
   */
  write(servers: readonly McpSavedServer[]): void {
    const marked = servers.filter((server) => server.noResources).map((server) => server.id);
    const destructive = servers.flatMap((server) => {
      const tools = server.tools.filter((tool) => tool.destructive).map((tool) => tool.tool);
      return tools.length > 0 ? [{ id: server.id, tools }] : [];
    });
    const kept = servers.map(({ noResources: _mark, ...server }) => ({
      ...server,
      tools: server.tools.map(({ destructive: _destructive, ...tool }) => tool),
    }));
    saveWhile(destructive.length > 0, this.root, DESTRUCTIVE_FILE, { servers: destructive });
    saveWhole(this.root, MCP_FILE, { servers: kept });
    saveWhile(marked.length > 0, this.root, NO_RESOURCES_FILE, { servers: marked });
  }
}

/**
 * The sign-ins of servers that ask for one (docs/integrations.md, "MCP
 * servers that sign in"): one file beside `mcp.json`, `mcp-sign-ins.json`
 * (0600), by server id - where the server's sign-in lives, the client it
 * registered there, and which Secrets entries keep its keys. No key is
 * here: the lasting key, and a client's own key where the sign-in gave
 * one, live in Secrets, and the access key only in the app's memory. It is
 * a file of its own so a build without sign-ins still reads `mcp.json` and
 * lists the server. The MCP binding is its one writer.
 */

const SIGN_INS_FILE = "mcp-sign-ins.json";
/**
 * The sign-ins made with an app the person registered (`ownApp`), by server
 * id: a file of its own, as `NO_RESOURCES_FILE` is, so a build that does not
 * know the mark still reads `SIGN_INS_FILE` whole and renews every sign-in.
 * A missing or unreadable mark file marks none, and Sign in again then looks
 * for an app the server registers itself.
 */
const OWN_APPS_FILE = "mcp-sign-in-apps.json";
const markedSchema = z.object({ servers: z.array(z.string().min(1).max(48)) }).strict();
/**
 * The sign-ins whose app's secret is kept as itself, by server id, where one
 * shown with HTTP Basic was otherwise kept encoded with its id: a file of its
 * own, as `OWN_APPS_FILE` is. A build that does not know it sends such a
 * secret unencoded, is refused, and asks for the sign-in again.
 */
const RAW_KEYS_FILE = "mcp-sign-in-raw-keys.json";
/**
 * Who each sign-in is at its service, by server id, where the binding knows
 * how to ask (X's @handle): a file of its own, as `OWN_APPS_FILE` is, so a
 * build that does not know it still reads `SIGN_INS_FILE` whole. A missing
 * or unreadable file names nobody, and the row shows no account.
 */
const ACCOUNTS_FILE = "mcp-sign-in-accounts.json";
const accountsSchema = z
  .object({
    accounts: z.array(
      z.object({ id: z.string().min(1).max(48), account: z.string().min(1).max(100) }).strict(),
    ),
  })
  .strict();

/**
 * The longest scope this file keeps. An older build rejects the whole file
 * when a scope is longer, so this build never writes one past it, and a
 * longer scope already in the file is left out on read rather than failing
 * the record.
 */
const SCOPE_MAX = 2048;

const signInSchema = z
  .object({
    /** The server's id in `mcp.json`. */
    id: z.string().min(1).max(48),
    /** The sign-in's own address (its issuer), from the server's documents. */
    issuer: z.string().min(1).max(2048),
    /** What the keys are for (RFC 8707), when the server named it. */
    resource: z.string().min(1).max(2048).optional(),
    /** Where a key is renewed. */
    token: z.string().min(1).max(2048),
    /** Where a key is revoked, when the sign-in offers it. */
    revoke: z.string().min(1).max(2048).optional(),
    /** The client Infinitary registered there for this sign-in. */
    clientId: z.string().min(1).max(1024),
    /** How the client shows itself when it renews: by its id alone, or with its own key. */
    clientAuth: z.enum(["none", "client_secret_post", "client_secret_basic"]),
    /** The Secrets reference of the client's own key, when it has one. */
    clientKey: z.string().min(1).max(64).optional(),
    /** The Secrets reference of the lasting key; none when the sign-in gave none. */
    key: z.string().min(1).max(64).optional(),
    scope: z.string().max(SCOPE_MAX).optional(),
    signedInAt: z.number(),
  })
  .strict();
export type McpSavedSignIn = z.infer<typeof signInSchema> & {
  /**
   * Made with an app the person registered there, whose id is `clientId`
   * and whose secret, if any, is `clientKey`: Sign in again uses it again.
   * Kept in `OWN_APPS_FILE`, never in `SIGN_INS_FILE`.
   */
  ownApp?: true;
  /** `clientKey` keeps the app's secret itself (`RAW_KEYS_FILE`), so the kept secret it came from can replace it. */
  rawKey?: true;
  /**
   * Who signed in, as the service names them (X's @handle), read once at
   * the sign-in. Kept in `ACCOUNTS_FILE`, never in `SIGN_INS_FILE`.
   */
  account?: string;
};

const UNREADABLE = "[integrations] the MCP sign-ins file could not be read; using none";

function withoutOverlongScope(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  if (typeof record.scope !== "string" || record.scope.length <= SCOPE_MAX) return value;
  const { scope: _over, ...rest } = record;
  return rest;
}

function storedSignIn(signIn: z.infer<typeof signInSchema>): z.infer<typeof signInSchema> {
  if (signIn.scope === undefined || signIn.scope.length <= SCOPE_MAX) return signIn;
  const { scope: _over, ...rest } = signIn;
  return rest;
}

function skippedId(value: unknown): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const id = (value as { id?: unknown }).id;
  // i18n-exempt: part of a log line, never shown to a person
  return typeof id === "string" && id.length > 0 && id.length <= 48 ? ` for ${id}` : "";
}

export class McpSignInStore {
  /**
   * Records this build does not understand (a key it does not know), kept
   * to write back unchanged. A file of only such records is not read as
   * empty, so a newer build's sign-ins are not replaced for seeming absent.
   */
  private unread: unknown[] = [];

  constructor(readonly root: string) {}

  /**
   * Every sign-in this build can use, none when there is no file yet, or
   * undefined, with a warning, when the file is not a list of sign-ins.
   * One record that does not fit costs only that server; a scope longer
   * than `SCOPE_MAX` is left out and the record is kept.
   */
  read(): McpSavedSignIn[] | undefined {
    this.unread = [];
    let raw: string;
    try {
      raw = readSaved(this.root, SIGN_INS_FILE);
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === "ENOENT" ? [] : undefined;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      console.warn(UNREADABLE);
      return undefined;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      console.warn(UNREADABLE);
      return undefined;
    }
    const file = parsed as Record<string, unknown>;
    if (Object.keys(file).some((key) => key !== "signIns") || !Array.isArray(file.signIns)) {
      console.warn(UNREADABLE);
      return undefined;
    }
    const kept: McpSavedSignIn[] = [];
    for (const item of file.signIns) {
      const result = signInSchema.safeParse(withoutOverlongScope(item));
      if (result.success) {
        kept.push(result.data);
        continue;
      }
      // A key this build does not know: leave the record for a newer build.
      if (result.error.issues.some((issue) => issue.code === "unrecognized_keys"))
        this.unread.push(item);
      else
        console.warn(
          `[integrations] one MCP sign-in${skippedId(item)} could not be read; that server alone has no sign-in`,
        );
    }
    if (kept.length === 0 && this.unread.length > 0) {
      console.warn(UNREADABLE);
      return undefined;
    }
    const marked = this.readMarked(OWN_APPS_FILE);
    const rawKeys = this.readMarked(RAW_KEYS_FILE);
    const accounts = this.readAccounts();
    return kept.map((signIn) => {
      const account = accounts.get(signIn.id);
      return {
        ...signIn,
        ...(marked.has(signIn.id) ? { ownApp: true as const } : {}),
        ...(rawKeys.has(signIn.id) ? { rawKey: true as const } : {}),
        ...(account ? { account } : {}),
      };
    });
  }

  private readAccounts(): Map<string, string> {
    try {
      const raw = readSaved(this.root, ACCOUNTS_FILE);
      return new Map(
        accountsSchema.parse(JSON.parse(raw)).accounts.map((entry) => [entry.id, entry.account]),
      );
    } catch {
      return new Map();
    }
  }

  private readMarked(file: string): Set<string> {
    try {
      const raw = readSaved(this.root, file);
      return new Set(markedSchema.parse(JSON.parse(raw)).servers);
    } catch {
      return new Set();
    }
  }

  /**
   * The sign-ins first, then the mark file (or its removal when none is
   * marked), as `McpServerStore.write` does: a stop between them leaves the
   * earlier mark file, which the next write replaces.
   */
  write(signIns: readonly McpSavedSignIn[]): void {
    const accounts = signIns.flatMap((signIn) =>
      signIn.account ? [{ id: signIn.id, account: signIn.account }] : [],
    );
    saveWhole(this.root, SIGN_INS_FILE, {
      signIns: [
        ...signIns.map(({ ownApp: _mark, rawKey: _raw, account: _account, ...signIn }) =>
          storedSignIn(signIn),
        ),
        ...this.unread,
      ],
    });
    for (const [file, marked] of [
      [OWN_APPS_FILE, signIns.filter((signIn) => signIn.ownApp)],
      [RAW_KEYS_FILE, signIns.filter((signIn) => signIn.rawKey)],
    ] as const)
      saveWhile(marked.length > 0, this.root, file, { servers: marked.map((signIn) => signIn.id) });
    saveWhile(accounts.length > 0, this.root, ACCOUNTS_FILE, { accounts });
  }
}
