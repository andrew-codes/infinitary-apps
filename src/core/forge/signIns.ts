import { existsSync } from "node:fs";
import {
  type ForgeKind,
  hostOfAddress,
  isPublicForgeHost,
  type KnownForgeHost,
  kindByName,
} from "@shared/forge";
import {
  firstAccountOn,
  type HeldAccount,
  hostOfSignInKey,
  isFirstSignInKey,
  type ProjectAccount,
  signInServingProject,
} from "@shared/forgeAccounts";
import {
  type CommitIdentity,
  type ForgeBrowserSignIn,
  type ForgeCliSignInResult,
  type ForgeKeySignIn,
  type ForgeKeySignInResult,
  type ForgeServerView,
  type ForgeSignInFlow,
  type ForgeSignInState,
  type ForgeStartProblem,
  type ForgesView,
  isForgeHostName,
} from "@shared/forges";
import type { HostCommitNames } from "../workspace/commitName";
import { forgeGitHosts, forgeKnownHosts } from "./forgeHostsOnFile";
import { GITHUB_CLI_KEPT_MS, type GitHubCli, type GitHubCliToken } from "./githubCli";
import {
  beforeSignOut,
  bySignInOrder,
  heldAccounts,
  placeNewSignIn,
  type SignInAccountReach,
  sameAccountOn,
  signedInWith,
} from "./signInAccounts";
import { SignInCustody } from "./signInCustody";
import {
  answerOf,
  isoOf,
  KEY,
  keptReading,
  lifetimeOf,
  messageOf,
  type Renewal,
  renewalNote,
  reread,
  serverOf,
  whoAmI,
} from "./signInReadings";
import {
  commitIdentityRevision,
  type ForgeSignInFacts,
  type ForgeSignInRecord,
  type ForgeSignInStore,
  keptKey,
  renews,
} from "./signInStore";
import type { ForgeSignInValues } from "./signInValues";

export { forgeFiledHosts, forgeGitHosts, forgeKnownHosts } from "./forgeHostsOnFile";
export {
  commitIdentityRevision,
  FORGETTING_FILE,
  type ForgeSignInRecord,
  ForgeSignInStore,
  forgeSignInKey,
  HEALTH_LOG,
  HEALTH_LOG_MAX_BYTES,
  RENEW_LEAD_MS,
  SIGN_IN_FILE,
} from "./signInStore";

/**
 * The app's own sign-ins where projects live (git integration PR 1.2,
 * `docs/forge.md`): a sibling of the account vault, never a row in the
 * provider catalog and never visible to routing. One sign-in per account,
 * under its key (`@shared/forgeAccounts`): the host's own name for its
 * first account, `<host>+<id>` for each further one (docs/forge.md,
 * "Several accounts on one host"):
 *
 *   userData/forges/<key>/             0700
 *       sign-in.json                   0600 { scopes, login, createdAt, id?, user?,
 *                                             secret? | sealed?, renews?,
 *                                             expiresAt?, refreshExpiresAt?,
 *                                             kind?, gitUser?, way?, program?,
 *                                             generation?, attributionGeneration?,
 *                                             token?, refreshToken? }
 *       commit-identity.json          0600 optional { generation, identity }
 *   userData/forges/health.log         0600 one dated line per change of health
 *   userData/forges/calls.log          0600 each hour's highest count of calls per limit
 *   userData/forges/first-reads.json   0600 when each pull request version was first read (`FirstReads`)
 *   userData/forges/forgetting.json    0600 entries a sign-out could not forget yet
 *
 * Where a computer keeps its sign-ins (`ForgeSignInValues`, docs/forge.md,
 * "Where a sign-in is kept"), the file holds no token: the lasting value -
 * the refresh token of a sign-in that renews, else the token - is a hidden
 * Secrets entry the file names by reference (`secret`), at the home, or a
 * seal under this computer's own native custody (`sealed`), on a computer
 * that runs work, and a renewed access token lives only in this service's
 * memory. A file with `token` holds its values itself: one an earlier
 * version wrote, one kept where no custody could take it, or one whose move
 * is under way. Each moves once (`move`): a reference is written first, then
 * the value goes into Secrets, then the token fields leave the file, so an
 * interrupted move repeats onto the same entry; a move that cannot finish
 * leaves the file as it was and is tried again on the next tick. A sign-in
 * that renews renews once right after its move, so the values the file held
 * stop working.
 *
 * One reader only: this service, for the forge's requests, the health read
 * and the app's git endpoint (`gitEndpoint/`), which adds the sign-in to
 * git's requests in the app's own process. The sign-in never rides
 * an environment variable, an argument, a log line, a timeline event or a
 * card. Signing out deletes the host's directory and forgets its entry; GitHub offers an OAuth
 * App with no secret no way to revoke a sign-in from the app, so the
 * person revokes it on GitHub's own page if they want it gone there too.
 *
 * Health follows the five-rule contract (`src/core/accounts/credentialHealth.ts`)
 * on the supervisor's tick: the host's answer to "who is this" is `ok`; its
 * refusal is `needs_reauth` only on proof - a sign-in with nothing to renew
 * it, a refused renewal, or a refusal that survived a real renewal; an
 * unreachable or rate-limited host is `unavailable` and retried; a store
 * the app cannot read is `unknown`.
 *
 * A short-lived sign-in (GitHub gives every OAuth App registered since
 * 2026-08-14 eight-hour sign-ins by default, `providers/github/oauth.ts`)
 * keeps its refresh token and renews itself: ahead of its end on the tick
 * and before a forge request, and once when the host refuses it. A refresh
 * token works once, so renewals run one at a time per host. The owner's
 * first sign-in died eight hours in because the app kept only the access
 * token (`docs/forge.md`).
 * Nothing here is ever required: with no sign-in there is nothing to check
 * and nothing to say.
 *
 * A key host - GitHub Enterprise, gitlab.com or a self-hosted GitLab
 * (`docs/forge.md`, "Hosts on your own server"), or bitbucket.org with an
 * Atlassian API token ("Bitbucket sign-in and projects") -
 * keeps its sign-in in the same file under its own name, with the kind of
 * host it is and the user name git gives it, read by the same two readers.
 * Without an application registered there, the person makes a key on the
 * host's own page and Settings hands it here
 * once (`signInWithKey`): the host is asked who the key is before it is
 * kept, and that same read is its health. The hosts this service knows
 * (`knownHosts`) are the public key hosts, the ones with a sign-in on file,
 * and the ones the
 * person's projects live on (`projectHosts`), each with its kind; a kind
 * of server plugs in as one more `ForgeServer`. GitLab also offers browser
 * sign-in with a public Application ID registered on that host, kept with
 * the sign-in so the same renewal owner can refresh it after a restart.
 *
 * A GitHub host may instead sign in through GitHub CLI (`docs/forge.md`,
 * "GitHub CLI's sign-in"), for a person whose organization blocks
 * third-party OAuth apps such as the app's: the file then names the way
 * (`cli`) and the program's path and holds no token. `token` asks that
 * program at the moment a sign-in is needed, keeps its answer a minute and
 * drops it on a refusal; the git helper asks it the same way. GitHub CLI
 * refreshes its own token, so nothing here renews it, and only the person
 * signs GitHub CLI in again. Everything above `token` stays as it is.
 *
 * Every change of health, every completed sign-in and every sign-out is one
 * dated line in `health.log` (and the console): the states and what the
 * host answered - its HTTP status, or why it could not be asked - and never
 * the sign-in. So are the app's start and quit, once anyone has signed in
 * here: whether a sign-in is on file and since when. A packaged app's
 * console reaches no file, and a clean 401 once left no trace of when the
 * host began refusing (the owner's first sign-in, revoked on GitHub while
 * the app was closed; `docs/forge.md`).
 */

