import { randomUUID } from "node:crypto";
import * as m from "@shared/i18n/messages.generated";
import {
  GOOGLE_DATA_KEPT,
  INTEGRATION_KIND_NAMES,
  type IntegrationClientView,
} from "@shared/integrations";
import type { McpPolicy } from "@shared/mcpPolicy";
import { GOOGLE_DATA_FENCE } from "@shared/outsideData";
import { httpSecretBroker } from "../../../secrets/httpBroker";
import type {
  IntegrationBinding,
  IntegrationCaller,
  IntegrationKeyField,
  IntegrationSignInTarget,
} from "../../binding";
import { type IntegrationKeys, REDACTED } from "../../secrets";
import type { GoogleClient, GoogleEndpoints } from "./client";
import { isGoogleClientId, readGoogleClientFile } from "./clientFile";
import {
  CLIENT_REFUSALS,
  errorOf,
  GOOGLE_BROKER,
  type GoogleAccount,
  type GoogleOtherSignIn,
  type GoogleOwnClient,
  type GoogleShared,
  googleAccount,
  KEY_LABEL,
  NO_SECRETS,
  type RenewingClient,
  SECRETS_LOCKED,
} from "./googleAccount";
import {
  GOOGLE_REQUEST_TIMEOUT_MS,
  type GoogleTokenExchange,
  type LoopbackSignInOptions,
} from "./signIn";
import {
  GOOGLE_FIRST_ID,
  type GoogleAccountFolder,
  type GoogleClientRecord,
  GoogleSignInStore,
  googleAccountFolders,
  googleAccountId,
  googleSlotFolder,
  newGoogleSlot,
  removeGoogleSlot,
} from "./store";

export { GOOGLE_SIGN_IN_PROBE_WAIT_MS, type GoogleOwnClient } from "./googleAccount";

/**
 * Google as an integration (docs/integrations.md, "Google"): one row for
 * each Google account the person connects, each signing in once, in the
 * person's own browser, for every permission Gmail, Calendar and Drive need
 * (Drive's also reaches Docs and Sheets) (the captain's q8 on INF-775), as
 * that account's own Google client, kept from the file Google gives for it
 * (INF-5549's plan, pieces 2 and 3). Each account repeats the client setup,
 * since a client in Google's Personal mode serves only the account that
 * made it (the plan for several accounts, INF-14501). A new sign-in takes
 * only an own client, unless the run names a client of its own for
 * development or tests (`googleSetup`); a sign-in made with Infinitary's
 * retired client has no client to renew it, so it reads as needing a
 * sign-in, which asks for an own client first.
 *
 * Each account is a `googleAccount` over its own folder: the first keeps
 * the files every earlier build read, and each further one its own folder
 * beside them (`googleAccountFolders`). An own client's secret is a hidden
 * Secrets entry the one renewal broker below adds to the code exchange and
 * every renewal, so it never reaches this code either. Each lasting key
 * lives in Secrets as a hidden entry used only through that broker
 * (INF-785): each renewal is a brokered use, and the captain's one saved
 * decision on the first covers every later one. The broker renews a key
 * only as the account whose sign-in names it, with that account's own
 * client. The row has no key fields, since nothing about it is pasted.
 *
 * Health is the forge sign-in's words: `needs_reauth` only from proof - Google
 * refused the lasting key or the account's own client, or the sign-in was
 * made with a client the account no longer keeps - and `unavailable` when
 * Google could not be reached or failed. A key refused again just after a
 * real renewal is not the sign-in's fault: Google asks an AI-powered agent
 * to use a client marked for one, so that refusal is read as the missing
 * mark, the sign-in stays and the row says what to tick (`client().mcp`), as
 * it does for a service whose MCP server is off.
 * When Google asks a service to slow down, that service's requests wait
 * (`./waits`): as long as Retry-After says, until midnight Pacific time for
 * a daily limit, or a doubling wait otherwise; a rule's look meanwhile fails
 * with the wait's words and tries again on its next look.
 *
 * Signing a row in again as another Google account never changes the row:
 * the sign-in is held, and the person adds it as another account or lets
 * it go (`otherAccount`).
 */

export { GOOGLE_DATA_FENCE } from "@shared/outsideData";

/** How long a sign-in held as another account waits for the person's answer before it is let go. */
export const GOOGLE_OTHER_ACCOUNT_WAIT_MS = 10 * 60_000;

