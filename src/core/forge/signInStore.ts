import { createHash, randomUUID } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { ForgeKind } from "@shared/forge";
import { type HeldAccount, hostOfSignInKey, isForgeSignInKey } from "@shared/forgeAccounts";
import { type CommitIdentity, commitIdentitySchema } from "@shared/forges";
import type { HostCommitNames } from "../workspace/commitName";
import { isGitHubCliPath } from "./githubCli";
import { KeptReads } from "./keptReads";
import type { KeptSignIn } from "./signInValues";

/**
 * The sign-in files where projects live, one per account, and the facts read
 * from one (`signIns.ts` describes the folder and its one reader). Every
 * method takes a sign-in's key (`@shared/forgeAccounts`): the host's name
 * for its first account, `<host>+<id>` for each further one.
 */

export type ForgeSignInRecord = {
  generation?: string;
  attributionGeneration?: string;
  /** The sign-in's own id, given when its value is first kept elsewhere; the kept value is named by `secret` or `sealed`. */
  id?: string;
  /** The host's permanent number for the account, where the host answered one. */
  user?: string;
  /**
   * The account's private commit address (`accountAddress.ts`), read with
   * the account at sign-in and on each health read, never at a session's
   * start. GitHub CLI's sign-in keeps none.
   */
  address?: CommitIdentity;
  /** The token, where the file holds it; empty where it is kept elsewhere or asked of GitHub CLI. */
  token: string;
  /** The Secrets reference of the lasting value, at the home. */
  secret?: string;
  /** The lasting value sealed under this computer's own custody, on a computer that runs work. */
  sealed?: string;
  /** The kept lasting value is a refresh token, which renews the sign-in. */
  renews?: true;
  scopes: string[];
  login: string | null;
  createdAt: number;
  /** A short-lived sign-in's renewal: the refresh token, and when each runs out. */
  refreshToken?: string;
  expiresAt?: number;
  refreshExpiresAt?: number;
  /** A host on the person's own server: the kind of host it is ("github"). */
  kind?: ForgeKind;
  /** The user name git gives the host; the git helper says `x-access-token` without one. */
  gitUser?: string;
  /** Public application identifier for renewing a browser sign-in on this host. */
  applicationId?: string;
  /** The sign-in is GitHub CLI's: `token` is empty and never on disk, `program` is asked for it. */
  way?: "cli";
  /** GitHub CLI's path on this computer, which the git helper runs too. */
  program?: string;
};

/**
 * What a sign-in's file says beside the values it signs in with. The store
 * keeps these between asks and never the values, which `read` reads from the
 * file each time one is needed.
 */
export type ForgeSignInFacts = Readonly<
  Omit<ForgeSignInRecord, "token" | "refreshToken" | "secret" | "sealed">
>;

/**
 * The key this store keeps one sign-in under: the one name both a connection
 * that calls through the sign-in (`IntegrationConnection.forgeSignIn`) and
 * the gateway, naming the sign-in that would send a write, give it, so the
 * two meet on the sign-in rather than on a kind or an id. A host's first
 * account is kept under the host's own name, which every earlier version
 * reads; each further account under `<host>+<id>` (`@shared/forgeAccounts`).
 */
export function forgeSignInKey(key: string): string {
  return key;
}

export const SIGN_IN_FILE = "sign-in.json";
export const FORGETTING_FILE = "forgetting.json";
/** The logins of accounts signed out here, by `<host>#<user>`, for the cards that wait on them. */
const SIGNED_OUT_FILE = "accounts.json";
export const HEALTH_LOG = "health.log";
export const HEALTH_LOG_MAX_BYTES = 64 * 1024;
/** Each hour's highest count of calls per limit (`HostCalls`), beside the health log and bounded as it is. */
export const CALLS_LOG = "calls.log";
/** A short-lived sign-in renews this long before it runs out: ten of the tick's minutes. */
export const RENEW_LEAD_MS = 10 * 60_000;

export function attributionGeneration(record: ForgeSignInFacts): string {
  return record.attributionGeneration ?? generation(record);
}

export function generation(record: ForgeSignInFacts): string {
  return record.generation ?? `legacy:${record.createdAt}`;
}

export function commitIdentityRevision(record: ForgeSignInFacts): string {
  return createHash("sha256")
    .update(JSON.stringify([generation(record), record.login]))
    .digest("hex");
}

/** A host’s private directory owns both its sign-in and optional attribution. */
export class ForgeSignInStore {
  private readonly keptKeys: KeptReads<readonly string[]>;
  private readonly keptFacts: KeptReads<ForgeSignInFacts | "unreadable" | undefined>;

