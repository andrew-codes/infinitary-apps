import { join } from "node:path";
import type { FmEvent } from "@shared/events";
import { forgeOf, GITHUB_COM, kindOfHost } from "@shared/forge";
import { accountWaitTarget, hostOfSignInKey } from "@shared/forgeAccounts";
import { type ChangeRequestKind, changeRequestHostAt, changeRequestKind } from "@shared/forgeKinds";
import {
  type ForgeChangeRow,
  type ForgeChangesView,
  type ForgeProject,
  type ForgeProjectListing,
  forgeSignInCardId,
} from "@shared/forges";
import type { ProjectBlock } from "@shared/projectBlocks";
import type { HostCapabilities } from "../host";
import type { CrewSupervisor } from "../orchestrator/crewSupervisor";
import type { FirstmateAgentOptions } from "../orchestrator/firstmateAgent";
import type { AppPaths } from "../paths";
import type { TrackingStore } from "../releaseTracking";
import type { TaskService } from "../tasks/taskService";
import type { RepoRegistry } from "../workspace/repoRegistry";
import { FIRST_READS_FILE, FirstReads } from "./firstReads";
import {
  type Forge,
  ForgeAllowanceSpent,
  ForgeError,
  type ForgeLocation,
  type ProjectReading,
} from "./forge";
import { githubCliFor } from "./githubCli";
import { forgeHealthNoteLine } from "./healthNote";
import { HostCalls } from "./hostCalls";
import {
  conditionalGets,
  createForgeResolver,
  type ForgeBindings,
  forgeSignInProviders,
  forgeSignInServers,
  isSignInForgeFailure,
  remoteProjectsText,
} from "./index";
import { type ProjectAsk, ProjectBlocks } from "./projectBlocks";
import { BitbucketForge } from "./providers/bitbucket/bitbucketForge";
import { readBitbucketOpenChanges } from "./providers/bitbucket/changes";
import { bitbucketApiBaseFor } from "./providers/bitbucket/client";
import { readDataCenterOpenChanges } from "./providers/bitbucket/dataCenterChanges";
import { bitbucketDataCenterBaseFor } from "./providers/bitbucket/dataCenterClient";
import { DataCenterForge } from "./providers/bitbucket/dataCenterForge";
import { readOpenChanges } from "./providers/github/changes";
import { GitHubForge, githubApiBaseFor } from "./providers/github/githubForge";
import { GitHubWatchFacts } from "./providers/github/watchReads";
import { readGitLabOpenChanges } from "./providers/gitlab/changes";
import { gitlabApiBaseFor } from "./providers/gitlab/client";
import { GitLabForge } from "./providers/gitlab/gitlabForge";
import { CALLS_LOG } from "./signInStore";
import { type ForgeHealthChange, ForgeSignInStore, ForgeSignIns } from "./signIns";
import { StarRead } from "./starRead";

/**
 * The home's wiring where projects live (git integration PRs 1.1-1.3,
 * docs/forge.md): the app's own sign-ins, GitHub's device flow into
 * userData/forges/<host>/, the only GitHub sign-in the app ever reads, and a
 * key the person makes on each host on their own server (GitHub Enterprise;
 * "Hosts on your own server"). Optional by the captain's standing
 * constraint - nothing asks for one until a listing, a private clone or a
 * proposed change needs it. The dev/e2e endpoint overrides are read only by
 * an unpackaged app. The provider files are fenced to this folder, so this
 * is where the app's GitHub and GitLab forges are built.
 */