/** What a host answers when asked who a sign-in is; `status` is its HTTP status, where it answered. */
export type ForgeWhoAmI =
  | {
      state: "ok";
      login: string;
      status?: number;
      scopes?: string[];
      /** The user name git gives this sign-in, where the host names one per person (Bitbucket Data Center). */
      gitUser?: string;
      /** The host's permanent number for the account, which a renamed login keeps. */
      user?: string;
      address?: CommitIdentity;
    }
  | { state: "rejected"; status?: number }
  | { state: "unavailable"; reason: string; status?: number };

export type ForgeDeviceCode = {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  expiresInS: number;
  intervalS: number;
};

/** A sign-in as the host hands it over; a short-lived one carries its lifetime and refresh token. */
export type ForgeIssued = {
  token: string;
  scopes: string[];
  refreshToken?: string;
  expiresInS?: number;
  refreshExpiresInS?: number;
};

export type ForgeDeviceResult =
  | ({ outcome: "signed-in" } & ForgeIssued)
  | { outcome: "expired" }
  | { outcome: "denied" }
  | { outcome: "cancelled" };

/**
 * One host's sign-in, as this service asks it (`providers/github/oauth.ts`):
 * a code the person enters on the host's page (`start`, `wait`), or, for a
 * host on the person's own server, a key the person makes there (`server`).
 */
export type ForgeSignInProvider = {
  host: string;
  name: string;
  /** A host on the person's own server: its kind and offered methods. */
  server?: ForgeServerView;
  applicationId?: string;
  start?: (signal?: AbortSignal) => Promise<ForgeDeviceCode>;
  wait?: (code: ForgeDeviceCode, signal: AbortSignal) => Promise<ForgeDeviceResult>;
  whoAmI: (token: string) => Promise<ForgeWhoAmI>;
  /** Renew a short-lived sign-in with its refresh token; a host without them has none. */
  renew?: (refreshToken: string) => Promise<ForgeRenewal>;
};

/**
 * A browser sign-in the host would not start, with the reason its answer
 * gave. The message names the status and OAuth error code only, never the
 * Application ID or the host's own text.
 */
export class ForgeStartError extends Error {
  constructor(
    readonly problem: ForgeStartProblem,
    detail: string,
  ) {
    super(`${problem}: ${detail}`);
    this.name = "ForgeStartError";
  }
}

/** The host's answer to a renewal: a new pair, a refusal (the proof), or no answer. */
export type ForgeRenewal =
  | ({ outcome: "renewed" } & ForgeIssued)
  | { outcome: "refused"; reason: string }
  | { outcome: "unavailable"; reason: string };

/** A change of one sign-in's health, for its card and feed line. */
export type ForgeHealthChange = {
  host: string;
  /** The sign-in's key (`@shared/forgeAccounts`); absent, the host's first account. */
  key?: string;
  /** Who the host last said the account is; absent or null where it never answered. */
  login?: string | null;
  name: string;
  from: ForgeSignInState | "none";
  to: ForgeSignInState | "none";
};

type Health = { state: ForgeSignInState; login: string | null };

/**
 * How one sign-in that showed its code ended, for whoever started it: a
 * computer that runs work telling its home (`src/core/helper/forges.ts`).
 * `denied` is the person saying no on the host's page; `cancelled` is a
 * Cancel, a sign-out, or a newer sign-in taking the screen.
 */
export type ForgeSignInEnding = "signed-in" | "expired" | "denied" | "cancelled" | "failed";

type Flight = {
  flow: ForgeSignInFlow;
  abort: AbortController;
  onEnd?: ((ending: ForgeSignInEnding) => void) | undefined;
  /** The sign-in this one was asked to make again, by its key (`placeNewSignIn`). */
  wanted?: string | undefined;
};

/**
 * A kind of host the person runs on their own server, which signs in with
 * a key made there (`providers/github/oauth.ts` `createGitHubServer`): what
 * it is called, the user name git gives it, and one host's sign-in.
 */
export type ForgeServer = ForgeServerView & {
  kind: ForgeKind;
  gitUser: string;
  /** Public hosts of this kind that also sign in with a key, rather than a device code. */
  hosts?: readonly string[];
  /** The keys this kind issues, when they hold more than `KEY` allows (an Atlassian token's `=`). */
  keyPattern?: RegExp;
  signIn: (host: string, applicationId?: string) => ForgeSignInProvider;
  /** Where the app asks a host's API, which some hosts serve from another name than their own. */
  apiBaseFor?: (host: string) => string;
};

/** The server an access key signs in to, read from its address and kind before the host is asked anything. */
export type ForgeKeyServer = { host: string; server: ForgeServer };

/** A kept secret given as a host's access key (`signInPlace.ts`). */
export type ForgeGivenKey = {
  key: string;
  /** The sign-in its card named, by its key; none, a further account's. */
  replaces: string | undefined;
  /** Keeps the copy Secrets holds for this sign-in, named by `label`. */
  keep: (label: string) => Promise<string>;
};

