import { type ForgeKind, isPublicForgeHost, type KnownForgeHost } from "@shared/forge";
import { hostOfSignInKey } from "@shared/forgeAccounts";
import { isForgeHostName } from "@shared/forges";
import type { ForgeSignInStore } from "./signInStore";
import type { ForgeServer, ForgeSignInProvider } from "./signIns";

/**
 * The code hosts a computer knows and reaches, read from its own sign-ins
 * on file, the hosts the app offers and its projects' hosts: the same rule
 * at home and on a computer that runs work.
 */
export type ForgeHostSources = {
  store: ForgeSignInStore;
  providers: readonly Pick<ForgeSignInProvider, "host">[];
  servers?: readonly Pick<ForgeServer, "kind" | "hosts">[] | undefined;
  projectHosts?: (() => readonly KnownForgeHost[]) | undefined;
};

/**
 * The hosts on the person's own server a store's owner knows, each with
 * its kind (`ForgeSignIns.knownHosts`): each public host a kind of server
 * names, every one with a sign-in on file, and every one the person's
 * projects live on; a kind of server not offered is not known. The home
 * and a computer that runs work read the same rule over their own stores.
 */
export function forgeKnownHosts(sources: ForgeHostSources): KnownForgeHost[] {
  const offered = new Set(sources.providers.map((provider) => provider.host));
  const serverFor = (kind: string) => sources.servers?.some((server) => server.kind === kind);
  const known = new Map<string, ForgeKind>();
  for (const server of sources.servers ?? []) {
    for (const host of server.hosts ?? []) known.set(host, server.kind as ForgeKind);
  }
  // A host's accounts are one host: its first readable record names its kind.
  const filed = new Set<string>();
  for (const key of sources.store.keys()) {
    const host = hostOfSignInKey(key);
    if (offered.has(host) || filed.has(host)) continue;
    const facts = sources.store.facts(key);
    if (
      facts === "unreadable" &&
      sources.store.keys().some((other) => other !== key && hostOfSignInKey(other) === host)
    )
      continue;
    filed.add(host);
    // A sign-in on file that names no kind is GitHub's, the one kind that ever wrote one.
    const kind = (facts && facts !== "unreadable" ? facts.kind : undefined) ?? "github";
    if (serverFor(kind)) known.set(host, kind);
  }
  for (const entry of sources.projectHosts?.() ?? []) {
    if (offered.has(entry.host) || known.has(entry.host) || !isForgeHostName(entry.host)) continue;
    if (isPublicForgeHost(entry.host) || !serverFor(entry.kind)) continue;
    known.set(entry.host, entry.kind);
  }
  return [...known]
    .map(([host, kind]) => ({ host, kind }))
    .sort((a, b) => a.host.localeCompare(b.host));
}

/** The known hosts a store holds a readable sign-in for, any account's, read the same way at home and on a computer. */
export function forgeFiledHosts(sources: ForgeHostSources): string[] {
  const readable = new Set(
    sources.store
      .keys()
      .filter((key) => sources.store.readable(key) !== undefined)
      .map(hostOfSignInKey),
  );
  return forgeKnownHosts(sources)
    .map(({ host }) => host)
    .filter((host) => readable.has(host));
}

/**
 * The hosts git answers with a computer's own sign-in alone
 * (`ForgeSignIns.gitHosts`), on every computer: each host that offers the
 * code, each host with a sign-in on file, and with `servers` each host of a
 * server the app offers a sign-in to. A computer that runs work leaves the
 * last out: under a home too old to offer that server's sign-in, a project
 * there still clones with the computer's own git login.
 */
export function forgeGitHosts(sources: ForgeHostSources, options: { servers: boolean }): string[] {
  const filed = forgeFiledHosts(sources);
  return [
    ...new Set([
      ...sources.providers.map((provider) => provider.host),
      ...(options.servers ? (sources.servers ?? []).flatMap((server) => server.hosts ?? []) : []),
      ...filed,
    ]),
  ];
}
