import { randomUUID } from "node:crypto";
import {
  type AuthProvider,
  type Client,
  SdkHttpError,
  UnauthorizedError,
} from "@modelcontextprotocol/client";
import * as m from "@shared/i18n/messages.generated";
import { INTEGRATION_KIND_NAMES, mcpOwnAppReturn } from "@shared/integrations";
import { isSlackAddress, SLACK_USER_SCOPES } from "@shared/slack";
import { isXAddress, X_SCOPES } from "@shared/x";
import { type HttpCredential, httpSecretBroker } from "../../../secrets/httpBroker";
import type { IntegrationSignInHandle } from "../../binding";
import type { IntegrationKeys } from "../../secrets";
import { givenSignIn, McpGivenApps } from "./givenApps";
import { guardedSignInFetch } from "./guardedFetch";
import type { McpIntegrationOptions } from "./mcpIntegrationOptions";
import { McpConnectError, McpSignedOutError, unavailableWords } from "./mcpRefusals";
import { addClient, exchangeForm, keptAppSignIn, ownAppOf } from "./ownApp";
import { parseRuns } from "./runs";
import {
  expiryOf,
  type McpChallenge,
  McpSignInError,
  SIGN_IN_REQUEST_MS,
  signInToServer,
} from "./signIn";
import { type McpSavedServer, type McpSavedSignIn, McpSignInStore } from "./store";
import { xAccountOf } from "./xRow";

/** The broker that renews and revokes a server's sign-in, registered once with Secrets. */
const SIGN_IN_BROKER = "mcp-sign-in";
/** An access key this close to running out is renewed before a request. */
const RENEW_EARLY_MS = 30_000;

/** One attempt's sign-in, made in the browser and not saved yet, with its access key. */
export type PendingSignIn = { record: McpSavedSignIn; token: string };

export function isAddress(line: string): boolean {
  try {
    return parseRuns(line).kind === "address";
  } catch {
    return false;
  }
}

type SignInWays = {
  servers: () => readonly McpSavedServer[];
  nameOf: (id: string) => string;
  networkOf: (id: string) => NonNullable<McpSavedServer["network"]>;
  setHealth: (id: string, health: McpSavedServer["health"]) => void;
  reachOf: (address: string) => string;
  restrict: () => boolean;
  now: () => number;
  ownAppPort: number;
};

/**
 * The sign-ins of the servers at an address (docs/integrations.md, "MCP
 * servers that sign in"): the saved list, whose only writer this is, each
 * server's access key, in the app's memory alone, and the broker that renews,
 * trades and revokes the keys Secrets keeps for them.
 */