export type HomeForges = {
  /** The app's own sign-ins where projects live (PR 1.2): optional, one per host. */
  signIns: ForgeSignIns;
  /** How many calls each sign-in has left, which paces the watches (`WatchGate`). */
  calls: HostCalls;
  /** Each project's forge, by its host's kind; a kind with none here is a plain Git host. */
  forgeFor: ReturnType<typeof createForgeResolver>;
  /** A host's own GitHub or GitLab, with no project: what the gateway reads and writes as the account. */
  accountForge: (host?: string) => Forge;
  /**
   * What the first mate's own tools ask of where projects live (PR 1.2):
   * locate_project's listing, and the refusal a clone gets from a host
   * whose sign-in the app lacks.
   */
  access: NonNullable<FirstmateAgentOptions["forges"]>;
  /** The person's open proposed changes where their projects live: the `forge.changes` read. */
  changes: () => Promise<ForgeChangesView>;
  /** The projects on a host the app knows, as its sign-in lists them. */
  projects: (host: string) => Promise<ForgeProject[]>;
  /** The same, and whether the listing read every project or stopped at its page budget. */
  projectsListed: (host: string) => Promise<ForgeProjectListing>;
  /**
   * The account a project at `origin` is added with (docs/forge.md,
   * "Several accounts on one host"): none to write while its host holds one
   * account; the only account that can open it; of several, the only one
   * that can push there; else the accounts to choose between, or none that
   * can open it.
   */
  accountToAdd: (origin: string) => Promise<AccountToAdd>;
  /**
   * Whether the person's sign-in opens a project, and the organization that
   * stops it (docs/forge.md, "An organization that blocks the app"). With no
   * account named, the one the project at that address records is asked.
   */
  projectReading: (origin: string, ask?: ProjectAsk) => Promise<ProjectReading>;
  /** The organization alone, for a reader that acts on nothing else. */
  projectBlock: (origin: string, ask?: ProjectAsk) => Promise<ProjectBlock | undefined>;
  /** Reads the person's star on the project when one is due (`StarRead`); settles whatever GitHub answers. */
  readStar: () => Promise<void>;
  /** The integrations read the github.com sign-in: each change to the sign-ins is one of theirs. */
  attachIntegrations: (changed: () => void) => void;
  /**
   * A sign-in where projects live, as the captain meets it (PR 1.2), once
   * the crew holds the stack; then the first read of every sign-in.
   */
  attachCrew: (crew: {
    supervisor: Pick<
      CrewSupervisor,
      | "cards"
      | "resumeForgeSignInTasks"
      | "finishCardForgeSignIn"
      | "forgeSignInWaits"
      | "organizationWaits"
    >;
    tasks: Pick<TaskService, "listLive">;
    broadcastEvent: (event: FmEvent) => void;
    /** The version tracking record, where the star ask keeps the github.com sign-in's answer. */
    settings: TrackingStore;
    /** Retries failed project-setup clones waiting on `host`; returns how many resumed. */
    resumeProjectSetups?: (host: string) => Promise<number>;
  }) => void;
};

/**
 * The account a pasted project is added with, from the accounts on its host
 * that can open it (docs/forge.md, "Several accounts on one host"): the only
 * one, else the only one of them that can push; otherwise the person picks.
 */
export function accountOpening(
  opens: readonly { user: string; login: string | null; canPush?: boolean | undefined }[],
):
  | { kind: "use"; account: string }
  | { kind: "choose"; accounts: { user: string; login: string | null }[] }
  | { kind: "none" } {
  const only = (from: readonly { user: string }[]) =>
    from.length === 1 ? from[0]?.user : undefined;
  const one = only(opens) ?? only(opens.filter((entry) => entry.canPush === true));
  if (one) return { kind: "use", account: one };
  if (opens.length === 0) return { kind: "none" };
  return { kind: "choose", accounts: opens.map(({ user, login }) => ({ user, login })) };
}

/** What `accountToAdd` answers. */
export type AccountToAdd =
  | { kind: "use"; account?: string }
  | { kind: "choose"; accounts: { user: string; login: string | null }[] }
  /** `block`: the organization that stops one of the accounts, where the host names it. */
  | { kind: "none"; host: string; block?: ProjectBlock }
  /** An account's read failed for another reason than not finding the project: nothing is known. */
  | { kind: "unknown"; host: string };