  /** `settledMs` is for a test that cannot wait out the default (`keptReads.ts`). */
  constructor(
    readonly root: string,
    settledMs?: number,
  ) {
    this.keptKeys = new KeptReads(settledMs);
    this.keptFacts = new KeptReads(settledMs);
  }

  dirFor(key: string): string {
    if (!isForgeSignInKey(key)) throw new Error(`not a sign-in key: ${key}`);
    return join(this.root, key);
  }

  /** The sign-in keys with a directory, whatever state their file is in. */
  keys(): readonly string[] {
    // A folder's own stat changes with each entry added, removed or renamed in it.
    return this.keptKeys.of(this.root, () => (existsSync(this.root) ? this.listed().sort() : []));
  }

  private listed(): string[] {
    return readdirSync(this.root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && isForgeSignInKey(entry.name))
      .map((entry) => entry.name);
  }

  /**
   * Every sign-in on a host as the project rule reads them
   * (`@shared/forgeAccounts`), read from their files without any token; an
   * unreadable one names no account.
   */
  accounts(host: string): HeldAccount[] {
    return this.keys()
      .filter((key) => hostOfSignInKey(key) === host)
      .map((key) => {
        const facts = this.readable(key);
        return {
          key,
          host,
          ...(facts?.user ? { user: facts.user } : {}),
          createdAt: facts?.createdAt ?? 0,
        };
      });
  }

  /** The hosts with a directory for any of their accounts, whatever state the files are in. */
  hosts(): string[] {
    return [...new Set(this.keys().map(hostOfSignInKey))].sort();
  }

  /**
   * What a sign-in's file says beside its values: nothing when there is
   * none, `unreadable` when the file is there but broken.
   */
  facts(key: string): ForgeSignInFacts | "unreadable" | undefined {
    return this.keptFacts.of(
      join(this.dirFor(key), SIGN_IN_FILE),
      () => {
        const record = this.read(key);
        if (!record || record === "unreadable") return record;
        const { token: _t, refreshToken: _r, secret: _k, sealed: _s, ...facts } = record;
        return facts;
      },
      // A read can fail for the moment, such as with too many files open, and the file's stat never says when that ends.
      (facts) => typeof facts === "object",
    );
  }

  /** `facts` of a sign-in whose file reads, else nothing. */
  readable(key: string): ForgeSignInFacts | undefined {
    const facts = this.facts(key);
    return facts === "unreadable" ? undefined : facts;
  }