export type GoogleIntegrationOptions = {
  /** The integrations folder, where the first account's `google.json` lives. */
  root: string;
  /** Secrets, where the lasting keys are kept (`IntegrationKeys`). */
  keys: IntegrationKeys;
  /**
   * The run's own client, named only by a development run: it takes a new
   * sign-in while an account keeps no client of its own, and renews one
   * made with it. Absent, a sign-in made with Infinitary's retired client
   * cannot renew.
   */
  client?: GoogleClient;
  endpoints: GoogleEndpoints;
  /** Opens Google's consent page in the person's browser (`LoopbackSignInOptions.open`). */
  open: LoopbackSignInOptions["open"];
  now: () => number;
  /** A row changed on its own (its health), so Settings reads it again. */
  changed: () => void;
  /** Every request to Google: the sign-in's, Gmail's, Calendar's and each renewal's inside Secrets. */
  fetch?: typeof fetch;
  /** The app's version, which the MCP clients name to Google. */
  version?: string;
  /** Runs `run` after `ms` and answers how to cancel it: the follow-up checks' and the sign-in's wait, which tests move. */
  schedule?: (run: () => void, ms: number) => () => void;
  /**
   * The administrator's MCP limits for this caller, the home's own when none
   * (docs/managed-policy.md, "MCP servers"): each service is an MCP server
   * matched by its address. Absent, nothing is limited.
   */
  mcpPolicy?: (caller?: IntegrationCaller) => McpPolicy;
};

/**
 * Google asks the person itself before reading or changing what others own
 * or see, and relays that question here (`IntegrationConfirm`), so its reads
 * and changes start with Google asking alone (the answer "Reads and changes:
 * Infinitary asks only before sends"). Sends keep Infinitary's question:
 * Google asks before each send, with no yes for a whole task.
 */
export const GOOGLE_ASKS_ITSELF = {
  name: INTEGRATION_KIND_NAMES.google,
  effects: ["reads", "changes"],
} as const satisfies NonNullable<IntegrationBinding["asksItself"]>;

const scheduleByTimer = (run: () => void, ms: number) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