export type ForgeSignInsOptions = {
  store: ForgeSignInStore;
  /** The hosts that offer a sign-in whatever the person has: github.com's code. */
  providers: ForgeSignInProvider[];
  /** The kinds of server a host can be added as by its address and a key: GitHub Enterprise. */
  servers?: ForgeServer[];
  /** The hosts on the person's own server their projects live on, with each one's kind. */
  projectHosts?: () => readonly KnownForgeHost[];
  /** A key sign-in was kept: that host's projects are its kind's projects now. */
  onSignedIn?: (known: KnownForgeHost) => void;
  /**
   * A further account on a host is about to be kept: each project there that
   * records no account is given `account`, the one it used until now.
   */
  onAccountAdded?: (host: string, account: string) => void;
  /** A sign-in is about to go while another stays: its projects there are given `account`. */
  onAccountRemoved?: (host: string, account: string) => void;
  /** Whether a project on the host records no account, so its serving account must be known. */
  recordsNoAccount?: (host: string) => boolean;
  /** How many of the person's projects a sign-in serves, by its key, for the row's words. */
  projectsOn: (key: string) => number;
  /** The whole view, after every change. */
  push: (view: ForgesView) => void;
  onHealthChange?: (change: ForgeHealthChange) => void;
  /**
   * A sign-in that was already ok has a new token - renewed by itself, or
   * replaced by the person's new sign-in - so work a refusal held for it
   * can go again; health stays ok, so no health change says so.
   */
  onRenewed?: (host: string) => void;
  /** The person's own GitHub CLI, which a GitHub host may sign in through. */
  cli?: GitHubCli;
  /**
   * Where this computer keeps its sign-ins' lasting values; absent, or until
   * `keepValuesIn` names one, each file keeps its own, as before.
   */
  values?: ForgeSignInValues;
  log?: (message: string) => void;
  now?: () => number;
};

export class ForgeSignIns {
  private readonly health = new Map<string, Health>();
  private flight: Flight | undefined;
  private starting: { host: string; abort: AbortController } | undefined;
  private ended: ForgesView["ended"] = null;
  private readonly checking = new Map<string, Promise<void>>();
  private readonly onServers = new Map<string, ForgeSignInProvider>();
  /** GitHub CLI's last answer per host, kept a minute; one ask at a time per host. */
  private readonly cliTokens = new Map<string, { token: string; at: number }>();
  private readonly cliAsking = new Map<string, Promise<GitHubCliToken>>();

  private readonly custody: SignInCustody;

  constructor(private readonly options: ForgeSignInsOptions) {
    this.custody = new SignInCustody({
      options,
      signedInHosts: () => this.signedInHosts(),
      usable: (host) => this.usable(host),
      provider: (key) => this.provider(key),
      serverFor: (kind) => this.serverFor(kind),
      write: (line) => this.write(line),
      log: (message) => this.log(message),
      now: () => this.now(),
    });
    for (const host of this.signedInHosts()) {
      const login = options.store.readable(host)?.login ?? null;
      this.health.set(host, { state: "unknown", login });
    }
    // The view's GitHub CLI line follows a program installed or removed while the app runs.
    options.cli?.onFound?.(() => this.pushView());
  }

  commitNames(key: string): HostCommitNames {
    return this.options.store.commitNames(key);
  }

  setCommitIdentity(key: string, identity: CommitIdentity | null, expected: string): void {
    const host = hostOfSignInKey(key);
    const kind = kindByName(host) ?? this.knownHosts().find((item) => item.host === host)?.kind;
    if ((kind !== "github" && kind !== "gitlab") || !this.isSignedIn(key))
      throw new Error(`No GitHub or GitLab connection for ${host}.`);
    this.options.store.setCommitIdentity(key, identity, expected);
    this.pushView();
  }

  private identityView(host: string, record: ForgeSignInFacts) {
    try {
      return this.options.store.commitIdentity(host, record);
    } catch {
      return "unreadable" as const;
    }
  }

  view(): ForgesView {
    const signIns = this.signedInHosts().map((key) => {
      const host = hostOfSignInKey(key);
      const record = this.options.store.facts(key);
      const health = this.health.get(key);
      return {
        host,
        key,
        ...(record && record !== "unreadable" && record.user ? { user: record.user } : {}),
        name: this.provider(key)?.name ?? host,
        login: health?.login ?? (record && record !== "unreadable" ? record.login : null),
        state: record === "unreadable" ? ("unknown" as const) : (health?.state ?? "unknown"),
        ...(record &&
        record !== "unreadable" &&
        ["github", "gitlab"].includes(record.kind ?? kindByName(host) ?? "github")
          ? {
              commitIdentity: this.identityView(key, record),
              identityRevision: commitIdentityRevision(record),
              ...(record.address ? { accountAddress: record.address } : {}),
            }
          : {}),
        projects: this.options.projectsOn(key),
        since: record && record !== "unreadable" ? record.createdAt : 0,
        ...(record && record !== "unreadable" && record.applicationId
          ? { applicationId: record.applicationId }
          : {}),
        ...serverOf(this.provider(key)),
        ...(record && record !== "unreadable" && record.way ? { way: record.way } : {}),
      };
    });
    signIns.sort(bySignInOrder);
    return {
      signIns,
      hosts: [
        ...this.options.providers.map((provider) => ({
          host: provider.host,
          name: provider.name,
        })),
        ...this.knownHosts().flatMap(({ host }) => {
          const provider = this.provider(host);
          return provider ? [{ host, name: provider.name, ...serverOf(provider) }] : [];
        }),
      ],
      servers: (this.options.servers ?? []).map(({ kind, name, browser }) => ({
        kind,
        name,
        ...(browser ? { browser } : {}),
      })),
      flow: this.flight?.flow ?? null,
      ended: this.ended,
      ...(this.options.cli?.find() ? { githubCli: true } : {}),
    };
  }

  nameOf(key: string): string | undefined {
    return this.provider(key)?.name;
  }

  /**
   * Every sign-in on file, readable or not, as the project rule reads them
   * (`@shared/forgeAccounts`); an unreadable one names no account.
   */
  accounts(host?: string): HeldAccount[] {
    return heldAccounts(this.reach(), host);
  }

  /** What the account rules in `signInAccounts` read and call. */
  private reach(): SignInAccountReach {
    return {
      options: this.options,
      keys: () => this.signedInHosts(),
      readable: (key) => this.options.store.readable(key),
      checkHost: (key) => this.checkHost(key),
      nameOf: (key) => this.nameOf(key),
    };
  }

  /**
   * The one sign-in that serves a project's requests, by its key, or none:
   * the account the project records alone, never another account on its
   * host (`signInServingProject`).
   */
  keyServing(project: ProjectAccount): string | undefined {
    return signInServingProject(project, this.accounts(project.host));
  }

  /** The sign-in work with no project uses on a host (`firstAccountOn`). */
  keyOn(host: string): string | undefined {
    return firstAccountOn(host, this.accounts(host));
  }