  /**
   * The whole sign-in, its values included, read from its file now: nothing
   * when there is none, `unreadable` when the file is there but broken.
   */
  read(host: string): ForgeSignInRecord | "unreadable" | undefined {
    const file = join(this.dirFor(host), SIGN_IN_FILE);
    if (!existsSync(file)) return undefined;
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<ForgeSignInRecord>;
      const cli =
        parsed.way === "cli" &&
        typeof parsed.program === "string" &&
        isGitHubCliPath(parsed.program);
      const secret = typeof parsed.secret === "string" && parsed.secret ? parsed.secret : undefined;
      const sealed = typeof parsed.sealed === "string" && parsed.sealed ? parsed.sealed : undefined;
      const token = typeof parsed.token === "string" ? parsed.token : "";
      const address =
        parsed.address === undefined ? undefined : commitIdentitySchema.safeParse(parsed.address);
      if (cli) {
        if (parsed.token !== undefined) return "unreadable";
      } else if (!token && !secret && !sealed) return "unreadable";
      return {
        ...(typeof parsed.generation === "string" ? { generation: parsed.generation } : {}),
        ...(typeof parsed.attributionGeneration === "string"
          ? { attributionGeneration: parsed.attributionGeneration }
          : {}),
        ...(typeof parsed.id === "string" && parsed.id ? { id: parsed.id } : {}),
        ...(typeof parsed.user === "string" && parsed.user ? { user: parsed.user } : {}),
        ...(address?.success && !cli ? { address: address.data } : {}),
        token: cli ? "" : token,
        ...(cli ? {} : { ...(secret ? { secret } : {}), ...(sealed ? { sealed } : {}) }),
        ...(!cli && parsed.renews === true ? { renews: true as const } : {}),
        scopes: Array.isArray(parsed.scopes)
          ? parsed.scopes.filter((s) => typeof s === "string")
          : [],
        login: typeof parsed.login === "string" ? parsed.login : null,
        createdAt: typeof parsed.createdAt === "number" ? parsed.createdAt : 0,
        ...(typeof parsed.refreshToken === "string" && parsed.refreshToken
          ? { refreshToken: parsed.refreshToken }
          : {}),
        ...(typeof parsed.expiresAt === "number" ? { expiresAt: parsed.expiresAt } : {}),
        ...(typeof parsed.refreshExpiresAt === "number"
          ? { refreshExpiresAt: parsed.refreshExpiresAt }
          : {}),
        ...(typeof parsed.kind === "string" && parsed.kind ? { kind: parsed.kind } : {}),
        ...(typeof parsed.applicationId === "string" && parsed.applicationId
          ? { applicationId: parsed.applicationId }
          : {}),
        ...(typeof parsed.gitUser === "string" && parsed.gitUser
          ? { gitUser: parsed.gitUser }
          : {}),
        ...(cli ? { way: "cli" as const, program: parsed.program } : {}),
      };
    } catch {
      return "unreadable";
    }
  }

  commitIdentity(host: string, current?: ForgeSignInFacts): CommitIdentity | null {
    try {
      const saved = JSON.parse(
        readFileSync(join(this.dirFor(host), "commit-identity.json"), "utf8"),
      );
      const record = current ?? this.readable(host);
      if (!record || typeof saved.generation !== "string") throw new Error();
      if (attributionGeneration(record) !== saved.generation) return null;
      return commitIdentitySchema.parse(saved.identity);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw new Error(`Cannot read the commit identity for ${host}.`);
    }
  }

  /**
   * The name a crew commit through this account's sign-in carries when
   * neither Commits as nor Git's settings give one: the account's kept
   * private address, none for GitHub CLI's sign-in or an unreadable file.
   */
  accountAddress(key: string): CommitIdentity | null {
    return this.readable(key)?.address ?? null;
  }

  /** Both names an account gives a crew commit (`sessionCommitName`). */
  commitNames(key: string): HostCommitNames {
    return { commitsAs: this.commitIdentity(key), account: this.accountAddress(key) };
  }

  setCommitIdentity(host: string, identity: CommitIdentity | null, expected: string): void {
    const record = this.read(host);
    if (!record || record === "unreadable" || commitIdentityRevision(record) !== expected)
      throw new Error(
        `The connection to ${host} changed. Open its current settings before saving.`,
      );
    const file = join(this.dirFor(host), "commit-identity.json");
    if (identity === null) rmSync(file, { force: true });
    else {
      const value = {
        generation: attributionGeneration(record),
        identity: commitIdentitySchema.parse(identity),
      };
      const temp = `${file}.${process.pid}.tmp`;
      writeFileSync(temp, JSON.stringify(value), { mode: 0o600 });
      renameSync(temp, file);
    }
  }

  replace(host: string, record: ForgeSignInRecord): void {
    const previous = this.read(host);
    const sameAccount =
      previous && previous !== "unreadable" && record.login && previous.login === record.login;
    // A new sign-in invalidates outstanding editor and health reads, even when
    // its verified account still owns the identity. Both changes publish atomically.
    const { attributionGeneration: _oldOwner, ...fresh } = record;
    this.write(host, {
      ...fresh,
      generation: randomUUID(),
      ...(sameAccount ? { attributionGeneration: attributionGeneration(previous) } : {}),
    });
  }

  /** Whether a sign-in file is here for a host, readable or not, without reading what it holds. */
  present(host: string): boolean {
    return filePresent(join(this.dirFor(host), SIGN_IN_FILE));
  }

  /**
   * The sign-in keys with a file here, readable or not, without reading any
   * file: null where the folder cannot be listed, so an unreadable store is
   * never read as none.
   */
  presentHosts(): string[] | null {
    try {
      if (statSync(this.root, { throwIfNoEntry: false }) === undefined) return [];
      return this.listed().filter((key) => this.present(key));
    } catch {
      return null;
    }
  }

  /** Write the one file, whole, never readable by anyone else even mid-write. */
  write(host: string, record: ForgeSignInRecord): void {
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    const dir = this.dirFor(host);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = join(dir, SIGN_IN_FILE);
    const temp = `${file}.${process.pid}.tmp`;
    // GitHub CLI's sign-in is asked for each time, and a kept one is held
    // elsewhere: neither writes a token field.
    const { token, ...rest } = record;
    const kept = token ? record : rest;
    writeFileSync(temp, `${JSON.stringify(kept)}\n`, { mode: 0o600 });
    renameSync(temp, file);
  }

  remove(host: string): void {
    // A project keeps the account it records after a sign-out, and its
    // waiting card names it by login, which only the sign-in knew.
    const record = this.read(host);
    if (record && record !== "unreadable" && record.user && record.login)
      this.rememberLogin(hostOfSignInKey(host), record.user, record.login);
    rmSync(this.dirFor(host), { recursive: true, force: true });
  }

  /**
   * The login an account on `host` last signed in as, by the host's number
   * for it: from its sign-in while one holds it, else from the accounts
   * signed out here (`accounts.json`), never sent anywhere.
   */
  loginOfUser(host: string, user: string): string | undefined {
    for (const key of this.keys().filter((each) => hostOfSignInKey(each) === host)) {
      const facts = this.readable(key);
      if (facts?.user === user && facts.login) return facts.login;
    }
    return this.signedOut()[`${host}#${user}`];
  }

  private signedOut(): Record<string, string> {
    const parsed = this.readRootJson(SIGNED_OUT_FILE);
    if (!parsed || typeof parsed !== "object") return {};
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, string] => typeof entry[1] === "string",
      ),
    );
  }

  private rememberLogin(host: string, user: string, login: string): void {
    this.writeRootJson(SIGNED_OUT_FILE, { ...this.signedOut(), [`${host}#${user}`]: login });
  }

  /** A JSON file at the store's root, or nothing when it is missing or garbled. */
  private readRootJson(name: string): unknown {
    try {
      return JSON.parse(readFileSync(join(this.root, name), "utf8"));
    } catch {
      return undefined;
    }
  }

  /** Replaces a JSON file at the store's root whole, so a reader never meets half of it. */
  private writeRootJson(name: string, value: unknown): void {
    const file = join(this.root, name);
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, `${JSON.stringify(value)}\n`, { mode: 0o600 });
    renameSync(temp, file);
  }

  /** The kept values a sign-out could not forget yet, tried again on each move. */
  forgetting(): KeptSignIn[] {
    const parsed = this.readRootJson(FORGETTING_FILE);
    return Array.isArray(parsed)
      ? parsed.filter(
          (entry): entry is { secret: string } =>
            !!entry && typeof entry === "object" && typeof entry.secret === "string",
        )
      : [];
  }

  setForgetting(entries: readonly KeptSignIn[]): void {
    if (entries.length === 0) {
      rmSync(join(this.root, FORGETTING_FILE), { force: true });
      return;
    }
    this.writeRootJson(FORGETTING_FILE, entries);
  }

  /**
   * One line of a log at the store's root beside every host's directory -
   * never inside one, so signing out keeps the history. Past its size the
   * log keeps its newest half, whole lines only.
   */
  appendHealth(line: string, log = HEALTH_LOG): void {
    mkdirSync(this.root, { recursive: true, mode: 0o700 });
    const file = join(this.root, log);
    appendFileSync(file, `${line}\n`, { mode: 0o600 });
    if (statSync(file).size <= HEALTH_LOG_MAX_BYTES) return;
    const text = readFileSync(file);
    const tail = text.subarray(text.length - HEALTH_LOG_MAX_BYTES / 2);
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, tail.subarray(tail.indexOf(10) + 1), { mode: 0o600 });
    renameSync(temp, file);
  }
}