export function googleIntegration(options: GoogleIntegrationOptions): IntegrationBinding & {
  moveKeys: () => Promise<void>;
  client: NonNullable<IntegrationBinding["client"]>;
  /**
   * Keep an account's own client: its secret in Secrets, its id and that
   * secret's reference in the account's client record. The account's next
   * sign-in uses it; a sign-in made with another client stops renewing.
   * Without `target`, the first account's while it is signed in, otherwise
   * the next account's (`IntegrationSignInTarget`).
   */
  keepClient: (client: GoogleOwnClient, target?: IntegrationSignInTarget) => Promise<void>;
} {
  const fetchImpl = options.fetch ?? fetch;
  const runClient = options.client
    ? {
        client_id: options.client.id,
        ...(options.client.secret ? { client_secret: options.client.secret } : {}),
      }
    : undefined;
  const schedule = options.schedule ?? scheduleByTimer;
  let registered = false;
  /** Code exchanges of sign-ins in progress with an account's own client, by a one-use id. */
  const exchanges = new Map<string, { own: GoogleClientRecord; form: Record<string, string> }>();
  /** Each account by its connection id, made as its folder is first met. */
  const accounts = new Map<string, GoogleAccount>();
  /** The slot the next further account takes, before anything of it is on disk. */
  let fresh: GoogleAccountFolder | undefined;
  /** A sign-in Google issued as another account than its row's, waiting for the person's answer. */
  let held: { from: string; other: GoogleOtherSignIn; stop: () => void } | undefined;

  const timeout = () => AbortSignal.timeout(GOOGLE_REQUEST_TIMEOUT_MS);

  /** The account's own client's own client's secret, added by Secrets to the form's client_secret field. */
  const clientSecret = (own: GoogleClientRecord) => ({
    client: { ref: own.secret, delivery: { kind: "form" as const, name: "client_secret" } },
  });

  const accountAt = (place: GoogleAccountFolder): GoogleAccount => {
    const known = accounts.get(place.id);
    if (known) return known;
    const made = googleAccount(shared, place);
    accounts.set(place.id, made);
    return made;
  };
  /** Every account whose folder is on disk, the first first. */
  const all = (): GoogleAccount[] => googleAccountFolders(options.root).map(accountAt);
  /** The accounts with a sign-in kept, readable or not. */
  const signedIn = (): GoogleAccount[] => all().filter((account) => account.store.present());
  /**
   * The account a new sign-in or client setup goes to: the first while it
   * holds no sign-in, then a further folder whose setup has not signed in
   * yet, and otherwise a new slot.
   */
  const next = (): GoogleAccount => {
    const places = googleAccountFolders(options.root);
    const [first, ...further] = places;
    if (first && !new GoogleSignInStore(first.folder).present()) return accountAt(first);
    const waiting = further.find((place) => !new GoogleSignInStore(place.folder).present());
    if (waiting) return accountAt(waiting);
    if (!fresh || places.some((place) => place.id === fresh?.id)) fresh = freshPlace();
    return accountAt(fresh);
  };
  const freshPlace = (): GoogleAccountFolder => {
    const slot = newGoogleSlot(options.now(), options.root);
    return { id: googleAccountId(slot), folder: googleSlotFolder(options.root, slot), slot };
  };
  /** A signed-in account by its connection id. */
  const byId = (id: string): GoogleAccount => {
    const account = signedIn().find((entry) => entry.id === id);
    if (!account) throw new Error(m.integrationsGoogleAccountGone());
    return account;
  };
  /** The account a sign-in or a client file is for (`IntegrationSignInTarget`). */
  const targetOf = (target?: IntegrationSignInTarget): GoogleAccount => {
    if (target && "connection" in target) return byId(target.connection);
    if (target) return next();
    const first = all()[0];
    return first?.store.present() ? first : next();
  };
  /** The signed-in account other than `except` that is `account` at Google, if one is. */
  const holderOf = (account: string, except?: GoogleAccount): GoogleAccount | undefined =>
    signedIn().find(
      (entry) =>
        entry !== except && entry.record()?.account.toLowerCase() === account.toLowerCase(),
    );

  const shared: GoogleShared = {
    options,
    fetchImpl,
    ...(runClient ? { runClient } : {}),
    register: () => register(),
    forgetting: new Map<string, RenewingClient>(),
    exchangeAs: (own) => exchangeAs(own),
    revoke: (token) => revoke(token),
    grantKept: (account, client, except) =>
      signedIn().some((entry) => {
        if (entry === except) return false;
        const record = entry.record();
        return (
          record !== undefined &&
          (account === undefined || record.account.toLowerCase() === account.toLowerCase()) &&
          record.client === client
        );
      }),
    secretKept: (ref, except) =>
      all().some((entry) => entry !== except && entry.clients.read()?.secret === ref),
  };

  /**
   * The renewal broker: a lasting key in the form's refresh_token field,
   * sent to Google's token address and nowhere else, as the client of the
   * one account whose sign-in names that key. Signing in to Google in the
   * app is the consent, so it declares the app's own sign-in and Secrets
   * runs each renewal, and the revoke at sign-out, without asking
   * (docs/secrets.md, "App sign-ins").
   */
  const register = () => {
    if (registered) return;
    registered = true;
    options.keys.registerBroker(
      httpSecretBroker({
        id: GOOGLE_BROKER,
        label: KEY_LABEL,
        signIn: true,
        resolve: (input) => {
          const given = input && typeof input === "object" && !Array.isArray(input) ? input : {};
          // Only a code exchange this binding began, by its one-use id; never a form a caller made up.
          if (typeof given.exchange === "string") {
            const pending = exchanges.get(given.exchange);
            if (!pending) return undefined;
            return {
              url: options.endpoints.token,
              method: "POST",
              headers: { accept: "application/json" },
              form: pending.form,
              credentials: clientSecret(pending.own),
              operation: m.integrationsGoogleExchangeOperation(),
              read: false,
              result: m.integrationsGoogleExchangeResult(),
            };
          }
          const ref = given.ref;
          if (typeof ref !== "string") return undefined;
          // Only a key an account's own sign-in names, renewed as that account's client.
          const renewing =
            shared.forgetting.get(ref) ??
            signedIn()
              .map((account) => account.renewsWith(ref))
              .find((found) => found !== undefined);
          if (!renewing) return undefined;
          const { own } = renewing;
          return {
            url: options.endpoints.token,
            method: "POST",
            headers: { accept: "application/json" },
            form: {
              ...(own ? { client_id: own.id } : (runClient ?? {})),
              grant_type: "refresh_token",
            },
            credentials: {
              refresh: { ref, delivery: { kind: "form", name: "refresh_token" } },
              ...(own ? clientSecret(own) : {}),
            },
            operation: "Renew the Google sign-in so Gmail, Calendar and Drive keep working",
            read: false,
            result: "A new Google access key, kept only in the app's memory",
          };
        },
        send: (url, init) => fetchImpl(url, { ...init, signal: timeout() }),
      }),
    );
  };

  /** Tell Google to forget a grant, as far as it can be reached; an access key revokes its lasting key too. */
  const revoke = async (token: string | undefined) => {
    if (!token) return;
    try {
      await fetchImpl(options.endpoints.revoke, {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token }),
        signal: timeout(),
      });
    } catch {
      // Unreachable: the sign-in is forgotten here regardless.
    }
  };

  /** The code exchange for an account's own client, run inside Secrets so its secret is added there. */
  const exchangeAs =
    (own: GoogleClientRecord): GoogleTokenExchange =>
    async (form, signal) => {
      if (signal.aborted) throw new Error("Could not reach Google to finish signing in.");
      register();
      const id = randomUUID();
      exchanges.set(id, { own, form });
      try {
        const used = await options.keys.use({
          id: randomUUID(),
          reason: m.integrationsGoogleExchangeReason(),
          broker: GOOGLE_BROKER,
          input: { exchange: id },
        });
        if (used.state === "unavailable")
          throw new Error(options.keys.shown() ? SECRETS_LOCKED : NO_SECRETS);
        const response = used.state === "completed" ? used.result : undefined;
        if (!(response instanceof Response))
          throw new Error("Could not reach Google to finish signing in.");
        // Cancelled while Google answered: the answer is dropped unread, as a direct exchange's
        // aborted fetch drops it. Revoking it would end every sign-in this account made with
        // this client at Google, the earlier one the person kept among them.
        if (signal.aborted) throw new Error("Could not reach Google to finish signing in.");
        if (!response.ok) {
          const body = (await response
            .clone()
            .json()
            .catch(() => ({}))) as Record<string, unknown>;
          const error = CLIENT_REFUSALS.find((reason) => errorOf(body).reasons.includes(reason));
          // Google refused the client itself: every account that keeps this same client reads so.
          if (error)
            for (const account of all()) {
              const current = account.clients.read();
              if (current?.id === own.id && current.secret === own.secret)
                account.clients.write({ ...current, refused: { error, at: options.now() } });
            }
        }
        return response;
      } finally {
        exchanges.delete(id);
      }
    };

  /**
   * Whether Google knows this client and its secret: a code it never issued
   * is refused as a grant only once the client itself was taken.
   */
  const takesClient = async (id: string, secret: string): Promise<boolean> => {
    const response = await fetchImpl(options.endpoints.token, {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: "infinitary-check",
        redirect_uri: "http://127.0.0.1",
        client_id: id,
        client_secret: secret,
      }).toString(),
      signal: timeout(),
    });
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    return errorOf(body).reasons.includes("invalid_grant");
  };

  /** An account's own client as a place a kept secret can go (docs/secrets.md, "The other places a key goes"). */
  const keyField: IntegrationKeyField = {
    id: "google-client",
    // i18n-exempt: served to the asking agent, which reads English
    takes:
      "the client secret of a Google Desktop app client; with: client (its client ID); name: a signed-in Google account to change its client, or none to set up the next account, which the captain then signs in",
    settings: ["client"],
    target: async (id, { client = "" }) => {
      const clientId = client.trim();
      if (!isGoogleClientId(clientId))
        // i18n-exempt: served to the asking agent, which reads English
        return { refused: "with.client must be a client ID ending in .apps.googleusercontent.com" };
      const account = () =>
        id === undefined ? next() : signedIn().find((entry) => entry.id === id);
      const secret = () => account()?.clients.read()?.secret ?? null;
      return {
        name: INTEGRATION_KIND_NAMES.google,
        field: m.integrationsSlackSetupClientSecret(),
        sentTo: [new URL(options.endpoints.token).origin],
        adds: false,
        replaces: secret() !== null,
        details: [{ name: m.integrationsSlackSetupClientId(), value: clientId }],
        at: () => ({
          account: account()?.id ?? null,
          signedInAs: account()?.record()?.account ?? null,
          secret: secret(),
          client: clientId,
        }),
        give: async (key) => {
          const to = account();
          if (!to || !(await takesClient(clientId, key.value.toString("utf8"))))
            throw new Error(m.integrationsGoogleClientFileNotJson());
          await to.keepClient({ id: clientId, secret: key.value }, (label) => key.keep(label));
        },
      };
    },
    holding: (refs) =>
      all().flatMap((account) => {
        const own = account.clients.read();
        return own && refs.includes(own.secret) ? [account.id] : [];
      }),
    replaced: (refs) => {
      for (const account of all()) {
        const own = account.clients.read();
        if (!own || !refs.includes(own.secret)) continue;
        const { refused: _cleared, ...client } = own;
        account.clients.write(client);
        options.changed();
        void account.check();
      }
    },
  };

  /** Let go of the held sign-in: Google forgets it unless an account keeps a sign-in on its grant. */
  const letHeldGo = async () => {
    const was = held;
    if (!was) return;
    held = undefined;
    was.stop();
    const { other } = was;
    if (!shared.grantKept(other.account, other.own?.id)) await revoke(other.issued.accessToken);
    await options.keys.forgetHidden(other.key);
    options.changed();
  };

  return {
    /**
     * The one move at start: a sign-in an earlier version kept in its own
     * file goes into Secrets now, rather than at its first renewal. Only the
     * first account was ever kept there.
     */
    moveKeys: async () => {
      const first = all()[0];
      await first?.moveKeys();
    },
    kind: "google",
    keyField,
    // The first account keeps the fixed id and name every earlier build gave the one row (INF-946).
    identity: { id: GOOGLE_FIRST_ID, name: INTEGRATION_KIND_NAMES.google, several: true },
    fence: GOOGLE_DATA_FENCE,
    kept: GOOGLE_DATA_KEPT,
    asksItself: GOOGLE_ASKS_ITSELF,
    saved: () => all().some((account) => account.store.present()),
    connections: () =>
      signedIn().flatMap((account) => {
        const connection = account.connection();
        return connection ? [connection] : [];
      }),
    client: (id?: string): IntegrationClientView =>
      id === undefined ? next().clientView() : byId(id).clientView(),
    keepClientFile: async (text, target) => {
      const { id, secret } = readGoogleClientFile(text);
      await targetOf(target).keepClient({ id, secret: Buffer.from(secret, "utf8") });
    },
    keepClient: (client, target) => targetOf(target).keepClient(client),
    signIn: async (signal, settle, over, target) => {
      await letHeldGo();
      const account = targetOf(target);
      const result = await account.signIn(signal, settle, over, (said, earlier) => {
        const holder = holderOf(said, account);
        if (holder)
          return {
            refuse: m.integrationsGoogleAccountTaken({ account: said }),
          };
        // A row signed in again as another account keeps its own: the new one waits for the person.
        if (earlier && earlier.account.toLowerCase() !== said.toLowerCase()) return { other: true };
        return { keep: true };
      });
      if ("other" in result) {
        const stop = schedule(() => void letHeldGo(), GOOGLE_OTHER_ACCOUNT_WAIT_MS);
        held = { from: account.id, other: result.other, stop };
        options.changed();
      }
      return account.id;
    },
    otherAccount: () => (held ? { connection: held.from, account: held.other.account } : undefined),
    answerOtherAccount: async (add) => {
      const was = held;
      if (!was) throw new Error(m.integrationsGoogleOtherAccountGone());
      if (!add || holderOf(was.other.account)) {
        await letHeldGo();
        if (add) throw new Error(m.integrationsGoogleAccountTaken({ account: was.other.account }));
        return undefined;
      }
      held = undefined;
      was.stop();
      const account = accountAt(freshPlace());
      account.adopt(was.other);
      options.changed();
      return account.id;
    },
    check: async (id) => {
      await byId(id).check();
    },
    remove: async (id) => {
      const account = byId(id);
      if (held?.from === id) await letHeldGo();
      await account.remove();
      // A further account's folder goes whole; the first's files went with its sign-in.
      if (account.place.slot) {
        removeGoogleSlot(options.root, account.place.slot);
        accounts.delete(account.id);
        void account.close();
      }
    },
    redact: (text) => {
      let out = text;
      for (const account of accounts.values()) out = account.redact(out);
      const token = held?.other.issued.accessToken;
      return token ? out.split(token).join(REDACTED) : out;
    },
    call: (id, action, input, caller, confirmed) => byId(id).call(action, input, caller, confirmed),
    look: (id, event, cursor, filter) => byId(id).look(event, cursor, filter),
    close: async () => {
      await letHeldGo().catch(() => undefined);
      await Promise.all([...accounts.values()].map((account) => account.close()));
    },
  };
}
