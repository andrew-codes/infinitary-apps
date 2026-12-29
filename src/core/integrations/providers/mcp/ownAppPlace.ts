import type { CustomNetworkMode } from "@shared/customApi";
import * as m from "@shared/i18n/messages.generated";
import type { GivenKey, KeyPlaceRefused } from "../../../secrets/keyPlaces";
import type { IntegrationKeyField, IntegrationKeyTarget } from "../../binding";
import type { McpGivenApps } from "./givenApps";
import type { McpFetch } from "./guardedFetch";
import { type McpAppDestination, SIGN_IN_REQUEST_MS } from "./signIn";
import type { McpSavedServer, McpSavedSignIn } from "./store";

const CLIENT_ID_MAX = 1024;

/**
 * What a sign-in answers for a code it never issued once it took the app
 * itself. RFC 6749 §5.2 says `invalid_grant`; GitHub, Slack and X answer the
 * other words. Any other answer leaves the secret unproven.
 */
const TOOK_THE_APP = new Set([
  "invalid_grant",
  "bad_verification_code",
  "invalid_code",
  "invalid_request",
]);

/** Whether the sign-in at `to.token` knows this app and its secret. */
async function takesApp(
  to: McpAppDestination,
  clientId: string,
  secret: string,
  returnTo: string,
  fetchFn: McpFetch,
): Promise<boolean> {
  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code: "infinitary-check",
    code_verifier: "infinitary-check-infinitary-check-infinitary-check",
    redirect_uri: returnTo,
    ...(to.resource ? { resource: to.resource } : {}),
  });
  const headers: Record<string, string> = {
    accept: "application/json",
    "content-type": "application/x-www-form-urlencoded",
  };
  if (to.clientAuth === "client_secret_basic")
    // i18n-exempt: an HTTP header, never shown to a person
    headers.authorization = `Basic ${Buffer.from(`${clientId}:${secret}`, "utf8").toString("base64")}`;
  else {
    form.set("client_id", clientId);
    form.set("client_secret", secret);
  }
  const response = await fetchFn(to.token, {
    method: "POST",
    headers,
    body: form.toString(),
    redirect: "error",
    signal: AbortSignal.timeout(SIGN_IN_REQUEST_MS),
  });
  // A refused app is a 401 whatever its body says (RFC 6749 §5.2).
  if (response.status === 401) return false;
  const body: unknown = await response.json().catch(() => undefined);
  const error = body && typeof body === "object" && "error" in body ? body.error : undefined;
  return typeof error === "string" && TOOK_THE_APP.has(error);
}

/**
 * The secret of an app the person registered with a web MCP server's sign-in,
 * as a place a kept secret can go (docs/secrets.md, "The other places a key
 * goes"). It is tried and kept for the one token address the server's
 * documents name, and the person's next sign-in uses it with nothing typed.
 */