  /** The sign-in on a host holding the account with this permanent number. */
  keyOfUser(host: string, user: string): string | undefined {
    return this.accounts(host).find((account) => account.user === user)?.key;
  }

  /** The login of the account with this number on a host, signed in or signed out here. */
  loginOfUser(host: string, user: string): string | undefined {
    return this.options.store.loginOfUser(host, user);
  }

  /** The permanent number of the account a sign-in holds, where the host named one. */
  userOf(key: string): string | undefined {
    return this.options.store.readable(key)?.user;
  }

  /**
   * The hosts on the person's own server this service knows, each with its
   * kind: every one with a key sign-in on file, and every one the person's
   * projects live on. A project's address on one of them is that kind's
   * project (`forgeOf`'s `known`), and a kind of server the app does not
   * offer here is not known.
   */
  knownHosts(): KnownForgeHost[] {
    return forgeKnownHosts(this.options);
  }

  /**
   * The hosts git answers with the app's sign-in alone, every other
   * helper set aside (`hostEnv`): each host that offers the code, whatever
   * the person has, and each host on the person's own server with a sign-in
   * on file. One the app holds no sign-in for keeps the person's own
   * helpers, as it did before the app knew it.
   */
  gitHosts(): string[] {
    return forgeGitHosts(this.options, { servers: true });
  }

  /**
   * Whether a sign-in is on file (whatever its health): the one a key names
   * (`@shared/forgeAccounts`), or for a host, any account there.
   */
  isSignedIn(target: string): boolean {
    return signedInWith(this.reach(), target);
  }

  /** Whether a host's sign-in file is here, readable or not, without reading its token. */
  present(host: string): boolean {
    return this.options.store.present(host);
  }

  /** The hosts with a sign-in file here, without reading one; null where that cannot be told. */
  presentHosts(): string[] | null {
    return this.options.store.presentHosts();
  }

  /** Who the host last said the person is. */
  loginOf(host: string): string | null {
    return this.health.get(host)?.login ?? null;
  }

  stateOf(host: string): ForgeSignInState | undefined {
    return this.health.get(host)?.state;
  }

  /**
   * The app's sign-in for a host as one typed fact (git integration PR
   * 1.3, the Firstmate's context): undefined where the host offers no
   * sign-in here, null where it offers one and none is on file, else who
   * the host last said the person is and the sign-in's health. An
   * unreadable file is a sign-in in `unknown` health, never absent.
   */
  signInOn(
    host: string,
  ): { name: string; login: string | null; state: ForgeSignInState } | null | undefined {
    const name = this.nameOf(host);
    if (!name) return undefined;
    const record = this.options.store.facts(host);
    if (record === undefined) return null;
    const health = this.health.get(host);
    return {
      name,
      login: health?.login ?? (record === "unreadable" ? null : record.login),
      state: record === "unreadable" ? "unknown" : (health?.state ?? "unknown"),
    };
  }

  /**
   * The sign-in a forge sends with a request: a file's token read at call
   * time, or a kept sign-in's token held in memory since its last read or
   * renewal; a short-lived one about to run out is renewed first.
   */
  async token(host: string): Promise<string | undefined> {
    const record = this.usable(host);
    if (record?.way === "cli") {
      const asked = await this.askCli(host, record, false);
      return "token" in asked ? asked.token : undefined;
    }
    if (!record) return undefined;
    if (this.custody.expiring(host, record)) await this.custody.renew(host, record);
    const current = this.usable(host);
    if (!current) return undefined;
    const got = await this.custody.accessOf(host, current);
    return "value" in got ? got.value : undefined;
  }

  /**
   * Where this computer keeps its sign-ins from now on: the home's Secrets
   * once they open after the forges started. A file still holding its token
   * moves on the next `move`.
   */
  keepValuesIn(values: ForgeSignInValues): void {
    this.custody.keepValuesIn(values);
  }

  /** `SignInCustody.move`: the app's start and each health tick ask it. */
  move(): Promise<void> {
    return this.custody.move();
  }

  /** `SignInCustody.sealForLeaving`: before a first mate moves away from this computer. */
  sealForLeaving(sealed: ForgeSignInValues): Promise<void> {
    return this.custody.sealForLeaving(sealed);
  }

  /**
   * The sign-in git sends to a host, for the app's git endpoint alone
   * (`gitEndpoint/`): the user name the host's git takes - the sign-in's
   * `gitUser`, else GitHub's `x-access-token` - and the token, read as
   * `token` reads it. Never handed to a child.
   */
  async gitSignIn(host: string): Promise<{ user: string; token: string } | undefined> {
    const token = await this.token(host);
    if (!token) return undefined;
    return { user: this.options.store.readable(host)?.gitUser ?? "x-access-token", token };
  }

  /** The hosts git reaches through the endpoint: each of `gitHosts` with a readable sign-in here. */
  routedGitHosts(hosts: readonly string[] = this.gitHosts()): string[] {
    return hosts.filter((host) =>
      this.accounts(host).some((account) => this.options.store.readable(account.key)),
    );
  }

  /** A refusal or failure of the git endpoint, in the health log; it never holds the sign-in. */
  noteGit(line: string): void {
    this.write(`${isoOf(this.now())} ${line}`);
  }

  /**
   * Start the device flow for a host: a code to enter on the host's page.
   * A flow already in flight is ended first, so there is only ever one
   * code on screen. Resolves once the code is known; the person's answer
   * arrives later as a push, and once to `onEnd` when it is given. A flow
   * that could not start throws and calls nothing.
   */
  async signIn(
    target: string,
    options: { onEnd?: (ending: ForgeSignInEnding) => void } = {},
  ): Promise<ForgeSignInFlow> {
    // A key asks to make that account's sign-in again; the account the person approves decides.
    const host = hostOfSignInKey(target);
    const wanted = target === host ? undefined : target;
    const provider = this.provider(host);
    if (!provider) throw new Error(`${host} offers no sign-in`);
    const { start, wait } = provider;
    if (!start || !wait) throw new Error(`${host} signs in with a key made there, not a code`);
    this.cancel();
    this.ended = null;
    const abort = new AbortController();
    const starting = { host, abort };
    this.starting = starting;
    let code: ForgeDeviceCode;
    try {
      code = await start(abort.signal);
    } catch (caught) {
      if (this.starting !== starting) throw new Error("Sign-in cancelled");
      this.starting = undefined;
      this.ended = {
        host,
        end: "failed",
        ...(caught instanceof ForgeStartError ? { problem: caught.problem } : {}),
      };
      this.log(`sign-in to ${host} could not start: ${messageOf(caught)}`);
      this.pushView();
      throw caught;
    }
    if (this.starting !== starting) throw new Error("Sign-in cancelled");
    this.starting = undefined;
    const flow: ForgeSignInFlow = {
      host,
      userCode: code.userCode,
      verificationUri: code.verificationUri,
      expiresAt: this.now() + code.expiresInS * 1000,
    };
    const flight: Flight = { flow, abort, onEnd: options.onEnd, wanted };
    this.flight = flight;
    this.pushView();
    void this.finish(provider, wait, code, flight);
    return flow;
  }

