import { SdkHttpError, UnauthorizedError } from "@modelcontextprotocol/client";
import * as m from "@shared/i18n/messages.generated";
import { INTEGRATION_KIND_NAMES } from "@shared/integrations";
import type { KeyUnavailable } from "../../../secrets/requests";
import { PlaceError } from "../../binding";
import { McpAddressError } from "./guardedFetch";
import { clip, clipStart } from "./mcpActions";
import { McpRunsError } from "./runs";
import { McpSignInError } from "./signIn";

/** Lines of a failed program's own words shown when it stops before answering. */
const STDERR_LINES = 4;

/** A server could not be reached or started; the message says why in the person's words. */
export class McpConnectError extends PlaceError {}

/** A server's sign-in ended: the person signs in again in Settings. */
export class McpSignedOutError extends McpConnectError {}

/**
 * Why Secrets could not hand over a kept key, each reason in its own words;
 * only a key that is really gone advises removing the server or signing in
 * again, so a working connection is never advised away.
 */
export function unavailableWords(
  why: KeyUnavailable | undefined,
  name: string,
  gone: "remove" | "sign-in",
): string {
  switch (why) {
    case "not-ready":
      return m.integrationsMcpKeyNotReady();
    case "locked":
      return m.integrationsMcpKeyLocked();
    case "gone":
      return gone === "remove"
        ? m.integrationsMcpKeyGoneRemove({ name })
        : m.integrationsMcpKeyGoneSignIn({ name });
    default:
      return m.integrationsMcpKeyUnreadable();
  }
}

export function wordsOf(error: unknown, link?: { slack?: true; stderr: string }): string {
  if (
    error instanceof McpAddressError ||
    error instanceof McpRunsError ||
    error instanceof McpConnectError ||
    error instanceof McpSignInError
  )
    return error.message;
  if (
    error instanceof UnauthorizedError ||
    (SdkHttpError.isInstance(error) && [401, 403].includes(error.status))
  )
    return `The server asks for a sign-in, which an ${INTEGRATION_KIND_NAMES.mcp} added here cannot give yet.`;
  if (SdkHttpError.isInstance(error) && error.status === 404)
    return "Nothing answers at that address.";
  // Slack answers 400 to every request from an app whose MCP switch is off.
  if (link?.slack && SdkHttpError.isInstance(error) && error.status === 400)
    return m.integrationsSlackMcpOff();
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  if (code === "ENOENT") return "That program could not be found on this computer.";
  if (code && /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|ALTNAME/.test(code))
    return "The server's certificate could not be verified.";
  if (
    code &&
    ["ECONNREFUSED", "ENOTFOUND", "EHOSTUNREACH", "ECONNRESET", "ETIMEDOUT"].includes(code)
  )
    return "The server could not be reached.";
  // Its last few lines, since a program's last line alone is often only where its log went.
  const said = (link?.stderr ?? "")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(-STDERR_LINES)
    .join(" ");
  if (said) return `The program stopped before it answered. It said: ${clipStart(said, 400)}`;
  const message = error instanceof Error ? error.message : String(error);
  return `The server did not answer as an MCP server: ${clip(message, 200)}`;
}