export function mcpOwnAppPlace(deps: {
  servers: () => readonly McpSavedServer[];
  signIns: () => readonly McpSavedSignIn[];
  saveSignIns: (next: McpSavedSignIn[]) => void;
  given: McpGivenApps;
  /** Where a server's own app sends its secret, read afresh from the server; throws words when it cannot. */
  destination: (server: {
    id?: string;
    name: string;
    address: string;
    network?: CustomNetworkMode;
  }) => Promise<McpAppDestination & { network: CustomNetworkMode }>;
  /** The web address a line runs at, written one way; undefined for a program or a line that cannot be read. */
  addressOf: (runs: string) => string | undefined;
  /** Why no server may be reached at this line, in words. */
  held: (runs: string, saved: McpSavedServer | undefined) => string | undefined;
  fetchUnder: (network: CustomNetworkMode) => McpFetch;
  returnTo: string;
  forget: (ref: string) => Promise<void>;
  keptIn: () => boolean;
  now: () => number;
  changed: (server: string | undefined) => void;
}): IntegrationKeyField {
  const { servers, signIns, given } = deps;

  const target = async (
    id: string | undefined,
    { client = "", address: typed }: Record<string, string>,
  ): Promise<IntegrationKeyTarget | KeyPlaceRefused> => {
    const clientId = client.trim();
    // i18n-exempt: served to the asking agent, which reads English
    if (!clientId || clientId.length > CLIENT_ID_MAX)
      return { refused: "with.client must be the app's client ID" };
    const saved = () => servers().find((entry) => entry.id === id);
    const server = saved();
    if ((id === undefined) === (typed === undefined))
      return {
        // i18n-exempt: served to the asking agent, which reads English
        refused: "name a saved server, or give with.address for one not added yet, never both",
      };
    const runs = server?.runs ?? typed ?? "";
    const address = deps.addressOf(runs);
    if (!address || !deps.keptIn() || !given.readWhole)
      return {
        // i18n-exempt: served to the asking agent, which reads English
        refused: address
          ? "this computer cannot keep a server's sign-in now"
          : "the server runs at no web address, so it has no sign-in; name connection and variable instead",
      };
    const held = deps.held(runs, server);
    if (held) return { refused: held };
    const name = server?.name ?? new URL(address).host;
    let to: Awaited<ReturnType<typeof deps.destination>>;
    try {
      to = await deps.destination({
        ...(id === undefined ? {} : { id }),
        name,
        address,
        ...(server?.network ? { network: server.network } : {}),
      });
    } catch (error) {
      return { refused: error instanceof Error ? error.message : String(error) };
    }
    const signedIn = () => signIns().find((entry) => entry.id === id && entry.ownApp);
    const waiting = () => given.of(id, address);
    return {
      name,
      field: m.integrationsSlackSetupClientSecret(),
      sentTo: [new URL(to.token).origin],
      adds: false,
      replaces: signedIn()?.clientKey !== undefined || waiting() !== undefined,
      details: [{ name: m.integrationsSlackSetupClientId(), value: clientId }],
      at: () => ({
        server: id ?? null,
        runs: saved()?.runs ?? address,
        client: clientId,
        token: to.token,
        signedIn: signedIn()?.clientKey ?? null,
        waiting: waiting()?.clientKey ?? null,
      }),
      give: async (key: GivenKey) => {
        const secret = key.value.toString("utf8");
        if (!(await takesApp(to, clientId, secret, deps.returnTo, deps.fetchUnder(to.network))))
          // i18n-exempt: the give answers its own words, and this only ends it
          throw new Error("The sign-in did not take this app's secret.");
        const clientKey = await key.keep(`${name} sign-in app`);
        const current = signedIn();
        // The app it signed in with: the next renewal uses the new secret, with no sign-in again.
        if (current?.clientId === clientId && current.token === to.token) {
          deps.saveSignIns(
            signIns().map((entry) =>
              entry === current
                ? { ...entry, clientAuth: to.clientAuth, clientKey, rawKey: true as const }
                : entry,
            ),
          );
          if (current.clientKey) await deps.forget(current.clientKey);
        } else
          await given.take({
            ...(id === undefined ? {} : { server: id }),
            address,
            issuer: to.issuer,
            ...(to.resource ? { resource: to.resource } : {}),
            token: to.token,
            clientId,
            clientAuth: to.clientAuth,
            clientKey,
            givenAt: deps.now(),
          });
        deps.changed(id);
      },
    };
  };

  return {
    id: "mcp-app",
    // i18n-exempt: served to the asking agent, which reads English
    takes:
      "the client secret of an app the captain registered with a web MCP server's sign-in; with: client (its client ID); name: a saved server, or with: address for one not added yet, which the captain then signs in to",
    settings: ["client", "address"],
    target,
    holding: (refs) => [
      ...signIns().flatMap((entry) =>
        entry.clientKey && refs.includes(entry.clientKey) ? [entry.id] : [],
      ),
      ...given
        .all()
        .flatMap((app) => (refs.includes(app.clientKey) ? [app.server ?? app.address] : [])),
    ],
  };
}