  /** Start the existing code flow using a public application registered on this host. */
  async signInWithBrowser(
    input: ForgeBrowserSignIn,
    options: { onEnd?: (ending: ForgeSignInEnding) => void } = {},
  ): Promise<ForgeSignInFlow> {
    const host = hostOfAddress(input.address);
    const server = this.serverFor(input.kind);
    if (
      !host ||
      !isForgeHostName(host) ||
      !server?.browser ||
      this.options.providers.some((provider) => provider.host === host) ||
      (isPublicForgeHost(host) && !server.hosts?.includes(host)) ||
      (kindByName(host) !== undefined && kindByName(host) !== server.kind) ||
      !/^[A-Za-z0-9_-]{20,256}$/.test(input.applicationId.trim())
    )
      throw new Error("Check the server address and Application ID");
    this.onServers.set(host, server.signIn(host, input.applicationId.trim()));
    return this.signIn(host, options);
  }

  /**
   * Sign in to a host on the person's own server with a key they made
   * there; `kind` is the kind of server they chose. The address may be the
   * host's name, a page on it, or a project's address there. The host is
   * asked who the key is first, and only a key it answers for is kept:
   * refused, unreachable, or an address that does not answer as that kind
   * of server does, the answer says which and nothing is written. The key
   * is never logged, and never handed back.
   */
  async signInWithKey(input: ForgeKeySignIn): Promise<ForgeKeySignInResult> {
    const found = this.keyServer(input);
    if ("ok" in found) return found;
    return this.keepKey(found, input.key.trim());
  }

  /**
   * Sign in with a kept secret the person allowed for this host. The host
   * must answer that the key is the account the card named, so an Allow for
   * one account never replaces another's sign-in; anything else throws with
   * nothing changed.
   */
  async signInWithGivenKey(
    input: Omit<ForgeKeySignIn, "key">,
    given: ForgeGivenKey,
  ): Promise<void> {
    const found = this.keyServer(input);
    const kept = "ok" in found ? found : await this.keepKey(found, given.key, given);
    if (!kept.ok) throw new Error(kept.problem);
  }

  /** Whether a new sign-in's value goes into Secrets here, so a given key has its copy there. */
  keepsInSecrets(): boolean {
    return this.custody.keepsInSecrets();
  }

  /** The kept secrets these sign-ins name now hold new values: each is read and asked about again. */
  valuesReplaced(refs: readonly string[]): void {
    for (const key of this.keysHolding(refs))
      void this.custody.reread(key).then(async () => {
        // A check already running sent the earlier value and records nothing.
        await this.checking.get(key);
        await this.checkHost(key);
      });
  }

  /** The sign-ins whose value is one of these Secrets entries, by key. */
  keysHolding(refs: readonly string[]): string[] {
    return this.signedInHosts().filter((key) => {
      const secret = this.usable(key)?.secret;
      return secret !== undefined && refs.includes(secret);
    });
  }

  /** The server a key would sign in to, or why its address takes none; asks the host nothing. */
  keyServer(
    input: Omit<ForgeKeySignIn, "key">,
  ): ForgeKeyServer | Extract<ForgeKeySignInResult, { ok: false }> {
    const host = hostOfAddress(input.address);
    if (!host || !isForgeHostName(host)) return { ok: false, problem: "address", host: null };
    if (this.options.providers.some((provider) => provider.host === host)) {
      return { ok: false, problem: "public-host", host };
    }
    const server = this.serverFor(input.kind);
    const named = kindByName(host);
    if (
      !server ||
      (isPublicForgeHost(host) && !server.hosts?.includes(host)) ||
      (named !== undefined && named !== server.kind)
    ) {
      return { ok: false, problem: "not-server", host };
    }
    return { host, server };
  }

  private async keepKey(
    { host, server }: ForgeKeyServer,
    key: string,
    given?: ForgeGivenKey,
  ): Promise<ForgeKeySignInResult> {
    if (!(server.keyPattern ?? KEY).test(key)) return { ok: false, problem: "key", host };
    const provider = server.signIn(host);
    const reading = await whoAmI(provider, key);
    if (reading.state !== "ok") {
      const status = reading.status;
      const problem =
        reading.state === "rejected" || status === 403
          ? "refused"
          : status === undefined || status >= 500
            ? "unreachable"
            : "not-server";
      this.log(`sign-in to ${host} with a key was not kept: ${answerOf(reading)}`);
      return { ok: false, problem, host };
    }
    if (given && !this.isNamedAccount(host, reading, given.replaces))
      return { ok: false, problem: "refused", host };
    const kind = server.kind;
    const record: ForgeSignInRecord = {
      token: key,
      scopes: reading.scopes ?? [],
      login: reading.login,
      ...(reading.user ? { user: reading.user } : {}),
      ...(reading.address ? { address: reading.address } : {}),
      createdAt: this.now(),
      kind,
      gitUser: reading.gitUser ?? server.gitUser,
    };
    // Kept before anything else changes, so a give Secrets refuses changes nothing.
    const copy = given ? await given.keep(this.custody.labelOf(host, record)) : undefined;
    this.onServers.set(host, provider);
    if (this.flight?.flow.host === host || this.starting?.host === host) this.cancel();
    const signIn = await placeNewSignIn(this.reach(), host, {
      user: reading.user,
      login: reading.login,
    });
    if (signIn !== host) this.onServers.set(signIn, provider);
    const before = this.health.get(signIn)?.state ?? "none";
    await this.custody.keepNew(signIn, record, copy);
    this.health.set(signIn, { state: "ok", login: reading.login });
    if (this.ended?.host === host) this.ended = null;
    this.record(signIn, before, "ok", `signed in with a key, ${answerOf(reading)}`);
    this.signedIn(signIn, before, "ok");
    this.options.onSignedIn?.({ host, kind });
    this.pushView();
    return { ok: true, host };
  }

