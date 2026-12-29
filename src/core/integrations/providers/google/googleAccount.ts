import { randomUUID } from "node:crypto";
import type { ForgeSignInState } from "@shared/forges";
import * as m from "@shared/i18n/messages.generated";
import {
  GOOGLE_CLIENTS_PAGE,
  GOOGLE_FOLLOW_UP_WAITS_MS,
  GOOGLE_MCP_SERVICES,
  googleMcpEnablePage,
  type IntegrationClientView,
} from "@shared/integrations";
import { NO_MCP_POLICY, serverAllowed, toolDenied } from "@shared/mcpPolicy";
import { ANSWER_CHANGED, actionWatchEvent, lookAtAction } from "../../answerWatch";
import {
  type IntegrationActionSpec,
  type IntegrationAnswer,
  type IntegrationCaller,
  type IntegrationConfirmed,
  type IntegrationConnection,
  type IntegrationEventSpec,
  type IntegrationLook,
  PlaceError,
} from "../../binding";
import { serverBlockedWords, toolDeniedWords } from "../../heldWords";
import { REDACTED } from "../../secrets";
import {
  CALENDAR_ACTIONS,
  CALENDAR_CHANGED_EVENT,
  lookForCalendar,
  runCalendarAction,
} from "./calendar";
import { DRIVE_SCOPE, GMAIL_SCOPE, GOOGLE_REQUIRED_SCOPES, GOOGLE_SCOPES } from "./client";
import { DOCS_ACTIONS, runDocsAction } from "./docs";
import { DRIVE_ACTIONS, runDriveAction } from "./drive";
import {
  GMAIL_ACTIONS,
  GMAIL_MESSAGE_EVENT,
  type GmailFiles,
  lookForMail,
  runGmailAction,
} from "./gmail";
import type { GoogleIntegrationOptions } from "./googleIntegration";
import { GoogleKeptCalls } from "./keptCalls";
import {
  GoogleAsksToConfirm,
  type GoogleHeard,
  type GoogleRun,
  type GoogleService,
  type GoogleTool,
  GoogleToolRefused,
  googleMcp,
  googleRun,
} from "./mcp";
import { MovedGoogleKeys } from "./movedKeys";
import { runSheetsAction, SHEETS_ACTIONS } from "./sheets";
import {
  GOOGLE_REQUEST_TIMEOUT_MS,
  type GoogleIssued,
  type GoogleTokenExchange,
  issuedFrom,
  signInOnLoopback,
} from "./signIn";
import {
  type GoogleAccountFolder,
  type GoogleClientRecord,
  GoogleClientStore,
  type GoogleSignInRecord,
  GoogleSignInStore,
} from "./store";
import { googleWaits } from "./waits";

/**
 * One Google account (docs/integrations.md, "Google"): its sign-in and its
 * own client, in its own folder (`googleAccountFolders`), and everything
 * the app holds for it in memory - its access key, its renewal, Google's
 * waits and refusals, the kept answers of a call Google asked about and
 * its MCP connections. Nothing here reads another account's files or keys:
 * a request this account sends carries only its own sign-in, renewed only
 * with its own client (the plan's rule for several accounts, held by
 * `googleAccounts.bounded.test.ts`). What every account shares - the one
 * renewal broker in Secrets and the code exchanges it runs - is the
 * binding's (`googleIntegration`).
 */

/** The renewal broker's id, registered once with Secrets. */
export const GOOGLE_BROKER = "google-sign-in";
/** The words Secrets shows for the lasting key and for its broker. */
export const KEY_LABEL = "Google sign-in";
/** Google's token answers that refuse the client itself, rather than the sign-in. */
export const CLIENT_REFUSALS = ["invalid_client", "deleted_client"] as const;

export const NO_SECRETS =
  "Google keeps its sign-in in Secrets, which this computer does not offer. Google is not available here.";
export const SECRETS_LOCKED =
  "Google waits for Secrets, which is locked, not set up or cannot open now. Unlock or set it up in Settings -> Secrets.";
export const SIGN_IN_AGAIN = "Google is signed out. Sign in again in Settings -> Integrations.";
/** Drive's actions, and Docs' and Sheets', which Drive's one permission reaches too. */
export const DRIVE_WIDE_ACTIONS = [...DRIVE_ACTIONS, ...DOCS_ACTIONS, ...SHEETS_ACTIONS];
/** The id the probe asks Docs and Sheets about: no file has it, so neither reads one. */
const PROBE_FILE = "infinitary-probe";
/** A Drive, Docs or Sheets call on a sign-in without Drive's permission: nothing reaches Google. */
const WITHOUT_DRIVE =
  "Not run: Drive, Docs and Sheets were not added to the captain's Google sign-in, so nothing reached Google. The captain chooses Sign in again on the Google row in Settings -> Integrations and presses Select all on Google's page; Gmail and Calendar keep working meanwhile.";

/** How long a sign-in waits for its first check before it answers, so the row's first reading is the checked one. */
export const GOOGLE_SIGN_IN_PROBE_WAIT_MS = 5_000;

type Answer = { status: number; body: Record<string, unknown> };

/** Google's error words: `{ error: { message, errors: [{ reason }] } }`, or a token answer's. */
export function errorOf(body: Record<string, unknown>): { message?: string; reasons: string[] } {
  const error = body.error;
  if (typeof error === "string")
    return {
      reasons: [error],
      ...(typeof body.error_description === "string" ? { message: body.error_description } : {}),
    };
  if (!error || typeof error !== "object") return { reasons: [] };
  const { message, errors } = error as { message?: unknown; errors?: { reason?: unknown }[] };
  return {
    ...(typeof message === "string" ? { message } : {}),
    reasons: (errors ?? []).flatMap((entry) =>
      typeof entry.reason === "string" ? [entry.reason] : [],
    ),
  };
}