/** Where a sign-in's lasting value is kept, when its file does not hold it. */
export function keptOf(record: ForgeSignInRecord): KeptSignIn | undefined {
  if (record.way === "cli" || record.token) return undefined;
  if (record.sealed) return { sealed: record.sealed };
  if (record.secret) return { secret: record.secret };
  return undefined;
}

/** One kept value's identity, which the token held in memory for it names. */
export function keptKey(record: ForgeSignInRecord): string {
  const kept = keptOf(record);
  if (!kept) return `file:${record.token}`;
  return "secret" in kept ? `secret:${kept.secret}` : `sealed:${kept.sealed}`;
}

/** Whether a sign-in renews: a refresh token in its file, or a kept one. */
export function renews(record: ForgeSignInRecord): boolean {
  return keptOf(record) ? record.renews === true : record.refreshToken !== undefined;
}

/** Whether a file still holds the same sign-in with the same lasting value. */
export function sameLasting(now: ForgeSignInRecord, then: ForgeSignInRecord): boolean {
  return (
    generation(now) === generation(then) &&
    keptKey(now) === keptKey(then) &&
    now.refreshToken === then.refreshToken
  );
}

/** Whether a file is there: true where it cannot be told, so an unreadable record is never read as none. */
function filePresent(path: string): boolean {
  try {
    return statSync(path, { throwIfNoEntry: false }) !== undefined;
  } catch {
    return true;
  }
}