  /** Whether the account a given key answers as is the one its card named, or, with none named, a new one. */
  private isNamedAccount(
    host: string,
    reading: { user?: string | undefined; login: string | null },
    replaces: string | undefined,
  ): boolean {
    if (replaces === undefined && !reading.login) return this.accounts(host).length === 0;
    return sameAccountOn(this.reach(), host, reading) === replaces;
  }

  /**
   * Sign in to a GitHub host through GitHub CLI's own sign-in: github.com,
   * or a GitHub Enterprise host by its address. GitHub CLI is asked for its
   * token and the host who that is, and only a sign-in the host answers for
   * is kept - as the way and the program's path, never the token. The app
   * never runs GitHub CLI's own sign-in.
   */
  async signInWithCli(address: string): Promise<ForgeCliSignInResult> {
    const host = hostOfAddress(address);
    if (!host || !isForgeHostName(host)) return { ok: false, problem: "not-github", host: null };
    const offered = this.options.providers.find((provider) => provider.host === host);
    const server = this.serverFor("github");
    const named = kindByName(host);
    const known = this.knownHosts().find((entry) => entry.host === host)?.kind;
    let provider: ForgeSignInProvider | undefined;
    if (offered) {
      if ((named ?? "github") === "github") provider = offered;
    } else if (
      server &&
      !(isPublicForgeHost(host) && !server.hosts?.includes(host)) &&
      (named ?? "github") === "github" &&
      (known ?? "github") === "github"
    ) {
      provider = server.signIn(host);
    }
    if (!provider) return { ok: false, problem: "not-github", host };
    const program = this.options.cli?.find();
    if (!this.options.cli || !program) return { ok: false, problem: "missing", host };
    const asked = await this.options.cli
      .token(program, host)
      .catch((caught): GitHubCliToken => ({ problem: "failed", reason: messageOf(caught) }));
    if (!("token" in asked)) {
      this.log(`sign-in to ${host} through GitHub CLI was not kept: ${asked.reason}`);
      return { ok: false, problem: asked.problem, host };
    }
    const reading = await whoAmI(provider, asked.token);
    if (reading.state !== "ok") {
      const status = reading.status;
      const problem = reading.state === "rejected" || status === 403 ? "refused" : "unreachable";
      this.log(`sign-in to ${host} through GitHub CLI was not kept: ${answerOf(reading)}`);
      return { ok: false, problem, host };
    }
    if (!offered) this.onServers.set(host, provider);
    if (this.flight?.flow.host === host || this.starting?.host === host) this.cancel();
    const signIn = await placeNewSignIn(this.reach(), host, {
      user: reading.user,
      login: reading.login,
    });
    if (!offered && signIn !== host) this.onServers.set(signIn, provider);
    const before = this.health.get(signIn)?.state ?? "none";
    const replaced = this.usable(signIn);
    this.options.store.replace(signIn, {
      token: "",
      scopes: reading.scopes ?? [],
      login: reading.login,
      ...(reading.user ? { user: reading.user } : {}),
      createdAt: this.now(),
      ...(offered || !server ? {} : { kind: server.kind, gitUser: server.gitUser }),
      way: "cli",
      program,
    });
    this.custody.forgetKept(replaced);
    this.custody.drop(signIn);
    this.cliTokens.set(signIn, { token: asked.token, at: this.now() });
    this.health.set(signIn, { state: "ok", login: reading.login });
    if (this.ended?.host === host) this.ended = null;
    this.record(signIn, before, "ok", `signed in through GitHub CLI, ${answerOf(reading)}`);
    this.signedIn(signIn, before, "ok");
    if (!offered && server) this.options.onSignedIn?.({ host, kind: server.kind });
    this.pushView();
    return { ok: true, host };
  }

  /** How a host's sign-in on file is made: GitHub CLI's, or the app's own. */
  wayOf(host: string): "cli" | undefined {
    return this.options.store.readable(host)?.way;
  }

  /** The person's Cancel: the code stops being asked about. */
  cancel(): void {
    this.starting?.abort.abort();
    this.starting = undefined;
    const flight = this.flight;
    if (!flight) return;
    this.flight = undefined;
    flight.abort.abort();
    flight.onEnd?.("cancelled");
    this.pushView();
  }

  /** Forget one sign-in by its key: its directory goes, and so does anything said about it. */
  signOut(host: string): void {
    if (
      this.flight?.wanted === host ||
      this.flight?.flow.host === host ||
      this.starting?.host === host
    )
      this.cancel();
    const before = this.health.get(host)?.state ?? "none";
    const record = this.usable(host);
    beforeSignOut(this.reach(), host, record);
    this.options.store.remove(host);
    this.custody.forgetKept(record);
    this.onServers.delete(host);
    this.cliTokens.delete(host);
    this.custody.drop(host);
    this.health.delete(host);
    this.ended = null;
    this.record(host, before, "none", "signed out");
    this.changed(host, before, "none");
    this.pushView();
  }

  /**
   * The tick's health read, for every host with a sign-in: the host's own
   * answer to who the person is. Concurrent asks for one host share a read.
   */
  async checkHealth(): Promise<void> {
    this.custody.resumeRenewals();
    await this.move();
    await Promise.all(this.signedInHosts().map((host) => this.checkHost(host)));
  }

  /** Ask one host now, as the tick would (the integration's Check now). */
  checkNow(host: string): Promise<void> {
    this.custody.resumeRenewals();
    return this.checkHost(host);
  }

  /**
   * A forge request the host refused as the sign-in (a 401): not proof on
   * its own - the health read asks the host again, and its answer is what
   * the row and the card follow.
   */
  rejected(host: string): void {
    this.cliTokens.delete(host);
    void this.checkHost(host);
  }

  private checkHost(host: string): Promise<void> {
    const running = this.checking.get(host);
    if (running) return running;
    const check = this.readHealth(host).finally(() => this.checking.delete(host));
    this.checking.set(host, check);
    return check;
  }

  private identify(host: string, record: ForgeSignInRecord, login: string | null): void {
    const next = { ...record, login };
    if (record.login !== null && login !== record.login) this.options.store.replace(host, next);
    else this.options.store.write(host, next);
  }