export function mcpSignIns(
  options: Pick<McpIntegrationOptions, "root" | "keys" | "open" | "resolve">,
  { servers, nameOf, networkOf, setHealth, reachOf, restrict, now, ownAppPort }: SignInWays,
) {
  const signInStore = new McpSignInStore(options.root);
  // Undefined when the file is there but not a list of sign-ins: then no
  // sign-in is forgotten for seeming to have no server, and a later save
  // leaves that file as it is.
  const launchedSignIns = signInStore.read();
  let signIns = launchedSignIns ?? [];
  let leftUnreadable = false;
  const givenApps = new McpGivenApps(options.root, () => options.keys);
  /** A sign-in just made, before its server is saved or it replaces the one before it. */
  const pendingSignIns = new Map<string, McpSavedSignIn>();
  /** Each signed-in server's access key, in the app's memory only. */
  const access = new Map<string, { token: string; expiresAt?: number }>();
  const renewing = new Map<string, Promise<void>>();
  /**
   * Sign-ins just removed or replaced, whose lasting key the broker revokes
   * once more, with the network class their server was added under.
   */
  const forgetting = new Map<
    string,
    { signIn: McpSavedSignIn; name: string; network: NonNullable<McpSavedServer["network"]> }
  >();
  /**
   * Sign-ins again with the person's own app whose code the broker trades
   * for keys, adding the app's secret kept in Secrets: the sign-in it
   * replaces, and the token address the server's documents name now.
   */
  const exchanging = new Map<string, { signIn: McpSavedSignIn; token: string }>();
  /** The network class each sign-in address the broker sends to was reached under. */
  const brokerNetworks = new Map<string, NonNullable<McpSavedServer["network"]>>();

  const saveSignIns = (next: McpSavedSignIn[]) => {
    signIns = next;
    if (launchedSignIns !== undefined) {
      signInStore.write(signIns);
      givenApps.signedIn(signIns);
      return;
    }
    // A sign-in made this run stays in memory. Writing it would replace
    // every record the file held and this start could not see.
    if (!leftUnreadable) {
      leftUnreadable = true;
      console.warn("[integrations] the MCP sign-ins file could not be read; leaving it as it is");
    }
  };
  const signInOf = (id: string): McpSavedSignIn | undefined =>
    pendingSignIns.get(id) ?? signIns.find((entry) => entry.id === id);

  /**
   * The sign-in ended, or a web server never signed in to asked for one:
   * the row says so, and every request refuses until the person signs in.
   */
  const signedOut = (id: string): McpSignedOutError => {
    access.delete(id);
    setHealth(id, "needs_reauth");
    return new McpSignedOutError(
      signInOf(id)
        ? `${nameOf(id)} is signed out. Sign in again in Settings → Integrations.`
        : `${nameOf(id)} asks for a sign-in. Sign in to it in Settings → Integrations.`,
    );
  };

  /** A saved web server that has not signed in: one whose request is refused for want of a key asks for a sign-in (#1613). */
  const signsInFirst = (id: string): boolean => {
    const server = servers().find((entry) => entry.id === id);
    return server !== undefined && !signInOf(id) && isAddress(server.runs);
  };

  /**
   * A 401 that ends a request: from a signed-in server even with a key
   * just renewed, or from a saved web server that has no sign-in. Either
   * way the request never reached the tool.
   */
  const signedOutBy = (id: string, error: unknown): McpSignedOutError | undefined => {
    if (error instanceof McpSignedOutError) return error;
    if (!signInOf(id) && !signsInFirst(id)) return undefined;
    if (
      error instanceof UnauthorizedError ||
      (SdkHttpError.isInstance(error) && error.status === 401)
    )
      return signedOut(id);
    return undefined;
  };

  /** Two servers sending to one sign-in address under different classes: the strictest. */
  const sendsUnder = (url: string, network: NonNullable<McpSavedServer["network"]>) => {
    const href = new URL(url).href;
    const sent = brokerNetworks.get(href);
    brokerNetworks.set(href, sent && sent !== network ? "public" : network);
  };

  let signInRegistered = false;
  /**
   * The sign-in broker: a server's lasting key, in the renewal's
   * refresh_token field or the revocation's token field, sent to the token
   * or revocation address its sign-in named and nowhere else, with the
   * client's own key where the sign-in gave one; and, signing in again with
   * the person's own app, that app's kept secret added to the code's trade
   * for keys, sent only to the token address saved with the sign-in.
   * Signing in to the server in Settings is the consent, so it declares the
   * app's own sign-in and Secrets runs each renewal, each such trade and the
   * revoke at removal without asking (docs/secrets.md, "App sign-ins").
   */
  const registerSignIn = (keys: IntegrationKeys) => {
    if (signInRegistered) return;
    signInRegistered = true;
    keys.registerBroker(
      httpSecretBroker({
        id: SIGN_IN_BROKER,
        label: `${INTEGRATION_KIND_NAMES.mcp} sign-in`,
        signIn: true,
        resolve: (input) => {
          if (!input || typeof input !== "object" || Array.isArray(input)) return undefined;
          const { server: id, op } = input;
          if (typeof id !== "string") return undefined;
          if (op === "exchange") return exchangeRequest(id, input.form);
          if (op !== "renew" && op !== "revoke") return undefined;
          // Only a sign-in this binding holds; never a reference a caller made up.
          const held = forgetting.get(id);
          const signIn = op === "renew" ? signInOf(id) : held?.signIn;
          const url = op === "renew" ? signIn?.token : signIn?.revoke;
          if (!signIn?.key || !url) return undefined;
          const name = op === "renew" ? nameOf(id) : (held?.name ?? nameOf(id));
          const form: Record<string, string> =
            op === "renew"
              ? {
                  grant_type: "refresh_token",
                  ...(signIn.resource ? { resource: signIn.resource } : {}),
                }
              : { token_type_hint: "refresh_token" };
          const credentials: Record<string, HttpCredential> = {
            refresh: {
              ref: signIn.key,
              delivery: { kind: "form", name: op === "renew" ? "refresh_token" : "token" },
            },
          };
          addClient(signIn, form, credentials);
          const network = op === "renew" ? networkOf(id) : (held?.network ?? "public");
          sendsUnder(url, network);
          return {
            url,
            method: "POST",
            headers: { accept: "application/json" },
            form,
            credentials,
            operation:
              op === "renew"
                ? m.integrationsMcpRenewOperation({ name })
                : m.integrationsMcpRevokeOperation({ name }),
            read: false,
            result:
              op === "renew"
                ? m.integrationsMcpRenewResult({ name })
                : m.integrationsMcpRevokeResult(),
          };
        },
        send: (url, init) =>
          guardedSignInFetch(
            brokerNetworks.get(url) ?? "public",
            options.resolve,
            restrict(),
          )(url, {
            ...init,
            signal: AbortSignal.timeout(SIGN_IN_REQUEST_MS),
          }),
      }),
    );
  };

  /**
   * The code a sign-in again with the person's own app brought back, traded
   * for keys with the app's secret from Secrets: only for a sign-in again
   * this binding is making, only the fields such a trade sends, only back to
   * its own return address, and only at the token address saved with the
   * sign-in it replaces, whatever the server's documents name now.
   */
  const exchangeRequest = (id: string, sent: unknown) => {
    const held = exchanging.get(id);
    const form = held && exchangeForm(sent, held.signIn, mcpOwnAppReturn(ownAppPort), held.token);
    if (!held || !form) return undefined;
    const credentials: Record<string, HttpCredential> = {};
    addClient(held.signIn, form, credentials);
    const name = nameOf(id);
    sendsUnder(held.token, networkOf(id));
    return {
      url: held.token,
      method: "POST",
      headers: { accept: "application/json" },
      form,
      credentials,
      operation: m.integrationsMcpSignInOperation({ name }),
      read: false,
      result: m.integrationsMcpSignInResult({ name }),
    };
  };

  /**
   * A sign-in again with the person's own app: its code traded for keys
   * through Secrets, which adds the app's secret the person gave at first.
   */
  const exchangeKept = async (
    id: string,
    name: string,
    held: { signIn: McpSavedSignIn; token: string },
    form: URLSearchParams,
  ): Promise<Response> => {
    const keys = options.keys;
    if (!keys?.shown())
      throw new McpSignInError(
        `${name} keeps its app's secret in Secrets, which this computer does not offer.`,
      );
    registerSignIn(keys);
    exchanging.set(id, held);
    try {
      const used = await keys.use({
        id: randomUUID(),
        reason: m.integrationsMcpSignInReason({ name }),
        broker: SIGN_IN_BROKER,
        input: { server: id, op: "exchange", form: Object.fromEntries(form) },
      });
      if (used.state === "completed" && used.result instanceof Response) return used.result;
      throw new McpSignInError(
        used.state === "unavailable"
          ? `${name} could not finish its sign-in: ${unavailableWords(used.why, name, "sign-in")}`
          : `${name} could not finish its sign-in with your app's secret.`,
      );
    } finally {
      if (exchanging.get(id) === held) exchanging.delete(id);
    }
  };

  /** Trade a server's lasting key for a new access key, inside Secrets; one renewal at a time. */
  const renew = (id: string): Promise<void> => {
    const running = renewing.get(id);
    if (running) return running;
    const made = (async () => {
      const signIn = signInOf(id);
      const name = nameOf(id);
      if (!signIn?.key) throw signedOut(id);
      const keys = options.keys;
      if (!keys?.shown())
        throw new McpConnectError(
          `${name} keeps its sign-in in Secrets, which this computer does not offer, so it cannot connect here.`,
        );
      registerSignIn(keys);
      const used = await keys.use({
        id: randomUUID(),
        reason: m.integrationsMcpRenewReason({ name }),
        broker: SIGN_IN_BROKER,
        input: { server: id, op: "renew" },
      });
      if (used.state === "unavailable") {
        setHealth(id, "unavailable");
        throw new McpConnectError(
          `${name} could not renew its sign-in: ${unavailableWords(used.why, name, "sign-in")}`,
        );
      }
      const response = used.state === "completed" ? used.result : undefined;
      if (!(response instanceof Response)) {
        setHealth(id, "unavailable");
        throw new McpConnectError(`Could not reach ${name}'s sign-in to renew it.`);
      }
      const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      const token =
        typeof body.access_token === "string" && body.access_token ? body.access_token : undefined;
      if (!response.ok || !token) {
        // The sign-in refused the lasting key or the client itself: signed out there, or revoked.
        if (response.status === 400 || response.status === 401) throw signedOut(id);
        setHealth(id, "unavailable");
        throw new McpConnectError(`${name}'s sign-in did not renew (status ${response.status}).`);
      }
      const expiresAt = expiryOf(body.expires_in, now());
      access.set(id, { token, ...(expiresAt !== undefined ? { expiresAt } : {}) });
      // A new lasting key replaces the old one in place, under its reference.
      if (typeof body.refresh_token === "string" && body.refresh_token)
        await keys.keepHidden({
          ref: signIn.key,
          label: `${name} sign-in`,
          value: Buffer.from(body.refresh_token, "utf8"),
        });
    })().finally(() => {
      renewing.delete(id);
    });
    renewing.set(id, made);
    return made;
  };

  /**
   * The key a signed-in server's requests carry: renewed before it runs
   * out, and once more when the server refuses it; a refusal after that is
   * the transport's, which `signedOutBy` reads as signed out.
   */
  const authOf = (id: string): AuthProvider => ({
    token: async () => {
      const held = access.get(id);
      if (!held || (held.expiresAt !== undefined && held.expiresAt - now() < RENEW_EARLY_MS))
        await renew(id);
      return access.get(id)?.token;
    },
    onUnauthorized: async () => {
      access.delete(id);
      await renew(id);
    },
  });

  /**
   * Tell the server's sign-in to forget a sign-in, as far as it offers and
   * can be reached, then forget its keys here either way. An access key
   * still in memory is revoked by itself; the lasting key through Secrets.
   */
  const forgetSignIn = async (
    signIn: McpSavedSignIn,
    network: NonNullable<McpSavedServer["network"]>,
    token: string | undefined,
    name = nameOf(signIn.id),
  ) => {
    const keys = options.keys;
    if (signIn.revoke) {
      if (token && signIn.clientAuth === "none")
        await guardedSignInFetch(
          network,
          options.resolve,
          restrict(),
        )(signIn.revoke, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            token,
            token_type_hint: "access_token",
            client_id: signIn.clientId,
          }).toString(),
          signal: AbortSignal.timeout(SIGN_IN_REQUEST_MS),
        }).catch(() => undefined);
      if (signIn.key && keys?.shown()) {
        registerSignIn(keys);
        forgetting.set(signIn.id, { signIn, name, network });
        await keys
          .use({
            id: randomUUID(),
            reason: m.integrationsMcpRevokeReason({ name }),
            broker: SIGN_IN_BROKER,
            input: { server: signIn.id, op: "revoke" },
          })
          .catch(() => undefined);
        forgetting.delete(signIn.id);
      }
    }
    if (keys)
      for (const ref of [signIn.key, signIn.clientKey])
        if (ref && !stillNamed(ref)) await keys.forgetHidden(ref).catch(() => false);
  };

  /**
   * A Secrets entry a kept or pending sign-in still names, such as the
   * person's own app's secret, which a sign-in again shares with the one
   * it replaces.
   */
  const stillNamed = (ref: string) =>
    givenApps.names(ref) ||
    [...signIns, ...pendingSignIns.values()].some(
      (entry) => entry.key === ref || entry.clientKey === ref,
    );

  /** Who a sign-in at X's address is, read once as it is made, kept as the row's account. */
  const noteWho = async (id: string, url: string, link: { client: Client }) => {
    const pending = pendingSignIns.get(id);
    if (!pending || !isXAddress(url)) return;
    const account = await xAccountOf(link.client);
    // In place: the attempt that made this record tells it from a later one by identity (`dropPending`).
    if (account && pendingSignIns.get(id) === pending) pending.account = account;
  };

  /** Another row's kept app, which only a server at the same address may use again. */
  const keptAppAt = (from: string, url: string): McpSavedSignIn => {
    const signIn = keptAppSignIn(from, url, signIns, servers());
    if (signIn) return signIn;
    throw new McpConnectError(
      "That app is not kept here for this server. Paste the app's Client ID instead.",
    );
  };

  /**
   * Sign in to the server saved at `url` in the person's browser, keep its keys -
   * the lasting key and any client key in Secrets, the access key in
   * memory - and hold the sign-in as pending under `id` until it is saved.
   * It answers this attempt's own sign-in, which `dropPending` undoes.
   */
  const signInFor = async (
    id: string,
    name: string,
    url: string,
    network: NonNullable<McpSavedServer["network"]>,
    challenge: McpChallenge,
    handle: IntegrationSignInHandle,
    /** The sign-in with the person's own app this one replaces, whose app it uses again. */
    earlier?: McpSavedSignIn,
  ): Promise<PendingSignIn> => {
    const open = options.open;
    const keys = options.keys;
    if (!open || !keys?.shown())
      throw new McpConnectError(
        `${name} asks for a sign-in, which Infinitary keeps in Secrets. Secrets is not offered on this computer.`,
      );
    const choice = handle.app;
    // Another row's app, used again for a second account: only one this
    // binding keeps for a server at the same address, whose saved token
    // address alone then receives the app's secret (`exchangeRequest`).
    const reused = choice && "keptFrom" in choice ? keptAppAt(choice.keptFrom, url) : undefined;
    const given = choice
      ? undefined
      : givenApps.of(
          servers().some((entry) => entry.id === id) ? id : undefined,
          new URL(url).href,
        );
    const again =
      reused ?? (given ? givenSignIn(id, given) : earlier?.ownApp ? earlier : undefined);
    const app = ownAppOf(
      choice && "clientId" in choice ? choice : undefined,
      again,
      (signIn, token, form) => exchangeKept(id, name, { signIn, token }, form),
    );
    const issued = await signInToServer({
      name,
      server: reachOf(url),
      network,
      challenge,
      signal: handle.signal,
      now,
      ...(options.resolve ? { resolve: options.resolve } : {}),
      restrictLoopback: restrict(),
      ...(app ? { app } : {}),
      appPort: ownAppPort,
      ...(isSlackAddress(url)
        ? { declared: SLACK_USER_SCOPES }
        : isXAddress(url)
          ? { declared: X_SCOPES }
          : {}),
      open: async (page, to, tokenHost) => {
        await open(page, to);
        handle.opened({ page, ...(tokenHost ? { tokenHost } : {}), again: () => open(page, to) });
      },
    });
    const kept: string[] = [];
    const keep = async (label: string, value: string) => {
      const ref = await keys.keepHidden({ label, value: Buffer.from(value, "utf8") });
      if (ref) kept.push(ref);
      return ref;
    };
    const key = issued.refreshToken
      ? await keep(`${name} sign-in`, issued.refreshToken)
      : undefined;
    const clientKey = issued.clientSecret
      ? await keep(
          `${name} sign-in app`,
          issued.facts.clientAuth === "client_secret_basic"
            ? Buffer.from(`${issued.facts.clientId}:${issued.clientSecret}`, "utf8").toString(
                "base64",
              )
            : issued.clientSecret,
        )
      : undefined;
    // A sign-in again with the person's app shares its secret's entry with the one it replaces.
    const appKey = app?.kept ? again?.clientKey : clientKey;
    const record: McpSavedSignIn = {
      id,
      ...issued.facts,
      ...(appKey ? { clientKey: appKey } : {}),
      ...(key ? { key } : {}),
      signedInAt: now(),
      ...(app ? { ownApp: true as const } : {}),
      ...(app?.kept && again?.rawKey ? { rawKey: true as const } : {}),
    };
    if ((issued.refreshToken && !key) || (issued.clientSecret && !clientKey)) {
      for (const ref of kept) await keys.forgetHidden(ref).catch(() => false);
      await forgetSignIn(
        { ...record, key: undefined, clientKey: undefined },
        network,
        issued.accessToken,
      );
      throw new McpConnectError(
        "Infinitary keeps a server's sign-in in Secrets, which is locked, not set up or cannot open now. Unlock or set it up in Settings → Secrets.",
      );
    }
    // An attempt whose wait ended while it kept its keys never takes the
    // pending sign-in a later attempt for the same server may hold by now.
    if (handle.signal.aborted) {
      await forgetSignIn(record, network, issued.accessToken);
      handle.signal.throwIfAborted();
    }
    pendingSignIns.set(id, record);
    access.set(id, {
      token: issued.accessToken,
      ...(issued.expiresAt !== undefined ? { expiresAt: issued.expiresAt } : {}),
    });
    return { record, token: issued.accessToken };
  };

  /**
   * An attempt's sign-in that did not lead to a working server: the server
   * forgets it too. A later attempt for the same server (Sign in again
   * pressed twice) may hold `id`'s pending sign-in and access key by now,
   * so only this attempt's own are let go.
   */
  const dropPending = async (
    id: string,
    network: NonNullable<McpSavedServer["network"]>,
    mine: PendingSignIn | undefined,
  ) => {
    if (!mine || signIns.includes(mine.record)) return;
    if (pendingSignIns.get(id) === mine.record) pendingSignIns.delete(id);
    if (access.get(id)?.token === mine.token) access.delete(id);
    await forgetSignIn(mine.record, network, mine.token);
  };

  return {
    signIns: (): readonly McpSavedSignIn[] => signIns,
    signInsReadWhole: launchedSignIns !== undefined,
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
  };
}
