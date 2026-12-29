import { FORGE_SECTION_WORDS } from "@shared/forges";
import type { KeyPlace } from "../secrets/keyPlaces";
import type { ForgeSignIns } from "./signIns";

/** What the place reads and calls on the home's sign-ins. */
export type SignInPlaceReach = Pick<
  ForgeSignIns,
  | "keyServer"
  | "signInWithGivenKey"
  | "keepsInSecrets"
  | "keysHolding"
  | "valuesReplaced"
  | "accounts"
  | "signInOn"
  | "nameOf"
>;

/**
 * A kept secret given as a code host's access key (docs/secrets.md, "The
 * other places a key goes"). The host names the key's account before it is
 * kept: with a `name`, only that account's sign-in is replaced, and with
 * none, only a further account is added.
 */
export function signInPlace(signIns: SignInPlaceReach): KeyPlace {
  const loginOf = (key: string) => signIns.signInOn(key)?.login ?? undefined;
  return {
    id: "code-host",
    // i18n-exempt: served to the asking agent, which reads English
    takes:
      "with: address, the host's, and kind: github for GitHub Enterprise, gitlab or bitbucket; name, the login of the account whose key it replaces, or none to add an account",
    reads: ["name"],
    settings: ["address", "kind"],
    find({ name, with: settings }) {
      const { address, kind } = settings ?? {};
      // i18n-exempt: served to the asking agent, which reads English
      if (!address || !kind) return { refused: "it needs an address and a kind in with" };
      const found = signIns.keyServer({ address, kind });
      // i18n-exempt: served to the asking agent, which reads English
      if ("ok" in found)
        return {
          refused:
            found.problem === "public-host"
              ? "github.com signs in with a code in Settings, never a key"
              : "that address is no host of that kind",
        };
      if (!signIns.keepsInSecrets())
        // i18n-exempt: served to the asking agent, which reads English
        return { refused: "this computer keeps its sign-ins outside Secrets now" };
      const { host, server } = found;
      const replaces = name
        ? signIns
            .accounts(host)
            .map((account) => account.key)
            .find((key) => loginOf(key) === name)
        : undefined;
      // i18n-exempt: served to the asking agent, which reads English
      if (name && !replaces) return { refused: `no account ${name} is signed in there` };
      const api = server.apiBaseFor?.(host);
      const origins = [`https://${host}`, ...(api ? [new URL(api).origin] : [])];
      return {
        name: name ? `${server.signIn(host).name} (${name})` : server.signIn(host).name,
        field: FORGE_SECTION_WORDS.key,
        sentTo: [...new Set(origins)],
        adds: !replaces,
        replaces: replaces !== undefined,
        details: [{ name: FORGE_SECTION_WORDS.address, value: host }],
        at: () => ({
          host,
          kind: server.kind,
          origins,
          replaces: replaces ?? null,
          accounts: signIns.accounts(host).map(({ key, user, createdAt }) => ({
            key,
            user: user ?? null,
            createdAt,
          })),
        }),
        give: ({ value, keep }) =>
          signIns.signInWithGivenKey(
            { address, kind },
            { key: value.toString("utf8"), replaces, keep: (label) => keep(label) },
          ),
      };
    },
    holding: (refs) => signIns.keysHolding(refs).map((key) => signIns.nameOf(key) ?? key),
    replaced: (refs) => signIns.valuesReplaced(refs),
  };
}