  private async readHealth(host: string): Promise<void> {
    const provider = this.provider(host);
    const record = this.options.store.read(host);
    if (record === undefined) return;
    const before = this.health.get(host);
    let next: Health;
    let answer: string;
    // A new kept address (a display name edited on the host) goes out in the view.
    let readdressed = false;
    if (record === "unreadable" || !provider) {
      next = { state: "unknown", login: before?.login ?? null };
      answer = "the sign-in file is unreadable";
    } else if (record.way === "cli") {
      const read = await this.readCliHealth(host, provider, record, before);
      if (!read) return;
      ({ next, answer } = read);
    } else {
      let current = record;
      let renewal: Renewal | undefined;
      if (this.custody.expiring(host, current)) {
        renewal = await this.custody.renew(host, current);
        current = this.usable(host) ?? current;
      }
      let got = await this.custody.accessOf(host, current);
      let reading: ForgeWhoAmI =
        "value" in got ? await whoAmI(provider, got.value) : keptReading(got.problem);
      if (
        reading.state === "rejected" &&
        "value" in got &&
        renewal?.outcome !== "renewed" &&
        renews(current)
      ) {
        renewal = await this.custody.renew(host, current);
        if (renewal.outcome === "renewed" || renewal.outcome === "superseded") {
          current = this.usable(host) ?? current;
          got = await this.custody.accessOf(host, current);
          reading = "value" in got ? await whoAmI(provider, got.value) : keptReading(got.problem);
        }
      }
      // Signed out while the read was in flight: nothing to record.
      const latest = this.usable(host);
      if (
        !latest ||
        commitIdentityRevision(latest) !== commitIdentityRevision(record) ||
        keptKey(latest) !== keptKey(current) ||
        ("value" in got && this.custody.tokenNow(host, latest) !== got.value)
      )
        return;
      answer = `${answerOf(reading)}${renewalNote(renewal)}`;
      const login = before?.login ?? latest.login;
      if (reading.state === "ok") {
        next = { state: "ok", login: reading.login };
        const { record: named, readdressed: moved } = reread(latest, reading);
        readdressed = moved;
        if (reading.login !== latest.login) this.identify(host, named, reading.login);
        else if (named.user !== latest.user || readdressed) this.options.store.write(host, named);
      } else if (
        ("problem" in got && got.problem === "absent") ||
        (reading.state === "rejected" && renewal?.outcome !== "unavailable")
      ) {
        // A kept value this computer can never open, such as an entry the
        // first mate took with it to another computer, needs a new sign-in.
        next = { state: "needs_reauth", login };
      } else {
        next = { state: "unavailable", login };
      }
    }
    this.health.set(host, next);
    if (before?.state !== next.state) {
      this.record(host, before?.state ?? "unknown", next.state, answer);
    }
    if (before?.state !== next.state || before?.login !== next.login) {
      this.changed(host, before?.state ?? "unknown", next.state);
      this.pushView();
    } else if (readdressed) this.pushView();
  }

  /**
   * The health read of a sign-in through GitHub CLI: GitHub CLI asked
   * afresh, then the host asked who that is. GitHub CLI holding no sign-in,
   * or the host refusing it, is `needs_reauth` - only the person signs
   * GitHub CLI in again; a program gone from its path is `unknown`, and one
   * that could not be asked is `unavailable`. Undefined when signed out
   * while it read.
   */
  private async readCliHealth(
    host: string,
    provider: ForgeSignInProvider,
    record: ForgeSignInRecord,
    before: Health | undefined,
  ): Promise<{ next: Health; answer: string } | undefined> {
    this.cliTokens.delete(host);
    const asked = await this.askCli(host, record, true);
    const latest = this.usable(host);
    if (latest?.way !== "cli" || commitIdentityRevision(latest) !== commitIdentityRevision(record))
      return undefined;
    const login = before?.login ?? latest.login;
    if (!("token" in asked)) {
      const state: ForgeSignInState =
        asked.problem === "none"
          ? "needs_reauth"
          : asked.problem === "missing"
            ? "unknown"
            : "unavailable";
      return { next: { state, login }, answer: asked.reason };
    }
    const reading = await whoAmI(provider, asked.token);
    const now = this.usable(host);
    if (now?.way !== "cli" || commitIdentityRevision(now) !== commitIdentityRevision(record))
      return undefined;
    const answer = `through GitHub CLI, ${answerOf(reading)}`;
    if (reading.state === "ok") {
      if (reading.login !== now.login) this.identify(host, now, reading.login);
      return { next: { state: "ok", login: reading.login }, answer };
    }
    this.cliTokens.delete(host);
    return {
      next: { state: reading.state === "rejected" ? "needs_reauth" : "unavailable", login },
      answer,
    };
  }

  /**
   * GitHub CLI's token for a host: the one it gave within the last minute,
   * unless `fresh`, else asked of the program the file names. Concurrent
   * asks for one host share one run.
   */
  private askCli(host: string, record: ForgeSignInRecord, fresh: boolean): Promise<GitHubCliToken> {
    const kept = this.cliTokens.get(host);
    if (!fresh && kept && this.now() - kept.at < GITHUB_CLI_KEPT_MS) {
      return Promise.resolve({ token: kept.token });
    }
    const revision = commitIdentityRevision(record);
    const key = `${host}:${revision}`;
    const running = this.cliAsking.get(key);
    if (running) return running;
    const cli = this.options.cli;
    const program = record.program;
    // With several accounts on the host, GitHub CLI's active one may be another's: name this one.
    const named =
      this.accounts(hostOfSignInKey(host)).length > 1 && record.login ? record.login : undefined;
    const asking = (
      cli && program
        ? cli.token(program, hostOfSignInKey(host), named)
        : Promise.resolve<GitHubCliToken>({
            problem: "missing",
            reason: "GitHub CLI is not available here",
          })
    )
      .catch((caught): GitHubCliToken => ({ problem: "failed", reason: messageOf(caught) }))
      .then((answer) => {
        // Signed out, or signed in another way, while it answered: keep nothing.
        const current = this.usable(host);
        if (!current || commitIdentityRevision(current) !== revision)
          return { problem: "failed" as const, reason: "superseded" };
        if ("token" in answer && current.way === "cli") {
          this.cliTokens.set(host, { token: answer.token, at: this.now() });
        }
        return answer;
      })
      .finally(() => this.cliAsking.delete(key));
    this.cliAsking.set(key, asking);
    return asking;
  }