/** Which client a renewal speaks as: the account's own, or the run's when none. */
export type RenewingClient = { own?: GoogleClientRecord };

/** A sign-in Google issued as another account than the row's, held for the person's answer (`GoogleAccount.signIn`). */
export type GoogleOtherSignIn = {
  account: string;
  key: string;
  issued: GoogleIssued;
  own?: GoogleClientRecord;
};

/** What every account shares, kept by the binding. */
export type GoogleShared = {
  options: GoogleIntegrationOptions;
  fetchImpl: typeof fetch;
  runClient?: { client_id: string; client_secret?: string };
  /** Registers the one renewal broker with Secrets, once. */
  register: () => void;
  /** Keys of sign-ins just removed, renewed once more only to revoke them, with the client they were made with. */
  forgetting: Map<string, RenewingClient>;
  /** The code exchange for an account's own client, run inside Secrets so its secret is added there. */
  exchangeAs: (own: GoogleClientRecord) => GoogleTokenExchange;
  /** Tell Google to forget a grant, as far as it can be reached. */
  revoke: (token: string | undefined) => Promise<void>;
  /**
   * Whether an account other than `except` keeps a sign-in Google issued
   * to `account` with `client`: Google's revoke ends that whole grant, so
   * a sign-in it stands on is never revoked for another account's sake.
   * With `account` unknown, any account's sign-in with `client` counts.
   */
  grantKept: (
    account: string | undefined,
    client: string | undefined,
    except?: GoogleAccount,
  ) => boolean;
  /** Whether an account other than `except` keeps its client's secret under this Secrets reference. */
  secretKept: (ref: string, except: GoogleAccount) => boolean;
};

/** The person's own Desktop app client, as they give it: its id and its secret. */
export type GoogleOwnClient = { id: string; secret: Buffer };

/** What a sign-in on this account decides once Google says whose it is. */
export type GoogleSignInDecision =
  /** Keep it as this account's sign-in. */
  | { keep: true }
  /** Another account than the row's: hold it for the person's answer, and keep the row as it is. */
  | { other: true }
  /** Refuse it with these words, keeping nothing. */
  | { refuse: string };

const scheduleByTimer = (run: () => void, ms: number) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

export type GoogleAccount = ReturnType<typeof googleAccount>;

