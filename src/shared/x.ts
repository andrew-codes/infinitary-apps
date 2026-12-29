/**
 * X through the person's own X app (docs/integrations.md, "X"): X's hosted
 * MCP server lets no app register itself, so each person makes an app in
 * X's developer console and signs in with it as an MCP server at X's
 * address, paying X from their own pay-per-use credits.
 */

/** X's hosted MCP server, which the setup connects and the binding knows by this address. */
export const X_MCP_ADDRESS = "https://api.x.com/mcp";

/** Whether an MCP server's address is X's, however its case or a trailing slash is written. */
export function isXAddress(address: string): boolean {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  const x = new URL(X_MCP_ADDRESS);
  return (
    url.protocol === x.protocol &&
    url.host === x.host &&
    url.username === "" &&
    url.password === "" &&
    // A query such as ?read_only=true is another connection, which the binding does not know.
    url.search === "" &&
    url.hash === "" &&
    url.pathname.replace(/\/+$/, "") === x.pathname
  );
}

/** The name an X row takes from the setup; a second account's row takes another. */
// i18n-exempt: a name, X's own in every language
export const X_NAME = "X";

/**
 * The scopes an X sign-in asks for, of those X's server names in its
 * documents' `scopes_supported`: reading posts and people, posting and
 * replying (the captain's answer on the X plan; X Chat, X's direct
 * messages, is encrypted end to end and stays out), with `offline.access` for a lasting key that renews. Nothing else.
 */
export const X_SCOPES: readonly string[] = [
  "tweet.read",
  "tweet.write",
  "users.read",
  "offline.access",
];

/** X's developer console, where the person makes the app and buys credits. */
export const X_CONSOLE_PAGE = "https://console.x.com";

/**
 * Where a person ends an app's access to their X account. X's sign-in
 * documents name no revocation address, so removing the row cannot end it.
 */
export const X_CONNECTED_APPS_PAGE = "https://x.com/settings/connected_apps";

/** The label X's words reach every agent under (docs/integrations.md, "Data from outside"). */
export const X_DATA_FENCE = "x-data";

/** How many days X's words stay in saved conversations (the captain's answer A on the X plan, as Google's). */
export const X_DATA_KEPT_DAYS = 30;

/** What a person calls X's words a pass replaces: the Data row's and the note's word. */
// i18n-exempt: saved in English and shown through the catalog's settingsOutsideDataXContent
export const X_CONTENT = "X content";