  private async finish(
    provider: ForgeSignInProvider,
    wait: NonNullable<ForgeSignInProvider["wait"]>,
    code: ForgeDeviceCode,
    flight: Flight,
  ): Promise<void> {
    let result: ForgeDeviceResult;
    try {
      result = await wait(code, flight.abort.signal);
    } catch (caught) {
      if (this.flight !== flight) return;
      this.flight = undefined;
      this.ended = { host: provider.host, end: "failed" };
      this.log(`sign-in to ${provider.host} failed: ${messageOf(caught)}`);
      flight.onEnd?.("failed");
      this.pushView();
      return;
    }
    if (this.flight !== flight) return;
    if (result.outcome === "expired") {
      this.flight = undefined;
      this.ended = { host: provider.host, end: "expired" };
      flight.onEnd?.("expired");
      this.pushView();
      return;
    }
    // The person said no on the host's page, or cancelled here: quiet.
    if (result.outcome !== "signed-in") {
      this.flight = undefined;
      flight.onEnd?.(result.outcome);
      this.pushView();
      return;
    }
    const issuedAt = this.now();
    const reading = await whoAmI(provider, result.token);
    // Cancellation, sign-out or a replacement while the health read answered wins.
    if (this.flight !== flight) return;
    this.flight = undefined;
    const server = provider.server ? this.serverFor(provider.server.kind) : undefined;
    const key = await placeNewSignIn(
      this.reach(),
      provider.host,
      reading.state === "ok" ? { user: reading.user, login: reading.login } : { login: null },
      flight.wanted,
    );
    if (key !== provider.host && provider.applicationId) this.onServers.set(key, provider);
    const before = this.health.get(key)?.state ?? "none";
    const lifetime = lifetimeOf(result, issuedAt);
    await this.custody.keepNew(key, {
      token: result.token,
      scopes: result.scopes,
      login: reading.state === "ok" ? reading.login : null,
      ...(reading.state === "ok" && reading.user ? { user: reading.user } : {}),
      ...(reading.state === "ok" && reading.address ? { address: reading.address } : {}),
      createdAt: this.now(),
      ...lifetime,
      ...(server ? { kind: server.kind, gitUser: server.gitUser } : {}),
      ...(provider.applicationId ? { applicationId: provider.applicationId } : {}),
    });
    const state: ForgeSignInState =
      reading.state === "ok" ? "ok" : reading.state === "rejected" ? "needs_reauth" : "unavailable";
    this.health.set(key, {
      state,
      login: reading.state === "ok" ? reading.login : null,
    });
    this.record(
      key,
      before,
      state,
      `signed in, ${answerOf(reading)}${lifetime.expiresAt ? `, short-lived until ${isoOf(lifetime.expiresAt)}` : ""}`,
    );
    this.signedIn(key, before, state);
    if (server) this.options.onSignedIn?.({ host: provider.host, kind: server.kind });
    flight.onEnd?.("signed-in");
    this.pushView();
  }

  /**
   * The app's start or quit in the health log, one line per host that
   * offers a sign-in, once anyone has signed in here (the store exists):
   * whether a sign-in is on file and since when, and its last health read -
   * never the sign-in. A sign-in that dies while the app is closed is then
   * bracketed by the quit that last saw it and the start after.
   */
  recordApp(moment: "start" | "quit"): void {
    if (!existsSync(this.options.store.root)) return;
    const servers = this.knownHosts()
      .map(({ host }) => host)
      .filter((host) => this.options.store.read(host) !== undefined);
    const further = this.signedInHosts().filter((key) => !isFirstSignInKey(key));
    for (const host of [
      ...this.options.providers.map((provider) => provider.host),
      ...servers,
      ...further,
    ]) {
      const record = this.options.store.read(host);
      const onFile =
        record === undefined
          ? "not signed in"
          : record === "unreadable"
            ? "the sign-in file is unreadable"
            : `signed in${record.way === "cli" ? " through GitHub CLI" : ""} since ${isoOf(record.createdAt)}${record.expiresAt ? `, short-lived until ${isoOf(record.expiresAt)}` : ""}`;
      const state = this.health.get(host)?.state;
      const lastRead = state && state !== "unknown" ? `, last read ${state}` : "";
      this.write(`${isoOf(this.now())} ${host} app ${moment}: ${onFile}${lastRead}`);
    }
  }

  private usable(host: string): ForgeSignInRecord | undefined {
    const record = this.options.store.read(host);
    return record && record !== "unreadable" ? record : undefined;
  }

  private record(
    host: string,
    from: ForgeSignInState | "none",
    to: ForgeSignInState | "none",
    answer: string,
  ): void {
    this.write(`${isoOf(this.now())} ${host} sign-in ${from} -> ${to} (${answer})`);
  }

  /** A log that cannot be written never stops a read, a sign-in or a quit. */
  private write(line: string): void {
    this.log(line);
    try {
      this.options.store.appendHealth(line);
    } catch (caught) {
      this.log(`could not write the health log: ${messageOf(caught)}`);
    }
  }

  private changed(
    host: string,
    from: ForgeSignInState | "none",
    to: ForgeSignInState | "none",
  ): void {
    if (from === to) return;
    this.options.onHealthChange?.({
      host: hostOfSignInKey(host),
      key: host,
      login: this.options.store.readable(host)?.login ?? this.health.get(host)?.login ?? null,
      name: this.provider(host)?.name ?? hostOfSignInKey(host),
      from,
      to,
    });
  }

  /**
   * A new sign-in kept: its health change, or, when the host was already
   * ok, the new token that work a refusal held (a git fetch the old key
   * could not make) waits for.
   */
  private signedIn(
    host: string,
    from: ForgeSignInState | "none",
    to: ForgeSignInState | "none",
  ): void {
    if (from === "ok" && to === "ok") this.options.onRenewed?.(host);
    else this.changed(host, from, to);
  }

  /** Every sign-in on file by its key, readable or not. */
  private signedInHosts(): string[] {
    return this.options.store.keys().filter((key) => this.options.store.facts(key) !== undefined);
  }

  /**
   * The host's sign-in: one that offers a code, else the sign-in of a host
   * on the person's own server this service knows (`knownHosts`), or one a
   * kind of server by its name alone (a `.ghe.com` host), with a key.
   */
  private provider(key: string): ForgeSignInProvider | undefined {
    const host = hostOfSignInKey(key);
    const offered = this.options.providers.find((provider) => provider.host === host);
    if (offered) return offered;
    if (!isForgeHostName(host)) return undefined;
    const made = this.onServers.get(key);
    if (made) return made;
    const kind = this.knownHosts().find((entry) => entry.host === host)?.kind ?? kindByName(host);
    const server = kind ? this.serverFor(kind) : undefined;
    if (!server) return undefined;
    // Each account renews through the application it signed in with.
    const facts = this.options.store.readable(key);
    const provider = server.signIn(host, facts?.applicationId);
    this.onServers.set(key, provider);
    return provider;
  }

  private serverFor(kind: string): ForgeServer | undefined {
    return this.options.servers?.find((server) => server.kind === kind);
  }

  private pushView(): void {
    this.options.push(this.view());
  }

  private log(message: string): void {
    this.options.log?.(`[forge] ${message}`);
  }

  private now(): number {
    return this.options.now?.() ?? Date.now();
  }
}