export function googleAccount(shared: GoogleShared, place: GoogleAccountFolder) {
  const { options, fetchImpl, runClient } = shared;
  const store = new GoogleSignInStore(place.folder);
  const clients = new GoogleClientStore(place.folder);
  // Only the first account was ever kept in an earlier version's own file.
  const moved = place.slot ? undefined : new MovedGoogleKeys(place.folder);
  const gmailRoot = `${options.endpoints.gmail.replace(/\/+$/, "")}/gmail/v1/users/me`;
  let renewing: Promise<void> | undefined;
  let moving: Promise<string> | undefined;
  /** The access key, in memory only: a start renews it once. */
  let access: { token: string; expiresAt: number } | undefined;
  /** Until when Google asked each service to wait, on the app's clock. */
  const waits = googleWaits(options.now);
  /** What Google's MCP servers last refused, by service, in memory only: the next answer clears it. */
  const refusals = new Map<
    GoogleService,
    Exclude<GoogleHeard, { kind: "answered" | "unavailable" }>
  >();
  /**
   * The access key Google refused just after renewing it: renewing again
   * cannot help until the captain marks the client, so a request with it
   * stops there, until the key ends, the captain checks the row, or a
   * follow-up check renews it once more.
   */
  let agentRefused: string | undefined;
  const schedule = options.schedule ?? scheduleByTimer;
  /** The newest check's follow-ups: a newer check, a sign-out, a removal or the close cancels them. */
  let followUps: (() => void) | undefined;
  const stopFollowUps = () => {
    followUps?.();
    followUps = undefined;
  };

  const setHealth = (health: ForgeSignInState) => {
    const record = store.read();
    if (!record || record.health === health) return;
    store.write({ ...record, health });
    options.changed();
  };
  const timeout = () => AbortSignal.timeout(GOOGLE_REQUEST_TIMEOUT_MS);

  /**
   * The client this account's sign-in renews as: undefined when it was made
   * with a client the account no longer keeps, which can never renew it.
   */
  const renewingClient = (record: { client?: string }): RenewingClient | undefined => {
    if (!record.client) return runClient ? {} : undefined;
    const own = clients.read();
    return own?.id === record.client ? { own } : undefined;
  };

  /**
   * When the lasting key ends, kept only for a sign-in made with the
   * person's own client: a sign-in made with the run's own then stays
   * readable to an older build, whose strict schema knows no such field.
   */
  const endOf = (own: GoogleClientRecord | undefined, endsAt: number | undefined) =>
    own && endsAt !== undefined ? { endsAt } : {};

  /**
   * Google refused this account's own client itself: kept on its record, so
   * a client gone reads apart from a sign-in Google ended.
   */
  const clientRefused = (own: GoogleClientRecord | undefined, body: Record<string, unknown>) => {
    const error = CLIENT_REFUSALS.find((reason) => errorOf(body).reasons.includes(reason));
    if (!own || !error) return undefined;
    const current = clients.read();
    if (current?.id === own.id && current.secret === own.secret)
      clients.write({ ...current, refused: { error, at: options.now() } });
    return error;
  };

  /**
   * The lasting key's reference. A sign-in an earlier version kept in its
   * own file moves once: the reference is written first, then the key goes
   * into Secrets, then the file goes, so an interrupted move repeats onto
   * the same entry and never leaves a second one.
   */
  const lastingKey = (): Promise<string> => {
    moving ??= (async () => {
      let record = store.read();
      if (!record) throw new Error(SIGN_IN_AGAIN);
      if (moved?.present()) {
        const value = moved.lastingKey();
        if (value) {
          if (!options.keys.shown()) throw new Error(NO_SECRETS);
          const ref = record.key ?? (await options.keys.reference(KEY_LABEL));
          if (!ref) throw new Error(SECRETS_LOCKED);
          if (!record.key) {
            record = { ...record, key: ref };
            store.write(record);
          }
          const kept = await options.keys.keepHidden({
            ref,
            label: KEY_LABEL,
            value: Buffer.from(value, "utf8"),
          });
          if (kept !== ref) throw new Error(SECRETS_LOCKED);
        }
        try {
          moved.remove();
        } catch {
          // Tried again on the next use.
        }
      }
      if (!record.key) {
        setHealth("needs_reauth");
        throw new Error(SIGN_IN_AGAIN);
      }
      return record.key;
    })().finally(() => {
      moving = undefined;
    });
    return moving;
  };

  /** Trade the lasting key for a new access key, inside Secrets; one renewal at a time. */
  const renew = (): Promise<void> => {
    renewing ??= (async () => {
      const ref = await lastingKey();
      const signedIn = store.read();
      const renewingAs = signedIn ? renewingClient(signedIn) : undefined;
      if (!renewingAs) {
        // Made with a client this account no longer keeps: only a new sign-in serves.
        setHealth("needs_reauth");
        throw new Error(SIGN_IN_AGAIN);
      }
      shared.register();
      const used = await options.keys.use({
        id: randomUUID(),
        reason: "Infinitary renews your Google sign-in so Gmail, Calendar and Drive keep working.",
        broker: GOOGLE_BROKER,
        input: { ref },
      });
      if (used.state === "unavailable") {
        setHealth("unavailable");
        throw new Error(options.keys.shown() ? SECRETS_LOCKED : NO_SECRETS);
      }
      const response = used.state === "completed" ? used.result : undefined;
      if (!(response instanceof Response)) {
        setHealth("unavailable");
        throw new Error("Could not reach Google to renew the sign-in.");
      }
      const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      const issued = response.ok ? issuedFrom(body, options.now()) : undefined;
      if (!issued) {
        const refused = clientRefused(renewingAs.own, body);
        if (refused) {
          setHealth("needs_reauth");
          throw new Error(
            `Google no longer accepts your Google client (${refused}), so Google is signed out.`,
          );
        }
        // Google refused the lasting key itself: signed out there, or revoked.
        if (errorOf(body).reasons.includes("invalid_grant")) {
          setHealth("needs_reauth");
          throw new Error(SIGN_IN_AGAIN);
        }
        setHealth("unavailable");
        throw new Error(`Google did not renew the sign-in (status ${response.status}).`);
      }
      access = { token: issued.accessToken, expiresAt: issued.expiresAt };
      // Google may hand a new lasting key: it replaces the old one in place, under its reference.
      if (issued.refreshToken)
        await options.keys.keepHidden({
          ref,
          label: KEY_LABEL,
          value: Buffer.from(issued.refreshToken, "utf8"),
        });
      const record = store.read();
      if (record)
        store.write({
          ...record,
          expiresAt: issued.expiresAt,
          ...endOf(renewingAs.own, issued.endsAt),
        });
    })().finally(() => {
      renewing = undefined;
    });
    return renewing;
  };

  // A function, not `access?.token`, since a narrowing on `access` does not
  // see `renew` set it.
  const accessToken = (): string | undefined => access?.token;

  /** The access key for the next request, renewed first when it is about to end. */
  const key = async (service: GoogleService, label: string): Promise<string> => {
    const held = waits.holds(service, label);
    if (held) throw new Error(held);
    if (!store.read()) throw new Error(SIGN_IN_AGAIN);
    if (!access || access.expiresAt - options.now() < GOOGLE_REQUEST_TIMEOUT_MS) await renew();
    const token = accessToken();
    if (!token) throw new Error(SIGN_IN_AGAIN);
    return token;
  };

  /** A key Google refused: a newer one when there is one, renewed unless renewing cannot help. */
  const renewed = async (refused: string): Promise<string | undefined> => {
    if (access && access.token !== refused) return access.token;
    if (agentRefused === refused) return undefined;
    access = undefined;
    await renew();
    return accessToken();
  };

  const heard = (service: GoogleService, said: GoogleHeard) => {
    if (said.kind === "unavailable") {
      setHealth("unavailable");
      return;
    }
    const before = JSON.stringify(refusals.get(service) ?? null);
    if (said.kind === "answered") {
      waits.answered(service);
      refusals.delete(service);
      agentRefused = undefined;
    } else {
      refusals.set(service, said);
      if (said.kind === "agent") agentRefused = access?.token;
    }
    // A refusal says nothing against the sign-in itself, which Google just took or renewed.
    setHealth("ok");
    if (JSON.stringify(refusals.get(service) ?? null) !== before) options.changed();
  };

  /**
   * A service held to the administrator's MCP limits: each request reads the
   * policy as it is sent, so one an action makes after the policy changed
   * follows the new one. A refused request never reaches Google, so the row's
   * health says nothing about it.
   */
  const policed = (url: string, label: string, server: ReturnType<typeof googleMcp>) => ({
    tools: (run?: GoogleRun, caller?: IntegrationCaller): GoogleTool => {
      const inner = server.tools(run);
      // Reading the tool list connects with the person's token too, so it is checked like a call.
      const refuse = (name?: string) => {
        const policy = options.mcpPolicy?.(caller) ?? NO_MCP_POLICY;
        if (!serverAllowed(policy.allowedMcpServers, { url }))
          throw new GoogleToolRefused(serverBlockedWords(label));
        if (name !== undefined && toolDenied(policy.deniedMcpTools, { url }, name))
          throw new GoogleToolRefused(toolDeniedWords(label, name));
      };
      const tool = (async (name, args, change) => {
        refuse(name);
        return inner(name, args, change);
      }) as GoogleTool;
      tool.lists = async (name) => {
        refuse();
        return inner.lists(name);
      };
      return tool;
    },
    close: server.close,
  });
  const mcpOf = (service: GoogleService, url: string, label: string) =>
    policed(
      url,
      label,
      googleMcp({
        service,
        url,
        label,
        version: options.version ?? "0.0.0",
        fetch: fetchImpl,
        timeoutMs: GOOGLE_REQUEST_TIMEOUT_MS,
        key: () => key(service, label),
        renewed,
        slowed: (header, body) => waits.slowed(service, label, header, body),
        heard,
      }),
    );
  // i18n-exempt: a product name
  const gmail = mcpOf("gmail", options.endpoints.gmailMcp, "Gmail");
  // i18n-exempt: a product name
  const calendar = mcpOf("calendar", options.endpoints.calendarMcp, "Google Calendar");
  // i18n-exempt: a product name
  const drive = mcpOf("drive", options.endpoints.driveMcp, "Google Drive");
  // i18n-exempt: a product name
  const docs = mcpOf("docs", options.endpoints.docsMcp, "Google Docs");
  // i18n-exempt: a product name
  const sheets = mcpOf("sheets", options.endpoints.sheetsMcp, "Google Sheets");
  /** Whether the sign-in granted Drive's permission (the captain's answer 2a on INF-6447). */
  const hasDrive = (record: { scopes: readonly string[] } | undefined) =>
    record?.scopes.includes(DRIVE_SCOPE) === true;
  const actionsOf = (record: { scopes: readonly string[] }): IntegrationActionSpec[] => [
    ...GMAIL_ACTIONS,
    ...CALENDAR_ACTIONS,
    ...(hasDrive(record)
      ? DRIVE_WIDE_ACTIONS
      : DRIVE_WIDE_ACTIONS.map((spec) => ({ ...spec, unavailable: WITHOUT_DRIVE }))),
  ];
  /**
   * A watch on its reads looks inside the five minutes Google's other events
   * keep, shared by every turned-on watch (the captain's pick on INF-7264).
   */
  const eventsOf = (record: { scopes: readonly string[] }): IntegrationEventSpec[] => {
    const watch = actionWatchEvent(actionsOf(record), { every: 5, shared: true });
    return [GMAIL_MESSAGE_EVENT, CALENDAR_CHANGED_EVENT, ...(watch ? [watch] : [])];
  };
  /**
   * Whether the home's policy allows none of the services a sign-in reaches
   * (all five before one is made, Gmail and Calendar for one without Drive):
   * then Google is not signed in to and its row reads blocked, as an MCP
   * server the policy leaves out does. A policy allowing some of them leaves
   * the row as it is and refuses the rest at each request (`policed`).
   */
  const everyServiceBlocked = (record?: { scopes: readonly string[] }): boolean => {
    const lists = options.mcpPolicy?.().allowedMcpServers ?? null;
    if (lists === null) return false;
    const { gmailMcp, calendarMcp, driveMcp, docsMcp, sheetsMcp } = options.endpoints;
    const reached =
      record && !hasDrive(record)
        ? [gmailMcp, calendarMcp]
        : [gmailMcp, calendarMcp, driveMcp, docsMcp, sheetsMcp];
    return reached.every((url) => !serverAllowed(lists, { url }));
  };

  /**
   * One attached file from Gmail's own API, the one place that hands its
   * bytes (`GmailFiles`), with the same access key; a key Gmail refuses is
   * renewed once. Its refusal or failure is the call's alone: the row's
   * health follows Gmail's MCP server, which every other call reaches.
   */
  const gmailFiles: GmailFiles = {
    now: options.now,
    attachment: async (message, attachment) => {
      const fetchWith = async (token: string) => {
        try {
          return await fetchImpl(
            `${gmailRoot}/messages/${encodeURIComponent(message)}/attachments/${encodeURIComponent(attachment)}`,
            {
              redirect: "error",
              headers: { accept: "application/json", authorization: `Bearer ${token}` },
              signal: timeout(),
            },
          );
        } catch {
          throw new Error("Could not reach Gmail.");
        }
      };
      // i18n-exempt: a product name
      const token = await key("gmail", "Gmail");
      let response = await fetchWith(token);
      if (response.status === 401) {
        const fresh = await renewed(token);
        if (fresh) response = await fetchWith(fresh);
      }
      const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
      if (response.ok && typeof body.data === "string") return Buffer.from(body.data, "base64url");
      if (response.status === 429)
        // i18n-exempt: a product name
        throw new Error(waits.slowed("gmail", "Gmail", response.headers.get("retry-after"), body));
      const said = errorOf(body).message;
      // i18n-exempt: words served to the crew, which stay English
      const why = said ?? `status ${response.status}`;
      // i18n-exempt: words served to the crew, which stay English
      if (response.ok || response.status < 500)
        throw new GoogleToolRefused(`Gmail refused the file: ${why}`, said);
      // i18n-exempt: words served to the crew, which stay English
      throw new PlaceError(`Gmail failed: ${why}`, said);
    },
  };

  const kept = new GoogleKeptCalls(options.now);

  /** Let go of every MCP connection and what they were refused: the sign-in they spoke for is gone. */
  const letGo = async () => {
    kept.clear();
    stopFollowUps();
    refusals.clear();
    agentRefused = undefined;
    await Promise.all([gmail, calendar, drive, docs, sheets].map((service) => service.close()));
  };

  /**
   * One harmless read from each MCP server the sign-in reaches, so the row
   * says what Google refuses before the crew or a rule meets it. Drive's
   * asks for no file's words and keeps nothing of its answer.
   */
  const probes: Record<GoogleService, () => Promise<unknown>> = {
    gmail: () => gmail.tools()("list_labels", {}),
    calendar: () => calendar.tools()("list_calendars", {}),
    drive: () => drive.tools()("search_files", { pageSize: 1, excludeContentSnippets: true }),
    // Docs and Sheets read nothing without a file: an id no file has is answered
    // "not found" by a service that is on, and refused by one that is off.
    docs: () => docs.tools()("read_doc", { documentId: PROBE_FILE }),
    sheets: () =>
      sheets.tools()("get_spreadsheet", { spreadsheetId: PROBE_FILE, fields: ["spreadsheetId"] }),
  };
  const probe = async (only?: readonly GoogleService[]) => {
    const reached = hasDrive(store.read()) ? GOOGLE_MCP_SERVICES : (["gmail", "calendar"] as const);
    await Promise.allSettled(
      reached
        .filter((service) => !only || only.includes(service))
        .map((service) => probes[service]()),
    );
  };

  /**
   * While Google still refuses a service, ask the refused ones again on
   * `GOOGLE_FOLLOW_UP_WAITS_MS`, since Google can take minutes to apply
   * Enable; it stops once none is refused or the schedule ends.
   */
  const followUp = (step = 0) => {
    // Two checks can overlap (the window's return check beside Check now), so a new schedule ends the older one.
    if (step === 0) stopFollowUps();
    const wait = GOOGLE_FOLLOW_UP_WAITS_MS[step];
    if (wait === undefined || refusals.size === 0) {
      followUps = undefined;
      return;
    }
    let cancelled = false;
    const cancel = schedule(() => {
      if (cancelled || !store.read()) return;
      // The captain may have marked the client meanwhile: a refused key is renewed once more.
      agentRefused = undefined;
      void probe([...refusals.keys()]).then(() => {
        if (!cancelled) followUp(step + 1);
      });
    }, wait);
    followUps = () => {
      cancelled = true;
      cancel();
    };
  };

  /** What the row says of Google's MCP refusals: the client's mark first, since it stops both services. */
  const mcpFact = (): IntegrationClientView["mcp"] => {
    const record = store.read();
    // Google's pages open as the sign-in's account, so a browser signed in to several opens its project.
    const account = record?.account;
    if ([...refusals.values()].some((refusal) => refusal.kind === "agent")) {
      // A client id starts with its project's number, which opens the client in its own project.
      const own = clients.read()?.id;
      const project = own ? /^(\d+)-/.exec(own)?.[1] : undefined;
      const page =
        own && project ? `${GOOGLE_CLIENTS_PAGE}/${encodeURIComponent(own)}` : GOOGLE_CLIENTS_PAGE;
      const query = new URLSearchParams({
        ...(own && project ? { project } : {}),
        ...(account ? { authuser: account } : {}),
      }).toString();
      return { refused: "agent", link: query ? `${page}?${query}` : page };
    }
    const off = GOOGLE_MCP_SERVICES.flatMap((service) => {
      const refusal = refusals.get(service);
      return refusal?.kind === "service" ? [{ service, link: refusal.link }] : [];
    });
    const [first] = off;
    if (!first) return undefined;
    const services = off.map((entry) => entry.service);
    // A view from before `off` names only Gmail and Calendar.
    const older = services.filter(
      (service): service is "gmail" | "calendar" => service === "gmail" || service === "calendar",
    );
    const named = {
      ...(older.length > 0 ? { services: older } : {}),
      off: services,
    };
    // One page turns every refused service on, in the project Google named, with Drive, Docs and
    // Sheets too while the sign-in lacks Drive's permission, since nothing has asked those yet:
    // an older setup then makes one trip to Google rather than two.
    const project = new URL(first.link).searchParams.get("project") ?? undefined;
    const unasked = hasDrive(record) ? [] : (["drive", "docs", "sheets"] as const);
    const turnOn = GOOGLE_MCP_SERVICES.filter(
      (service) => services.includes(service) || (unasked as readonly string[]).includes(service),
    );
    return { refused: "service", ...named, link: googleMcpEnablePage(turnOn, project, account) };
  };

  /**
   * Google's question or refusal, as an answer the service carries. A
   * question about a read inside an action that changes or sends something
   * names that read as its `step`, so its card does not read as the change.
   */
  const answered = async (
    action: string,
    run: () => Promise<IntegrationAnswer>,
  ): Promise<IntegrationAnswer> => {
    try {
      return await run();
    } catch (error) {
      if (error instanceof GoogleAsksToConfirm) {
        const { call, ...confirm } = error.confirm;
        const effect = [...GMAIL_ACTIONS, ...CALENDAR_ACTIONS, ...DRIVE_WIDE_ACTIONS].find(
          (spec) => spec.name === action,
        )?.effect;
        const step = effect !== undefined && effect !== "reads" && !call.change;
        return {
          text: "",
          confirm: { ...confirm, tool: call.tool, ...(step ? { step: call.tool } : {}) },
        };
      }
      if (error instanceof GoogleToolRefused)
        return {
          text: error.message,
          refused: "refused",
          ...(error.said ? { said: error.said } : {}),
        };
      throw error;
    }
  };

  /**
   * Forget this account's sign-in: here at once, then at Google and in
   * Secrets. With no access key in memory, a renewal makes one to revoke
   * with, under the same sign-in consent as every renewal. Google is told
   * only when no other account keeps a sign-in on the same grant, which its
   * revoke would end too.
   */
  const forgetSignIn = (
    record: { key?: string; client?: string; account?: string } | undefined,
    token: string | undefined,
    renewToRevoke = true,
    /** Removing the connection: this account's own client goes too, after the revoke. */
    withClient = false,
  ) => {
    const renewingAs = record ? renewingClient(record) : undefined;
    const own = withClient ? clients.read() : undefined;
    store.remove();
    if (withClient) clients.remove();
    access = undefined;
    waits.clear();
    void letGo();
    const earlier = moved?.present() ? moved.lastingKey() : undefined;
    const shares =
      record?.account !== undefined && shared.grantKept(record.account, record.client, self);
    return (async () => {
      if (!shares) {
        let bearer = token ?? earlier;
        if (!bearer && record?.key && renewToRevoke && renewingAs) {
          shared.register();
          shared.forgetting.set(record.key, renewingAs);
          const used = await options.keys
            .use({
              id: randomUUID(),
              reason: "Infinitary tells Google to forget the Google sign-in you removed.",
              broker: GOOGLE_BROKER,
              input: { ref: record.key },
            })
            .catch(() => undefined);
          const response = used?.result instanceof Response ? used.result : undefined;
          const body = response?.ok
            ? ((await response.json().catch(() => ({}))) as Record<string, unknown>)
            : {};
          bearer = issuedFrom(body, options.now())?.accessToken;
          shared.forgetting.delete(record.key);
        }
        await shared.revoke(bearer);
      }
      if (record?.key) await options.keys.forgetHidden(record.key);
      if (own && !shared.secretKept(own.secret, self)) await options.keys.forgetHidden(own.secret);
      try {
        moved?.remove();
      } catch {
        // Its folder could not be removed; nothing reads it again.
      }
    })();
  };

  /**
   * `keepCopy` keeps a secret given from Secrets, always as an entry of its
   * own, since writing over an entry ends its tie to the kept secret.
   */
  const keepClient = async (
    { id, secret }: GoogleOwnClient,
    keepCopy?: (label: string) => Promise<string>,
  ) => {
    if (!id.trim()) throw new Error("A Google client needs its client id.");
    if (!options.keys.shown()) throw new Error(NO_SECRETS);
    const earlier = clients.read();
    // The same client's new secret replaces the old in place, unless another account
    // keeps that entry too; another client gets its own entry.
    const inPlace = earlier?.id === id && !shared.secretKept(earlier.secret, self);
    // i18n-exempt: the Secrets entry's name, kept with the entry, as the sign-in's is
    const label = "Google client";
    const ref = keepCopy
      ? await keepCopy(label)
      : await options.keys.keepHidden({
          ...(inPlace && earlier ? { ref: earlier.secret } : {}),
          label,
          value: secret,
        });
    if (!ref) throw new Error(SECRETS_LOCKED);
    clients.write({ id, secret: ref });
    if (earlier && earlier.secret !== ref && !shared.secretKept(earlier.secret, self))
      await options.keys.forgetHidden(earlier.secret);
    // A sign-in made with the client just replaced can no longer renew: say so
    // now, as its next renewal would, so the row offers Sign in again.
    const signedIn = store.read();
    if (signedIn && !renewingClient(signedIn)) setHealth("needs_reauth");
    options.changed();
  };

  /**
   * Write `other`, a sign-in Google issued as another account, as this
   * account's own, with the client it was made with: the person's Add on
   * the offer that held it, into a new account's folder.
   */
  const adopt = (other: GoogleOtherSignIn) => {
    if (other.own) clients.write({ id: other.own.id, secret: other.own.secret });
    access = { token: other.issued.accessToken, expiresAt: other.issued.expiresAt };
    store.write({
      account: other.account,
      scopes: other.issued.scopes,
      expiresAt: other.issued.expiresAt,
      health: "ok",
      signedInAt: options.now(),
      key: other.key,
      ...(other.own ? { client: other.own.id } : {}),
      ...endOf(other.own, other.issued.endsAt),
    });
  };

  /**
   * Sign this account in, in the person's browser, as its own client (or
   * the run's, with none). `decide` reads whose account Google answered
   * for: a sign-in kept replaces this account's earlier one; one held as
   * another account answers it to the binding and leaves this one as it is.
   */
  const signIn = async (
    signal: AbortSignal,
    settle: () => boolean,
    over: AbortSignal,
    decide: (account: string, earlier: GoogleSignInRecord | undefined) => GoogleSignInDecision,
  ): Promise<{ kept: true } | { other: GoogleOtherSignIn }> => {
    const own = clients.read();
    const signAs = own ? { id: own.id } : options.client;
    // Before the browser opens: a sign-in the policy would leave nothing to reach is not made.
    if (everyServiceBlocked()) throw new Error(m.integrationsGoogleBlocked());
    if (!signAs) throw new Error(m.integrationsGoogleSetUpFirst());
    const issued = await signInOnLoopback({
      client: signAs,
      endpoints: options.endpoints,
      scopes: GOOGLE_SCOPES,
      // The loopback stops at Google's answer, before the sign-in below is kept.
      open: (url, to) => options.open(url, { port: to.port, ended: over }),
      signal,
      now: options.now,
      ...(options.fetch ? { fetch: options.fetch } : {}),
      ...(own ? { exchange: shared.exchangeAs(own) } : {}),
    });
    const earlier = store.read();
    // A new sign-in keeps its key under a fresh reference, so the captain is asked again.
    const key = await options.keys.keepHidden({
      label: KEY_LABEL,
      value: Buffer.from(issued.refreshToken, "utf8"),
    });
    /**
     * Whether a revoke of this grant would end a sign-in an account keeps;
     * before Gmail says whose it is, any account's on the same client.
     */
    const grantStands = (account: string | undefined) => shared.grantKept(account, own?.id);
    // A wait that ended (Cancel, another sign-in, the time limit) undoes only
    // this attempt and keeps the sign-in it would have replaced. Google is told
    // to forget the grant only when no earlier sign-in stands on it, since
    // forgetting it can end the earlier one's key too.
    const ended = async (account?: string): Promise<never> => {
      if (!earlier && !grantStands(account)) await shared.revoke(issued.accessToken);
      if (key) await options.keys.forgetHidden(key);
      throw new Error(m.integrationsSignInCancelled());
    };
    // A failure is final only once it takes the wait: then nothing ends the
    // wait while Google forgets the grant and the earlier sign-in goes, and
    // the failure's words are what the person reads.
    // Before Gmail says whose account it is, the grant may be another row's
    // on the same client, so Google is told to forget it only when none is.
    const forget = async (words: string): Promise<never> => {
      if (!settle()) return ended();
      if (!shared.grantKept(undefined, own?.id, self)) await shared.revoke(issued.accessToken);
      if (key) await options.keys.forgetHidden(key);
      // A failed sign-in leaves none, as a replaced key always did; nothing is renewed to revoke it.
      await forgetSignIn(earlier, undefined, false);
      options.changed();
      throw new Error(words);
    };
    // A computer without Secrets, or with it locked, keeps no sign-in: Google forgets it too.
    if (!key) return forget(options.keys.shown() ? SECRETS_LOCKED : NO_SECRETS);
    if (!issued.scopes.includes(GMAIL_SCOPE))
      return forget(
        "Google did not grant the Gmail permission. Sign in again and press Select all on Google's page.",
      );
    // Drive may stay unticked: the sign-in keeps Gmail and Calendar (the captain's answer 2a on INF-6447).
    if (!GOOGLE_REQUIRED_SCOPES.every((scope) => issued.scopes.includes(scope)))
      return forget(
        "Google did not grant every Gmail and Calendar permission. Sign in again and press Select all on Google's page.",
      );
    let profile: Answer | undefined;
    try {
      const response = await fetchImpl(`${gmailRoot}/profile`, {
        redirect: "error",
        headers: { accept: "application/json", authorization: `Bearer ${issued.accessToken}` },
        signal: AbortSignal.any([signal, timeout()]),
      });
      profile = {
        status: response.status,
        body: (await response.json().catch(() => ({}))) as Record<string, unknown>,
      };
    } catch {
      profile = undefined;
    }
    const account = profile?.status === 200 ? profile.body.emailAddress : undefined;
    if (typeof account !== "string" || !account)
      return forget(
        `Signed in, but Gmail did not say whose account it is${
          profile ? ` (${errorOf(profile.body).message ?? `status ${profile.status}`})` : ""
        }. Try again.`,
      );
    const decision = decide(account, earlier);
    if ("refuse" in decision) {
      // Another account keeps this account's sign-in: it stays, and so does the grant it stands on.
      if (!settle()) return ended(account);
      if (!grantStands(account)) await shared.revoke(issued.accessToken);
      await options.keys.forgetHidden(key);
      throw new Error(decision.refuse);
    }
    if ("other" in decision) {
      // Held for the person's answer; this account's own sign-in stays as it was.
      if (!settle()) return ended(account);
      return { other: { account, key, issued, ...(own ? { own } : {}) } };
    }
    waits.clear();
    await letGo();
    if (!settle()) return ended();
    access = { token: issued.accessToken, expiresAt: issued.expiresAt };
    store.write({
      account,
      scopes: issued.scopes,
      expiresAt: issued.expiresAt,
      health: "ok",
      signedInAt: options.now(),
      key,
      ...(own ? { client: own.id } : {}),
      ...endOf(own, issued.endsAt),
    });
    // Google took the client again, so an earlier refusal no longer stands.
    const current = clients.read();
    if (own && current?.id === own.id && current.refused) {
      const { refused: _cleared, ...keptClient } = current;
      clients.write(keptClient);
    }
    // The sign-in this one replaces: its key goes, and an earlier version's file with it.
    if (earlier?.key && earlier.key !== key) await options.keys.forgetHidden(earlier.key);
    try {
      moved?.remove();
    } catch {
      // Nothing reads it again.
    }
    await settled();
    return { kept: true };
  };

  /**
   * The sign-in answers once its first check does, or after a short wait, so the row's first
   * reading already says what Google refuses; later answers reach the row on their own (`heard`).
   */
  const settled = () =>
    new Promise<void>((resolve) => {
      const cancel = schedule(resolve, GOOGLE_SIGN_IN_PROBE_WAIT_MS);
      void probe().finally(() => {
        cancel();
        resolve();
      });
    });

  const self = {
    id: place.id,
    place,
    store,
    clients,
    /** The sign-in, or none. */
    record: () => store.read(),
    /** The client view this account's row shows, or the setup of an account not yet signed in. */
    clientView: (): IntegrationClientView => {
      const own = clients.read();
      const record = store.read();
      const mcp = mcpFact();
      return {
        kept: own !== undefined,
        ...(own?.refused ? { refused: own.refused.error } : {}),
        ...(record?.endsAt !== undefined ? { endsAt: record.endsAt } : {}),
        ...(options.client ? { runClient: true as const } : {}),
        ...(record && mcp ? { mcp } : {}),
        ...(record && !hasDrive(record) ? { withoutDrive: true as const } : {}),
      };
    },
    /** This account's row, when it is signed in. */
    connection: (): IntegrationConnection | undefined => {
      const record = store.read();
      if (!record) return undefined;
      return {
        id: place.id,
        account: record.account,
        // A sign-in made with Infinitary's retired client has nothing to renew it.
        health: !record.client && !runClient ? "needs_reauth" : record.health,
        ...(everyServiceBlocked(record) ? { blocked: true as const } : {}),
        actions: actionsOf(record),
        events: eventsOf(record),
      };
    },
    /**
     * The client this account's lasting key `ref` renews as, for the
     * broker: only the key this account's own sign-in names, never one a
     * caller made up.
     */
    renewsWith: (ref: string): RenewingClient | undefined => {
      const record = store.read();
      return record?.key === ref ? renewingClient(record) : undefined;
    },
    keepClient,
    signIn,
    adopt,
    /** Everything the policy refuses, before a sign-in opens the browser. */
    blocked: () => everyServiceBlocked(),
    /** The one move at start, for the first account only (`MovedGoogleKeys`). */
    moveKeys: async () => {
      if (!moved?.present()) return;
      if (!store.read()) {
        // No sign-in to move it to: the earlier file only goes.
        try {
          moved.remove();
        } catch {
          // Nothing reads it again.
        }
        return;
      }
      await lastingKey().catch(() => {});
    },
    check: async () => {
      if (!store.read()) return;
      // The captain may have marked the client since: a refused key is renewed once more.
      agentRefused = undefined;
      stopFollowUps();
      // The health and refusals it finds are kept; the row shows them.
      await probe();
      followUp();
    },
    remove: async () => {
      const token = access?.token;
      const forgotten = forgetSignIn(store.read(), token, true, true);
      // With an access key in memory, Google is told before Settings answers;
      // a renewal to make one may wait on the captain, so it follows instead.
      if (token) await forgotten;
      else void forgotten;
    },
    redact: (text: string) => (access ? text.split(access.token).join(REDACTED) : text),
    /** The access key in memory, for the binding's own redaction. */
    accessToken,
    call: async (
      action: string,
      input: unknown,
      caller: IntegrationCaller,
      confirmed?: IntegrationConfirmed,
    ): Promise<IntegrationAnswer> => {
      const record = store.read();
      if (!record) throw new Error(SIGN_IN_AGAIN);
      // A kept ask the captain clicks can outlive the sign-in it was asked under.
      if (DRIVE_WIDE_ACTIONS.some((spec) => spec.name === action) && !hasDrive(record))
        return { text: WITHOUT_DRIVE, refused: "refused" };
      return answered(action, () => {
        // One run across every service the action calls, so a retry after Google's
        // question takes the answers of the calls that finished before it, wherever they went.
        const run = googleRun(kept, confirmed);
        if (DOCS_ACTIONS.some((spec) => spec.name === action))
          return runDocsAction(drive.tools(run, caller), docs.tools(run, caller), action, input);
        if (SHEETS_ACTIONS.some((spec) => spec.name === action))
          return runSheetsAction(
            drive.tools(run, caller),
            sheets.tools(run, caller),
            action,
            input,
          );
        if (DRIVE_ACTIONS.some((spec) => spec.name === action))
          return runDriveAction(drive.tools(run, caller), action, input);
        return CALENDAR_ACTIONS.some((spec) => spec.name === action)
          ? runCalendarAction(calendar.tools(run, caller), record.account, action, input)
          : runGmailAction(gmail.tools(run, caller), action, input, gmailFiles);
      });
    },
    look: async (
      event: string,
      cursor: string | null,
      filter?: Record<string, string>,
    ): Promise<IntegrationLook> => {
      const record = store.read();
      if (!record) throw new Error(SIGN_IN_AGAIN);
      if (event === ANSWER_CHANGED)
        return lookAtAction(
          eventsOf(record).find((spec) => spec.name === ANSWER_CHANGED),
          (action, input) => self.call(action, input, { kind: "firstmate" }),
          cursor,
          filter,
        );
      return event === CALENDAR_CHANGED_EVENT.name
        ? lookForCalendar(calendar.tools(), record.account, cursor, options.now, filter)
        : lookForMail(gmail.tools(), record.account, cursor, options.now, filter);
    },
    close: letGo,
  };
  return self;
}