export function startHomeForges(options: {
  host: Pick<HostCapabilities, "app">;
  paths: Pick<AppPaths, "forgesDir">;
  repos: RepoRegistry;
  /** The sign-ins' view, pushed to the window on each change. */
  push: (view: ReturnType<ForgeSignIns["view"]>) => void;
  /**
   * Waited on before a merge or an opened change, which cannot be taken back
   * (`SettledBeforeAct`, docs/devices.md "Before an act that cannot be undone").
   */
  beforeAct?: () => Promise<void>;
}): HomeForges {
  const { host, paths, repos } = options;
  const forgeEndpoints = { packaged: host.app.packaged };
  // Every GitHub read the app makes, through one store of answers GitHub
  // tagged: an unchanged answer is a 304 that spends no allowance (INF-2149).
  const githubReads = conditionalGets();
  // How many calls each sign-in has left, from every answer the forges below hear.
  // Each hour's highest count goes to a file: a packaged app's console reaches none.
  const signInStore = new ForgeSignInStore(paths.forgesDir);
  const hostCalls = new HostCalls({
    log: (line) => {
      try {
        signInStore.appendHealth(line, CALLS_LOG);
      } catch (caught) {
        console.warn("[forge] could not write the calls log:", caught);
      }
    },
  });
  const watchFacts = new GitHubWatchFacts();
  const firstReads = new FirstReads(join(paths.forgesDir, FIRST_READS_FILE));
  let onForgeHealth: (change: ForgeHealthChange) => void = () => {};
  let onForgeRenewed: (key: string) => void = () => {};
  let integrationsChanged: () => void = () => {};
  let starRead: StarRead | undefined;
  // The projects a sign-in serves: each on its host whose account it holds (`keyServing`).
  const projectsServedBy = (key: string) => {
    const forgeHost = hostOfSignInKey(key);
    return repos
      .list()
      .filter(
        (repo) =>
          repo.host?.name === forgeHost &&
          forgeSignIns.keyServing({ host: forgeHost, account: repo.forgeAccount }) === key,
      );
  };
  const projectsOnForge = (key: string) => projectsServedBy(key).length;
  const forgeSignIns = new ForgeSignIns({
    store: signInStore,
    providers: forgeSignInProviders({ ...forgeEndpoints, githubFetch: githubReads }),
    servers: forgeSignInServers({ ...forgeEndpoints, githubFetch: githubReads }),
    projectHosts: () => repos.projectServers(),
    // A host now known: its projects stamped plain Git hosts are its kind's.
    onSignedIn: (known) => repos.stampKnownHosts([known]),
    // A second account arrives: each project there keeps the one it used.
    onAccountAdded: (forgeHost, account) => repos.stampAccount(forgeHost, account),
    // Its account goes: each project that used it without recording it waits for it.
    onAccountRemoved: (forgeHost, account) => repos.stampAccount(forgeHost, account),
    recordsNoAccount: (forgeHost) =>
      repos.hosts().some((row) => row.host?.name === forgeHost && !row.account),
    projectsOn: (forgeHost) => projectsOnForge(forgeHost),
    push: (view) => {
      options.push(view);
      integrationsChanged();
    },
    onHealthChange: (change) => onForgeHealth(change),
    onRenewed: (forgeHost) => onForgeRenewed(forgeHost),
    // A GitHub host may sign in through the person's own GitHub CLI instead (docs/forge.md).
    cli: githubCliFor(forgeEndpoints),
    log: (message) => console.info(message),
  });
  // A host known by a sign-in on file, or a `.ghe.com` host by its name,
  // whose projects an earlier run stamped plain Git hosts.
  repos.stampKnownHosts(forgeSignIns.knownHosts());
  // A project's Account takes only an account signed in on its host.
  repos.knowForgeAccounts((forgeHost) =>
    forgeSignIns.accounts(forgeHost).flatMap((account) => (account.user ? [account.user] : [])),
  );
  /**
   * Every request a forge sends goes through one sign-in, asked at each
   * request (docs/forge.md, "Several accounts on one host"): the one the
   * location names, else the project's account's (`keyServing`). None, and
   * the request is not sent: a project never borrows another account.
   */
  const signInOf = (location: ForgeLocation, forgeHost: string) =>
    location.signIn ?? forgeSignIns.keyServing({ host: forgeHost, account: location.account });
  const through = (location: ForgeLocation, forgeHost: string) => ({
    token: async () => {
      const key = signInOf(location, forgeHost);
      return key ? forgeSignIns.token(key) : undefined;
    },
    onSignInRejected: () => {
      const key = signInOf(location, forgeHost);
      if (key) forgeSignIns.rejected(key);
    },
  });
  const keyed = <T extends Forge>(forge: T, location: ForgeLocation, forgeHost: string): T => {
    const signIn = () => signInOf(location, forgeHost);
    forge.signInKey = signIn;
    forge.signInStamp = () => {
      const key = signIn();
      const held = forgeSignIns.accounts(forgeHost).find((account) => account.key === key);
      return held && `${held.key} ${held.user ?? ""} ${held.createdAt}`;
    };
    if (forge.api) forge.api.calls = hostCalls.share(signIn);
    return forge;
  };
  const githubForge = (location: ForgeLocation) => {
    const forgeHost = location.host ?? GITHUB_COM;
    const apiBaseUrl = githubApiBaseFor(forgeHost, forgeEndpoints);
    const signIn = () => signInOf(location, forgeHost);
    return keyed(
      new GitHubForge(location, {
        fetch: hostCalls.hearing("github", signIn, apiBaseUrl, githubReads),
        watchFacts,
        firstReads,
        ...through(location, forgeHost),
        apiBaseUrl,
      }),
      location,
      forgeHost,
    );
  };
  const gitlabForge = (location: ForgeLocation) => {
    const forgeHost = location.host ?? "gitlab.com";
    const apiBaseUrl = gitlabApiBaseFor(forgeHost, forgeEndpoints);
    return keyed(
      new GitLabForge(location, {
        fetch: hostCalls.hearing("gitlab", () => signInOf(location, forgeHost), apiBaseUrl),
        ...through(location, forgeHost),
        apiBaseUrl,
      }),
      location,
      forgeHost,
    );
  };
  const bitbucketForge = (location: ForgeLocation): Forge => {
    const forgeHost = location.host ?? "bitbucket.org";
    // Any address but bitbucket.org is a Bitbucket Data Center server, whose
    // limit refills by the second: no hour to share, so its calls are not counted.
    if (forgeHost !== "bitbucket.org")
      return keyed(
        new DataCenterForge(location, {
          ...through(location, forgeHost),
          serverUrl: bitbucketDataCenterBaseFor(forgeHost, forgeEndpoints),
        }),
        location,
        forgeHost,
      );
    const apiBaseUrl = bitbucketApiBaseFor(forgeHost, forgeEndpoints);
    return keyed(
      new BitbucketForge(location, {
        fetch: hostCalls.hearing("bitbucket", () => signInOf(location, forgeHost), apiBaseUrl),
        ...through(location, forgeHost),
        apiBaseUrl,
      }),
      location,
      forgeHost,
    );
  };
  // Which forge serves each kind of host: GitHub's and GitLab's, each on its
  // public host and on the person's own server, and Bitbucket's, Cloud's at
  // bitbucket.org and Data Center's on a server. A kind with none here is a
  // plain Git host.
  const kindForges: Record<ChangeRequestKind, (location: ForgeLocation) => Forge> = {
    github: githubForge,
    gitlab: gitlabForge,
    bitbucket: bitbucketForge,
  };
  const forgeBindings: ForgeBindings = kindForges;
  const resolve = createForgeResolver(forgeBindings);
  const beforeAct = options.beforeAct;
  const forgeFor: ReturnType<typeof createForgeResolver> = beforeAct
    ? (repo, fallbackDir) => settledFirst(resolve(repo, fallbackDir), beforeAct)
    : resolve;
  const blocks = new ProjectBlocks({
    signIns: forgeSignIns,
    packaged: host.app.packaged,
    fetchFor: (key, apiBaseUrl) => hostCalls.hearing("github", () => key, apiBaseUrl, githubReads),
  });
  const projectReading: HomeForges["projectReading"] = (origin, ask = {}) => {
    const where = forgeOf(origin, forgeSignIns.knownHosts());
    const account =
      ask.account ??
      repos.list().find((repo) => {
        const lives = forgeOf(repo.origin, forgeSignIns.knownHosts());
        return (
          lives.host === where.host &&
          lives.owner?.toLowerCase() === where.owner?.toLowerCase() &&
          lives.name?.toLowerCase() === where.name?.toLowerCase()
        );
      })?.forgeAccount;
    return blocks.read(origin, { ...ask, ...(account ? { account } : {}) });
  };
  const projectBlock: HomeForges["projectBlock"] = async (origin, ask) => {
    const reading = await projectReading(origin, ask);
    return reading.reads === "blocked" ? reading.block : undefined;
  };
  /** A host's forge with no project, through one sign-in: `target`'s key, or the host's first account. */
  const forgeOnHost = (
    target: string,
  ):
    | (Pick<Forge, "listProjects" | "listProjectsPaged" | "findProject"> & {
        nestedNamespace?: boolean;
      })
    | undefined => {
    const forgeHost = hostOfSignInKey(target);
    const kind = kindOfHost(forgeHost, forgeSignIns.knownHosts());
    const signIn = target === forgeHost ? (forgeSignIns.keyOn(forgeHost) ?? forgeHost) : target;
    return forgeBindings[kind]?.({ kind, host: forgeHost, dir: "", signIn });
  };
  const projectsListed = async (target: string): Promise<ForgeProjectListing> => {
    const forgeHost = hostOfSignInKey(target);
    const forge = forgeSignIns.view().hosts.some((entry) => entry.host === forgeHost)
      ? forgeOnHost(target)
      : undefined;
    if (!forge)
      throw new Error(
        "This app does not know that project host yet. Ask your first mate to add it.",
      );
    return forge.listProjectsPaged
      ? forge.listProjectsPaged()
      : { projects: await forge.listProjects(), complete: true };
  };
  const access: HomeForges["access"] = {
    remoteProjects: (name: string, foundLocally: boolean) =>
      remoteProjectsText({
        name,
        foundLocally,
        blockOn: (forgeHost, key, fullName) =>
          blocks.on(`https://${forgeHost}/${fullName}`, { signIn: key }),
        // Each account lists what it can open: a host with several is read once per account.
        hosts: forgeSignIns.view().hosts.flatMap((entry) => {
          const keys = forgeSignIns.accounts(entry.host).map((account) => account.key);
          return (keys.length > 0 ? keys : [entry.host]).flatMap((key) => {
            const forge = forgeOnHost(key);
            if (!forge) return [];
            const login = forgeSignIns.loginOf(key);
            return [
              {
                host: entry.host,
                key,
                name: keys.length > 1 && login ? `${entry.name} (${login})` : entry.name,
                signedIn: forgeSignIns.isSignedIn(key),
                login,
                list: async () =>
                  forge.listProjectsPaged
                    ? forge.listProjectsPaged()
                    : { projects: await forge.listProjects(), complete: true },
                ...(forge.findProject ? { find: forge.findProject.bind(forge) } : {}),
                ...(forge.nestedNamespace ? { nestedNamespace: true } : {}),
              },
            ];
          });
        }),
      }),
    // The sign-in serving a project there: its own account's alone, else none.
    signInOn: (forgeHost: string, account?: string) => {
      const key = forgeSignIns.keyServing({ host: forgeHost, account });
      if (key) return forgeSignIns.signInOn(key);
      return forgeSignIns.nameOf(forgeHost) ? null : undefined;
    },
  };
  // The `forge.changes` panel read: every host with a sign-in, read with it
  // - github.com, each GitHub Enterprise host, gitlab.com, each GitLab
  // server and Bitbucket Cloud (a Bitbucket Data Center server is not read
  // here yet) - newest first across them. A host
  // that cannot be read this time answers nothing, never a guess.
  const changes = async (): Promise<ForgeChangesView> => {
    const hosts = forgeSignIns.view().signIns.flatMap((row) => {
      const kind = changeRequestKind(kindOfHost(row.host, forgeSignIns.knownHosts()));
      return kind ? [{ host: row.host, key: row.key ?? row.host, kind }] : [];
    });
    const openChanges: Record<
      ChangeRequestKind,
      (forgeHost: string, token: string, key: string) => Promise<ForgeChangeRow[]>
    > = {
      github: async (forgeHost, token, key) => {
        const apiBaseUrl = githubApiBaseFor(forgeHost, forgeEndpoints);
        try {
          return await readOpenChanges({
            host: forgeHost,
            token,
            apiBaseUrl,
            fetch: hostCalls.hearing("github", () => key, apiBaseUrl),
          });
        } catch (caught) {
          if (isSignInForgeFailure(caught)) forgeSignIns.rejected(key);
          throw caught;
        }
      },
      gitlab: (forgeHost, token, key) => {
        const apiBaseUrl = gitlabApiBaseFor(forgeHost, forgeEndpoints);
        return readGitLabOpenChanges({
          host: forgeHost,
          token: async () => token,
          apiBaseUrl,
          fetch: hostCalls.hearing("gitlab", () => key, apiBaseUrl),
          onSignInRejected: () => forgeSignIns.rejected(key),
        });
      },
      // Any address but bitbucket.org is a Bitbucket Data Center server.
      bitbucket: async (forgeHost, token, key) =>
        forgeHost !== "bitbucket.org"
          ? readDataCenterOpenChanges({
              host: forgeHost,
              token: async () => token,
              serverUrl: bitbucketDataCenterBaseFor(forgeHost, forgeEndpoints),
              onSignInRejected: () => forgeSignIns.rejected(key),
            })
          : readBitbucketOpenChanges({
              host: forgeHost,
              token: async () => token,
              apiBaseUrl: bitbucketApiBaseFor(forgeHost, forgeEndpoints),
              fetch: hostCalls.hearing(
                "bitbucket",
                () => key,
                bitbucketApiBaseFor(forgeHost, forgeEndpoints),
              ),
              onSignInRejected: () => forgeSignIns.rejected(key),
            }),
    };
    if (hosts.length === 0) return { signedIn: false, reachable: true, changes: [] };
    let reachable = true;
    const rows: ForgeChangeRow[] = [];
    // A change two accounts can both see is one change: it is listed once.
    const listed = new Set<string>();
    for (const { host: forgeHost, key, kind } of hosts) {
      const read = openChanges[kind];
      const token = await forgeSignIns.token(key);
      if (!token) continue;
      try {
        for (const row of await read(forgeHost, token, key)) {
          const same = `${forgeHost} ${row.url}`;
          if (listed.has(same)) continue;
          listed.add(same);
          rows.push(row);
        }
      } catch {
        reachable = false;
      }
    }
    rows.sort((a, b) => (b.updatedAt ?? "").localeCompare(a.updatedAt ?? ""));
    return { signedIn: true, reachable, changes: rows };
  };
  /**
   * The person's word for one account where projects live: the host's word
   * alone while it holds one account, and with the account's login once it
   * holds several, so a card or line names which account it means.
   */
  const accountPlace = (name: string, key: string, login?: string | null) =>
    forgeSignIns.accounts(hostOfSignInKey(key)).length > 1 && login ? `${name} (${login})` : name;
  return {
    signIns: forgeSignIns,
    calls: hostCalls,
    forgeFor,
    accountForge: (target = GITHUB_COM) => {
      // A host names its first account; a key names that account alone.
      const forgeHost = hostOfSignInKey(target);
      const signIn = target === forgeHost ? (forgeSignIns.keyOn(forgeHost) ?? forgeHost) : target;
      const kind =
        changeRequestHostAt(forgeHost)?.kind ??
        changeRequestKind(
          forgeSignIns.knownHosts().find((entry) => entry.host === forgeHost)?.kind,
        ) ??
        "github";
      return kindForges[kind]({ kind, host: forgeHost, dir: "", signIn });
    },
    access,
    changes,
    projects: async (forgeHost) => (await projectsListed(forgeHost)).projects,
    projectsListed,
    projectReading,
    projectBlock,
    accountToAdd: async (origin) => {
      const where = forgeOf(origin, forgeSignIns.knownHosts());
      const forgeHost = where.host;
      const held = forgeHost ? forgeSignIns.accounts(forgeHost) : [];
      // Nothing is written while a host holds one account: the project uses it.
      if (!forgeHost || held.length < 2 || !("owner" in where)) return { kind: "use" };
      const fullName = `${where.owner}/${where.name}`;
      let unknown = false;
      const read = await Promise.all(
        held.map(async (account) => {
          const project = await forgeOnHost(account.key)
            ?.findProject?.(fullName)
            .catch((caught: unknown) => {
              // A signed-out account, or one the host refuses it to (such as an organization's single sign-on), cannot open it; a spent allowance or any other failure says nothing either way.
              if (!cannotOpen(caught)) unknown = true;
              return null;
            });
          return project && account.user
            ? [{ user: account.user, login: forgeSignIns.loginOf(account.key), project }]
            : [];
        }),
      );
      if (unknown) return { kind: "unknown", host: forgeHost };
      const picked = accountOpening(
        read.flat().map(({ user, login, project }) => ({ user, login, canPush: project.canPush })),
      );
      if (picked.kind !== "none") return picked;
      const readings = await Promise.all(
        held.map((account) => blocks.on(origin, { signIn: account.key })),
      );
      const block = readings.find((each) => each !== undefined);
      return { kind: "none", host: forgeHost, ...(block ? { block } : {}) };
    },
    readStar: async () => {
      await starRead?.read();
    },
    attachIntegrations: (changed) => {
      integrationsChanged = changed;
    },
    attachCrew: ({ supervisor, tasks, broadcastEvent, settings, resumeProjectSetups }) => {
      // The star ask (docs/release-notes.md "The star ask"): read whenever
      // the github.com sign-in reads ok, so the next note, built offline at
      // startup, knows the answer, and when Settings' Community tab opens.
      const star = new StarRead({
        store: settings,
        signedIn: () => forgeSignIns.stateOf(forgeSignIns.keyOn(GITHUB_COM) ?? GITHUB_COM) === "ok",
        get: (path) => {
          const api = githubForge({ kind: "github", host: GITHUB_COM, dir: "" }).api;
          if (!api) return Promise.reject(new Error("GitHub's API is not reachable here"));
          return api.call("GET", path);
        },
        now: Date.now,
      });
      starRead = star;
      const waitingChangesOn = (key: string): number => {
        const onHost = new Set(projectsServedBy(key).map((repo) => repo.id));
        return tasks
          .listLive()
          .filter(
            (task) =>
              task.status === "active" &&
              task.repoId !== null &&
              onHost.has(task.repoId) &&
              (task.delivery?.changeLabel !== undefined || task.delivery?.prNumber !== undefined),
          ).length;
      };
      const onSignInReady = (key: string, forgeName?: string) => {
        const forgeHost = hostOfSignInKey(key);
        const user = forgeSignIns.userOf(key);
        supervisor.cards.hostCards.clearAuthDecisionCard(forgeSignInCardId(key));
        // A task waiting for this account by its number goes again too.
        if (user)
          supervisor.cards.hostCards.clearAuthDecisionCard(
            forgeSignInCardId(accountWaitTarget(forgeHost, user)),
          );
        // Another sign-in, or another way in, may open what an organization stopped.
        void supervisor.organizationWaits.recheck({ computerId: null });
        void supervisor
          .resumeForgeSignInTasks(forgeHost)
          .then(() =>
            user
              ? supervisor.resumeForgeSignInTasks(accountWaitTarget(forgeHost, user))
              : undefined,
          );
        void (async () => {
          const resumedSetups = (await resumeProjectSetups?.(forgeHost)) ?? 0;
          supervisor.finishCardForgeSignIn(forgeHost, forgeName, {
            suppressWake: resumedSetups > 0,
          });
        })().catch((caught: unknown) => {
          console.warn("[forge] sign-in resume failed:", caught);
        });
      };
      // A sign-in card saved before the waiting mark is a waiting task's only
      // where no sign-in is on file: the host's refusal needs one on file.
      // Presence alone: the sign-in file is never read for it.
      supervisor.forgeSignInWaits.readsSignIns((forgeHost) =>
        forgeSignIns.nameOf(forgeHost) === undefined ? undefined : forgeSignIns.present(forgeHost),
      );
      // The one host card when the host refused it - "sign in again", gone
      // the moment the host answers again - and a feed line when the host
      // cannot be reached, when a project lives there, or when a sign-in
      // succeeds. Nothing at all while nothing is signed in.
      onForgeHealth = (change) => {
        const key = change.key ?? change.host;
        const cardId = forgeSignInCardId(key);
        if (change.to === "needs_reauth") {
          supervisor.cards.hostCards.addForgeSignInCard(
            cardId,
            key,
            accountPlace(change.name, key, change.login),
            waitingChangesOn(key),
            { cli: forgeSignIns.wayOf(key) === "cli" },
          );
        } else if (change.to === "ok") {
          onSignInReady(key, change.name);
        } else if (change.to === "none") {
          supervisor.cards.hostCards.clearAuthDecisionCard(cardId);
        }
        if (key === forgeSignIns.keyOn(GITHUB_COM) && change.to === "ok") void star.read();
        const note = forgeHealthNoteLine(
          { ...change, name: accountPlace(change.name, key, change.login) },
          projectsOnForge(key),
        );
        if (note) broadcastEvent({ type: "firstmate_note", ...note });
      };
      // A short-lived sign-in renewed itself (health stays ok, so no change
      // above fires): a card a git refusal raised for the ended one comes
      // down, and the work it held goes again.
      onForgeRenewed = (key) => {
        onSignInReady(key, forgeSignIns.nameOf(key));
      };
      // The first read of every sign-in, at boot, below the UI - after the
      // health log dates this start and the sign-in on file.
      forgeSignIns.recordApp("start");
      void forgeSignIns.checkHealth();
    },
  };
}

/**
 * The forge with its acts that cannot be taken back - opening a change,
 * merging one, and merging past the rules - each waiting on `beforeAct`
 * first. Every read stays as it was.
 */
function settledFirst(forge: Forge, beforeAct: () => Promise<void>): Forge {
  const openChange = forge.openChange.bind(forge);
  const putIn = forge.putIn.bind(forge);
  forge.openChange = async (...args) => {
    await beforeAct();
    return openChange(...args);
  };
  forge.putIn = async (...args) => {
    await beforeAct();
    return putIn(...args);
  };
  const skipping = forge.putInSkippingRules?.bind(forge);
  if (skipping)
    forge.putInSkippingRules = async (...args) => {
      await beforeAct();
      return skipping(...args);
    };
  return forge;
}

/** A project read's failure that says the account cannot open the project, rather than nothing. */
function cannotOpen(caught: unknown): boolean {
  return (
    isSignInForgeFailure(caught) ||
    (caught instanceof ForgeError &&
      caught.failure === "permission" &&
      !(caught instanceof ForgeAllowanceSpent))
  );
}
