import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import type { MachineLoginOutcome } from "@shared/accounts";
import { CLAUDE_ACCESS_IN_USE_TEXT, type ClaudeAccessSource } from "@shared/claudeAccess";
import { CLAUDE_CLIENT_MISSING_TEXT, claudeChipInstallNote } from "@shared/claudeClient";
import { HERE } from "@shared/deviceNames";
import * as m from "@shared/i18n/messages.generated";
import { desktopConventions } from "@shared/platform";
import {
  type AccountBackend,
  type AccountBinding,
  type AccountLoginRequest,
  type AccountRef,
  type AccountStatus,
  type LogoutOutcome,
  statusFromHealth,
} from "../accounts/accountBackend";
import type { CredentialHealth, RenewalOutcome, RenewReason } from "../accounts/credentialHealth";
import { askedFromAView } from "../askedFromAView";
import { absentKeychain, type HostKeychain } from "../host";
import { hostPlatform } from "../platform";
import { type ClaudeAccess, type ClaudeAccessRead, readClaudeAccess } from "./claudeAccess";
import {
  CLAUDE_AUTH_STATUS_ARGS,
  type ClaudeClientCheck,
  checkClaudeClient,
  claudeClientIssueReason,
  claudeClientIssueText,
  LOGIN_IDLE_MS,
  LOGIN_TIMEOUT_MS,
  NO_BROWSER,
  pasteCodeLink,
  type RunClaude,
  resolveClaudeExecutable,
  runClaude,
} from "./claudeCli";
import {
  type ClaudeStoreRead,
  claudeCredentialStamp,
  clearClaudeCredentialCache,
  clearKeychainLock,
  credentialMarker,
  defaultClaudeConfigDir,
  type ReadClaudeStoreOptions,
  readClaudeStore,
} from "./claudeQuota";
import {
  type ClaudeRenewalLine,
  type ClaudeRenewalRecord,
  type ClaudeRenewalStep,
  claudeRenewalRecordAt,
  cleanRenewalText,
  refreshLineCollector,
} from "./claudeRenewalRecord";
import {
  mirrorBeforeLogout,
  runExclusiveStoreTask,
  tryExclusiveStoreTask,
} from "./claudeStoreLease";
import { OWN_FOLDER_PREFIX } from "./claudeTranscript";
import { askClaudeUsage, renewalStepEnd } from "./claudeUsageRead";

/**
 * The Claude account backend (account-broker phase 7). Each Claude account
 * signs in through Claude Code's own browser sign-in into a Claude Code
 * config folder of its own in the person's home folder, beside the
 * terminal's `~/.claude` (`ownFolderFor`), and its client runs there through
 * CLAUDE_CONFIG_DIR. Infinitary never mints or refreshes Anthropic OAuth and
 * never copies the terminal's login. The vault keeps a bookkeeping directory
 * per account row, which records the account's folder (`CLAUDE_FOLDER_FILE`)
 * and is not itself a credential store. An account connected before
 * accounts had folders has no record and runs in the terminal's own login
 * (`~/.claude` + the bare Keychain item) until its next sign-in moves it
 * into a folder of its own. The same Claude login cannot back two accounts
 * (`refuseRepeatedLogin`).
 *
 * The client those runs spawn is the one installed on the machine (F14):
 * Infinitary ships none. A missing or too-old client is a fact about the
 * account, not about its credential - the health carries it as
 * `client_missing` / `client_outdated` with the one sentence to show, the
 * credential is still never a sign-out, and the account serves no model
 * until the client is there (`src/shared/claudeClient.ts`).
 *
 * On a computer that runs work (`pasteCode`) the same holds, with the code
 * Claude's page shows pasted back at the home in place of a browser here.
 *
 * Removing an account with a folder of its own signs that folder's login
 * out with the vendor's `claude auth logout` and deletes the folder. Removing
 * one that runs in the terminal's login does not - that would sign the user
 * out of Claude Code - but for the one login Firstmate made on a computer
 * that runs work from a code the captain pasted before accounts had folders
 * there, which it recorded when it made it (`MADE_LOGIN_FILE`) and signs out
 * again (`signOutMadeLogin`), even once the account has moved into a folder.
 */

/**
 * The record in the account's vault directory naming the Claude Code config
 * folder its login lives in. Written once the folder holds the account's
 * login; an account without one runs in the terminal's own `~/.claude`.
 */
export const CLAUDE_FOLDER_FILE = "claude-folder.json";

/**
 * Where an account's own Claude Code folder goes: beside the terminal's
 * `~/.claude`, named after the account so a person can tell whose it is.
 */
export function ownFolderFor(terminalFolder: string, accountId: string): string {
  const name = accountId.replace(/^acct_/, "").replace(/[^A-Za-z0-9-]/g, "");
  return join(dirname(terminalFolder), `${OWN_FOLDER_PREFIX}${name}`);
}

/**
 * The folder an account's record names, or nothing when it has none or it is
 * not one. Only a folder named as `ownFolderFor` names one counts: signing an
 * account out deletes its folder, so a damaged or restored record naming
 * `~/.claude` or any other folder must never reach that.
 */
export function readOwnFolder(accountDir: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(accountDir, CLAUDE_FOLDER_FILE), "utf8"));
    if (!parsed || typeof parsed !== "object") return undefined;
    const { version, configDir } = parsed as Record<string, unknown>;
    return version === 1 &&
      typeof configDir === "string" &&
      isAbsolute(configDir) &&
      basename(configDir).startsWith(OWN_FOLDER_PREFIX)
      ? configDir
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The record a sign-in with a pasted code kept in the account's vault
 * directory before accounts had folders on a computer that runs work:
 * Firstmate made the terminal's login there, and which login it was (the
 * stamp's digest of its account and organisation, never a token). A login
 * that was already there when the account connected has none, so nothing
 * ever signs it out. No sign-in writes one now.
 */
export const MADE_LOGIN_FILE = "made-login.json";

type MadeLogin = { version: 1; login?: string; at: number };

/** What a sign-in decides from the store under its lease (`loginDecision`). */
type LoginDecision =
  | { kind: "adopt" }
  | { kind: "refuse" }
  | { kind: "login"; before: ClaudeStoreRead };

type LoginOutcome =
  | { kind: "adopt" }
  | { kind: "refuse" }
  | { kind: "signed_in" }
  | { kind: "unfinished"; ran: Awaited<ReturnType<RunClaude>> };

export function readMadeLogin(file: string): MadeLogin | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!parsed || typeof parsed !== "object") return null;
    const { version, login, at } = parsed as Record<string, unknown>;
    if (version !== 1 || typeof at !== "number") return null;
    return typeof login === "string" ? { version, login, at } : { version, at };
  } catch {
    return null;
  }
}

/**
 * Sign in over a store that could not be read: Infinitary starts no new sign-in
 * that could replace a login it cannot see. Only a desktop with a Dock is told
 * to reopen Infinitary from it, since a Mac launched another way can be refused
 * its Keychain item; every other desktop is told to open it again.
 */
export function claudeLoginUnreadableText(platform: string = hostPlatform()): string {
  const here = m.placeThisComputer();
  return desktopConventions(platform).dock
    ? m.accountsClaudeLoginUnreadable({ here })
    : m.accountsClaudeLoginUnreadableReopen({ here });
}

/**
 * The same refusal on a computer that runs work (`pasteCode`), read at its
 * home under that computer's sign-in: the login is there, not on the Mac
 * the captain reads it on.
 */
export const CLAUDE_LOGIN_UNREADABLE_THERE_TEXT =
  "Infinitary couldn't read the Claude login there, so it didn't start a new sign-in over it. Try again.";

/**
 * A sign-in that ended without Claude saying why, as its client's bare
 * "Login failed: " when it cannot reach Claude. The browser page can say the
 * person is set up even then. The account signs in into a folder of its own,
 * which a /login in the Terminal's Claude Code never reaches, so the sentence
 * names that likely cause and another try here.
 */
export function claudeLoginUnfinishedText(): string {
  return m.accountsClaudeLoginUnfinished({ here: m.placeThisComputer() });
}

/**
 * The same on a computer that runs work (`pasteCode`), read at its home.
 * Each account there signs in into its own folder, which a /login in that
 * computer's Claude Code CLI never reaches, so the sentence offers only
 * another try.
 */
export const CLAUDE_LOGIN_UNFINISHED_THERE_TEXT =
  "Claude failed to sign in there. Try again, and paste the code Claude's sign-in page shows.";

export type ClaudeAuthBackendOptions = {
  /** Injectable for tests; production spawns the real client. */
  run?: RunClaude;
  /** Injectable for tests; production looks for the installed executable. */
  available?: () => boolean;
  /**
   * Injectable for tests; production runs `checkClaudeClient` (the installed
   * client and its version against the SDK's floor). A test that injects
   * only `available` gets a client that counts as ready.
   */
  client?: () => Promise<ClaudeClientCheck>;
  /** One store reader for health, identity and login ownership; tests inject scratch stores. */
  readStore?: (configDir: string, options?: ReadClaudeStoreOptions) => Promise<ClaudeStoreRead>;
  /**
   * Host Keychain seam. Production passes `host.keychain` so the grant is
   * Infinitary's. Tests that inject `readStore` can omit this.
   */
  keychain?: HostKeychain;
  /**
   * The terminal's own config folder, beside which each account's own
   * folder goes. Production is `~/.claude`; tests pass a throwaway dir so
   * they never touch the developer's login.
   */
  configDir?: () => string;
  /**
   * Sign in with a code pasted back, and open no browser here: a computer
   * that runs work for another Mac, where a browser would open on a screen
   * nobody watches (docs/helper.md, "Its own sign-ins"). The vendor's own
   * login runs with its browser opener stubbed, its link goes to the
   * bridge, and the code its page shows comes back as the answer to a
   * prompt, onto the client's stdin. Each account signs in into its own
   * folder there, as here.
   */
  pasteCode?: boolean;
  /**
   * Claude access an organization or the person set up for Claude Code (a
   * token command, `claudeAccess.ts`). Production reads it with the client
   * library's own settings reader; a test that injects `readStore` or
   * `available` and not this gets none, so no unit test reads the
   * developer's own Claude settings.
   */
  access?: () => Promise<ClaudeAccessRead>;
  /**
   * The idle renewal step in an account's folder (`askClaudeUsage`), handed
   * this run's client output. Injectable for tests; a test that injects
   * `available` and not this gets a step that fails, so no unit test spawns
   * the developer's real client. A stand-in that resolves answered, with
   * nothing when it has no plan windows to tell of; one that throws did not.
   */
  usageRead?: (
    configDir: string,
    output: (text: string) => void,
    // biome-ignore lint/suspicious/noConfusingVoidType: a stand-in that answered may resolve with nothing.
  ) => Promise<{ planWindows: boolean } | void>;
  /**
   * The local file each renewal's record goes to (`claudeRenewalRecord.ts`);
   * absent, nothing is recorded.
   */
  renewalRecord?: string;
  /** How long a started `claude auth login` may go without printing its link; production `LOGIN_IDLE_MS`. */
  loginIdleMs?: number;
};

export class ClaudeAuthBackend implements AccountBackend {
  readonly id = "claude" as const;
  private readonly run: RunClaude;
  private readonly available: () => boolean;
  private readonly client: () => Promise<ClaudeClientCheck>;
  private readonly readStore: NonNullable<ClaudeAuthBackendOptions["readStore"]>;
  private readonly configDir: () => string;
  private readonly pasteCode: boolean;
  private readonly readAccess: () => Promise<ClaudeAccessRead>;
  private readonly usageRead: NonNullable<ClaudeAuthBackendOptions["usageRead"]>;
  private readonly renewalRecord: ClaudeRenewalRecord | undefined;
  private readonly loginIdleMs: number;

  constructor(options: ClaudeAuthBackendOptions = {}) {
    const keychain = options.keychain ?? absentKeychain;
    this.run = options.run ?? runClaude;
    this.available = options.available ?? (() => resolveClaudeExecutable() !== undefined);
    // An injected `available` is a test's stand-in for the client PROBE, not
    // for the install: with it and no `client`, the client counts as fine so
    // no unit test ever spawns the developer's real Claude Code. The product
    // injects neither and checks the machine.
    this.client =
      options.client ??
      (options.available
        ? async () => ({ state: "ready", executable: "injected" })
        : () => checkClaudeClient());
    this.readStore =
      options.readStore ??
      ((dir, readOptions) => readClaudeStore(dir, { ...readOptions, keychain }));
    this.configDir = options.configDir ?? defaultClaudeConfigDir;
    this.pasteCode = options.pasteCode ?? false;
    this.loginIdleMs = options.loginIdleMs ?? LOGIN_IDLE_MS;
    this.readAccess =
      options.access ??
      (options.readStore || options.available ? async () => ({}) : () => readClaudeAccess());
    this.usageRead =
      options.usageRead ??
      (options.available
        ? async () => {
            throw new Error("A test that stands in for the client names its usage read.");
          }
        : (configDir, output) => askClaudeUsage({ configDir, utilityQos: true, output }));
    this.renewalRecord = options.renewalRecord
      ? claudeRenewalRecordAt(options.renewalRecord)
      : undefined;
  }

  /**
   * The token command the client would sign in with, when an organization
   * or the person set one up for Claude Code. It comes ahead of a
   * subscription sign-in, as it does in the client.
   */
  async access(): Promise<ClaudeAccess | undefined> {
    return (await this.readAccess()).access;
  }

  /**
   * A Claude subscription signs in through Claude itself. There is no
   * key-paste path here on purpose: this backend exists to reach the
   * subscription, and a console key is a different product on a different
   * bill.
   */
  authTypes(): ("oauth" | "api_key")[] {
    return this.available() ? ["oauth"] : [];
  }

  /** No client on this Mac (F14): the chip stays, disabled, and says so. */
  unavailable(): { note: string; detail: string } | undefined {
    return this.available()
      ? undefined
      : { note: claudeChipInstallNote(), detail: CLAUDE_CLIENT_MISSING_TEXT };
  }

  /**
   * Sign a Claude account in through the vendor's own `claude auth login`.
   *
   * On this computer a first connect (`AccountVault.add`), and the next
   * sign-in of an account that runs in the terminal's login, sign in into a
   * new folder of the account's own (`signInIntoOwnFolder`): the terminal's
   * login is neither used nor replaced. An account with a folder signs in
   * again into that folder.
   *
   * On a computer that runs work (`pasteCode`) the same holds, signing in
   * with a code pasted back at the home in place of the browser here.
   *
   * Sign in on an account that exists (`again`) never uses the login the
   * store holds once more: that is the login Anthropic refused, so the
   * vendor's own login runs over it, whether or not Infinitary can read it
   * now (INF-2319). The sign-in counts only when the store then holds a
   * different login (`newLogin`).
   */
  async login(request: AccountLoginRequest): Promise<void> {
    if (request.type !== "oauth") {
      throw new Error("A Claude subscription signs in through Claude, not with a key.");
    }
    // The first step goes before anything that can wait, so the screen
    // leaves "Connecting" at once and offers Cancel while the checks run.
    request.bridge.notify({
      providerId: request.providerId,
      accountId: request.accountId,
      kind: "progress",
      message: m.accountsClaudeChecking(),
    });
    // No client, no account: the sentence says what to do (F14). An
    // existing machine login changes nothing here - nothing could run it.
    const issue = claudeClientIssueText(await this.client());
    if (issue) throw new Error(issue);
    // The access an organization or the person set up for Claude Code is
    // what the client signs in with: nothing to sign in to here, no browser,
    // on Connect and on the row's Try again alike.
    const access = await this.access();
    if (access) {
      request.bridge.notify({
        providerId: request.providerId,
        accountId: request.accountId,
        kind: "info",
        message: CLAUDE_ACCESS_IN_USE_TEXT[access.source],
      });
      return;
    }
    const own = readOwnFolder(request.dir);
    if (own === undefined) {
      await this.signInIntoOwnFolder(request);
      return;
    }
    mkdirSync(own, { recursive: true, mode: 0o700 });
    await this.signInto(request, own, false);
    await this.refuseRepeatedLogin(request, own, false);
  }

  /** The vendor's own sign-in into `dir`: a pasted code where work runs, else the browser here. */
  private signInto(request: AccountLoginRequest, dir: string, fresh: boolean): Promise<void> {
    // A Cancel pressed during the checks before it has no run to stop yet.
    if (request.bridge.signal?.aborted) return Promise.reject(new Error("Sign in cancelled"));
    return this.pasteCode
      ? this.loginWithPastedCode(request, dir, fresh)
      : this.loginWithBrowser(request, dir, fresh);
  }

  /**
   * The account's first sign-in into a folder of its own. The folder is
   * new, so Claude's browser sign-in always runs; the folder is recorded
   * only once it holds a login no other account has and, for an account
   * moving from the terminal's login, the login it had (`formerLogin`), so
   * the row stays the person it names. Otherwise it is signed out and
   * deleted, leaving the account as it was; a row moves to another person
   * by Disconnect and Add.
   */
  private async signInIntoOwnFolder(request: AccountLoginRequest): Promise<void> {
    const folder = ownFolderFor(this.configDir(), request.accountId);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    try {
      await this.signInto(request, folder, true);
      if (request.formerLogin !== undefined) {
        const { login } = claudeCredentialStamp(
          await this.readStore(folder, { bypassCache: true }).catch(
            (): ClaudeStoreRead => ({ state: "unreadable" }),
          ),
        );
        if (login !== request.formerLogin) throw new Error(m.accountsClaudeNotThisAccount());
      }
      await this.refuseRepeatedLogin(request, folder, true);
      writeFileSync(
        join(request.dir, CLAUDE_FOLDER_FILE),
        `${JSON.stringify({ version: 1, configDir: folder })}\n`,
        { mode: 0o600 },
      );
    } catch (caught) {
      await this.signOutOwnFolder(folder);
      throw caught;
    }
  }

  /**
   * The same Claude login cannot back two accounts: their allowance is one
   * allowance, and routing between them would move work nowhere. The login
   * is the digest of its account and organization (`claudeCredentialStamp`),
   * so a work seat and a personal plan under one email address stay two
   * logins. A repeat is signed out of the folder it was just written to
   * (a new folder by `signInIntoOwnFolder`, which also deletes it) and
   * refused in a sentence.
   * Another account's store that cannot be read now is not compared.
   */
  private async refuseRepeatedLogin(
    request: AccountLoginRequest,
    folder: string,
    fresh: boolean,
  ): Promise<void> {
    const { login } = claudeCredentialStamp(
      await this.readStore(folder, { bypassCache: true }).catch(
        (): ClaudeStoreRead => ({ state: "unreadable" }),
      ),
    );
    if (login === undefined) return;
    for (const other of request.relatedAccounts ?? []) {
      const theirs = this.folderOf(other);
      if (theirs === folder) continue;
      const read = await this.readStore(theirs).catch(
        (): ClaudeStoreRead => ({ state: "unreadable" }),
      );
      if (claudeCredentialStamp(read).login !== login) continue;
      // A new folder is signed out and deleted by its caller's catch.
      if (!fresh) await this.signOutFolderLogin(folder);
      throw new Error(m.accountsClaudeAlreadyConnected());
    }
  }

  /** The folder an account's login lives in: its own, or the terminal's. */
  private folderOf(account: AccountRef): string {
    return readOwnFolder(account.dir) ?? this.configDir();
  }

  /** The vendor's own sign-out of one folder's login, under its store lease. */
  private async signOutFolderLogin(folder: string): Promise<MachineLoginOutcome> {
    const outcome = await runExclusiveStoreTask(folder, async (): Promise<MachineLoginOutcome> => {
      try {
        await this.run(["auth", "logout"], folder);
      } catch {
        return "not-signed-out";
      }
      return (await this.statusNow(folder))?.connected === false ? "signed-out" : "not-signed-out";
    });
    clearKeychainLock(folder);
    clearClaudeCredentialCache(folder);
    return outcome;
  }

  /**
   * Sign an account's own folder out and delete it. The client removes the
   * folder's Keychain item on sign-out; a sign-out that fails leaves that
   * item, which names only this folder, so nothing else ever reads it.
   */
  private async signOutOwnFolder(folder: string): Promise<MachineLoginOutcome> {
    const outcome = await this.signOutFolderLogin(folder);
    try {
      rmSync(folder, { recursive: true, force: true });
    } catch {
      // The folder holds no login once signed out; a leftover is only files.
    }
    return outcome;
  }

  /**
   * Use the login here, start the vendor's sign-in, or refuse, from the
   * store as it is now. Caller holds the exclusive store lease, so the
   * status read is the already-held one: a nested lease would defer and look
   * like no answer. A sign-in keeps what the store held before it, so its
   * end can tell a new login from the one that was there.
   */
  private async loginDecision(dir: string, again: boolean): Promise<LoginDecision> {
    // Login compares actual credentials on both sides of the client's write.
    // A rewrite can share the previous modification date, so a cached baseline
    // could count a credential that was already there as a successful sign-in.
    const evidence = await this.readStore(dir, { bypassCache: true });
    if (again && evidence.state !== "absent") return { kind: "login", before: evidence };
    if (evidence.state === "present") return { kind: "adopt" };
    const word = await this.statusNow(dir);
    if (word?.connected === true) return { kind: "adopt" };
    // The status read can rewrite the store, and a wait can change what we
    // could not read. Only the reading after that is current.
    const latest = await this.readStore(dir, { bypassCache: true });
    if (latest.state === "present") return { kind: "adopt" };
    if (latest.state === "unreadable") return { kind: "refuse" };
    if (word?.connected === false) return { kind: "login", before: latest };
    return { kind: "refuse" };
  }

  /**
   * Whether the store holds a new login since `before`, whatever the client
   * process did. Caller holds the store lease. The login that was there
   * before is not a new one: on Sign in it is the one Anthropic refused.
   * Where the store was empty, Claude had said it was signed out, so
   * anything there now, or Claude's word that it is signed in, is new.
   * Otherwise a store that cannot tell the two apart counts only on a run
   * that finished cleanly and the client's own word that it is signed in.
   */
  private async newLogin(
    dir: string,
    before: ClaudeStoreRead,
    code?: number | null,
  ): Promise<boolean> {
    // The client may have saved within the file or Keychain date's resolution.
    // Read through the cache without changing the read's prompting consent.
    const after = await this.readStore(dir, { bypassCache: true });
    if (after.state === "present" && before.state === "present") {
      return credentialMarker(after.auth) !== credentialMarker(before.auth);
    }
    if (before.state === "absent" && after.state !== "absent") return true;
    if (before.state !== "absent" && code !== 0) return false;
    return (await this.statusNow(dir))?.connected === true;
  }

  /**
   * The vendor's own login on this computer. The client opens the browser,
   * but for a paired view's request, where no browser opens here and the
   * link it prints opens on that view (docs/view.md, "Pages it would open").
   * The link it prints is kept, so the person can open that page again, and
   * a code the page shows can be pasted back: stdin stays open for that,
   * and cancelling the prompt stops the client. The whole wait, including
   * time spent behind another sign-in, is the one five-minute bound.
   *
   * A first connect already waiting re-reads the store once it holds the
   * lease. If the one in front saved a login, this one uses it and starts
   * no second browser login. The vendor sends a failed token exchange to the
   * same page as success; that page is not the sign-in, and a run that
   * stops after saving a new login is still a new login.
   */
  private async loginWithBrowser(
    request: AccountLoginRequest,
    dir: string,
    fresh: boolean,
  ): Promise<void> {
    const started = Date.now();
    const { bridge } = request;
    const fromAView = askedFromAView();
    let pasted: (code: string) => void = () => {};
    let stopped: (reason: unknown) => void = () => {};
    const paste = new Promise<string>((resolve, reject) => {
      pasted = resolve;
      stopped = reject;
    });
    // A paste the run never waited for (it ended first) is nobody's failure.
    paste.catch(() => {});
    const stop = () => stopped(new Error("Sign in cancelled"));
    bridge.signal?.addEventListener("abort", stop, { once: true });
    let output = "";
    let asked = false;
    const timedOut = () => new Error("Claude did not respond in time.");
    try {
      const outcome = await runExclusiveStoreTask(dir, async (): Promise<LoginOutcome> => {
        // A login the sign-in in front saved is used even after a long wait;
        // only a new browser sign-in needs time left. A new folder has no
        // login to use, so its sign-in always runs.
        const decision: LoginDecision = fresh
          ? { kind: "login", before: await this.readStore(dir, { bypassCache: true }) }
          : await this.loginDecision(dir, true);
        if (decision.kind !== "login") return decision;
        const left = LOGIN_TIMEOUT_MS - (Date.now() - started);
        if (left <= 0) throw timedOut();
        bridge.notify({
          providerId: request.providerId,
          accountId: request.accountId,
          kind: "progress",
          message: "Opening Claude in your browser to sign in...",
        });
        let ran: Awaited<ReturnType<RunClaude>>;
        const silent = this.silentLimit(() => asked, stopped);
        try {
          ran = await this.run(["auth", "login", "--claudeai"], dir, {
            timeoutMs: left,
            ...(fromAView ? { env: { BROWSER: NO_BROWSER } } : {}),
            paste,
            onStdout: (chunk) => {
              output += chunk;
              if (asked) return;
              const link = pasteCodeLink(output);
              if (!link) return;
              asked = true;
              const notice = {
                providerId: request.providerId,
                accountId: request.accountId,
                kind: "auth_url" as const,
                message: "Finish signing in with your browser, then come back here.",
                url: link,
              };
              bridge.notify(notice);
              if (fromAView) {
                void bridge.openExternal(link).catch(() => {
                  bridge.notify({ ...notice, openFailed: true });
                });
              }
              bridge
                .prompt({
                  promptId: randomUUID(),
                  providerId: request.providerId,
                  accountId: request.accountId,
                  kind: "manual_code",
                  message: "Paste the code the page shows, if it asks for one.",
                  placeholder: "paste the code",
                })
                .then(pasted, stopped);
            },
          });
        } catch (caught) {
          // A client we stopped may already have saved the login. The store,
          // not the thrown timer, says whether this sign-in finished.
          if (await this.newLogin(dir, decision.before)) return { kind: "signed_in" };
          throw caught;
        } finally {
          clearTimeout(silent);
        }
        // The store is the authority, not the exit code, and not the page the
        // vendor showed. A failed exchange still redirects there.
        return (await this.newLogin(dir, decision.before, ran.code))
          ? { kind: "signed_in" }
          : { kind: "unfinished", ran };
      });
      if (outcome.kind === "adopt") {
        this.finishAdopted(request);
        return;
      }
      if (outcome.kind === "refuse") throw new Error(claudeLoginUnreadableText());
      if (outcome.kind === "unfinished") {
        throw new Error(
          unfinishedWords(outcome.ran, claudeLoginUnfinishedText(), (error) =>
            m.accountsClaudeLoginCrashed({ error }),
          ),
        );
      }
    } finally {
      bridge.signal?.removeEventListener("abort", stop);
      stop();
    }
  }

  /**
   * The vendor's login prints its link as soon as it starts. One that has
   * printed none within `loginIdleMs` is stopped through its paste, with
   * words, rather than left to the five-minute limit.
   */
  private silentLimit(
    asked: () => boolean,
    stopped: (reason: unknown) => void,
  ): ReturnType<typeof setTimeout> {
    return setTimeout(() => {
      if (!asked()) stopped(new Error(m.accountsClaudeLoginSilent()));
    }, this.loginIdleMs);
  }

  /** The machine login is already here: say so, and do not open a browser. */
  private finishAdopted(request: AccountLoginRequest): void {
    request.bridge.notify({
      providerId: request.providerId,
      accountId: request.accountId,
      kind: "info",
      message: `Using the Claude login on ${HERE.this}.`,
    });
  }

  /**
   * The vendor's own login with no browser here (`pasteCode`): its link,
   * the one whose page shows a code, goes to the bridge as a link to open
   * elsewhere, the code comes back as the answer to one prompt, and the
   * client takes it on its stdin and finishes the exchange itself. The
   * store, not the exit code, says whether it signed in. Stopping the
   * sign-in stops the client. A new folder has no login to use, so its
   * sign-in always runs (`fresh`).
   */
  private async loginWithPastedCode(
    request: AccountLoginRequest,
    dir: string,
    fresh: boolean,
  ): Promise<void> {
    const { bridge } = request;
    let pasted: (code: string) => void = () => {};
    let stopped: (reason: unknown) => void = () => {};
    const paste = new Promise<string>((resolve, reject) => {
      pasted = resolve;
      stopped = reject;
    });
    // A paste the run never waited for (it ended first) is nobody's failure.
    paste.catch(() => {});
    const stop = () => stopped(new Error("Sign in cancelled"));
    bridge.signal?.addEventListener("abort", stop, { once: true });
    let output = "";
    let asked = false;
    try {
      const outcome = await runExclusiveStoreTask(dir, async (): Promise<LoginOutcome> => {
        const decision: LoginDecision = fresh
          ? { kind: "login", before: await this.readStore(dir, { bypassCache: true }) }
          : await this.loginDecision(dir, true);
        if (decision.kind !== "login") return decision;
        let ran: Awaited<ReturnType<RunClaude>>;
        const silent = this.silentLimit(() => asked, stopped);
        try {
          ran = await this.run(["auth", "login", "--claudeai"], dir, {
            timeoutMs: LOGIN_TIMEOUT_MS,
            env: { BROWSER: NO_BROWSER },
            paste,
            onStdout: (chunk) => {
              output += chunk;
              if (asked) return;
              const link = pasteCodeLink(output);
              if (!link) return;
              asked = true;
              bridge.notify({
                providerId: request.providerId,
                accountId: request.accountId,
                kind: "auth_url",
                message: "Open the link in your browser and sign in. Then paste the code it shows.",
                url: link,
              });
              bridge
                .prompt({
                  promptId: randomUUID(),
                  providerId: request.providerId,
                  accountId: request.accountId,
                  kind: "manual_code",
                  message: "Paste the code Claude shows.",
                  placeholder: "paste the code",
                })
                .then(pasted, stopped);
            },
          });
        } catch (caught) {
          if (await this.newLogin(dir, decision.before)) return { kind: "signed_in" };
          throw caught;
        } finally {
          clearTimeout(silent);
        }
        return (await this.newLogin(dir, decision.before, ran.code))
          ? { kind: "signed_in" }
          : { kind: "unfinished", ran };
      });
      if (outcome.kind === "adopt") {
        this.finishAdopted(request);
        return;
      }
      if (outcome.kind === "refuse") throw new Error(CLAUDE_LOGIN_UNREADABLE_THERE_TEXT);
      if (outcome.kind === "unfinished") {
        throw new Error(
          unfinishedWords(outcome.ran, CLAUDE_LOGIN_UNFINISHED_THERE_TEXT, (error) =>
            m.accountsClaudeLoginCrashedThere({ error }),
          ),
        );
      }
    } finally {
      bridge.signal?.removeEventListener("abort", stop);
      stop();
    }
  }

  /**
   * An account with a folder of its own signs that folder out and deletes
   * it. The terminal's login is signed out only when Firstmate made it for
   * this account from a pasted code, before accounts had folders on a
   * computer that runs work (`signOutMadeLogin`), whether or not the account
   * has moved into a folder since. Any other login there is the user's own
   * Claude Code login, which Infinitary does not own: running
   * `claude auth logout` over it would sign them out of Claude Code.
   */
  async logout(account: AccountRef): Promise<LogoutOutcome> {
    const own = readOwnFolder(account.dir);
    if (own) await mirrorBeforeLogout(own);
    const made = await this.signOutMadeLogin(join(account.dir, MADE_LOGIN_FILE));
    clearKeychainLock(this.configDir());
    clearClaudeCredentialCache(this.configDir());
    if (own === undefined) return { login: made };
    const login = await this.signOutOwnFolder(own);
    return { login: made === "not-signed-out" ? made : login };
  }

  /**
   * Signs out the login Firstmate made here, as `file` records it, with the
   * vendor's own `claude auth logout`: `kept` with no record (a login it
   * adopted) or once another login took its place, and only while the login
   * here is still the one it made. Whose login it is comes from the stamp's
   * digest, which a renewal does not change; when either side cannot be
   * read it signs nothing out. The client's own word afterwards says whether
   * the login went. It runs where the work runs, in this user's login
   * session, since the client keeps the login in that session's Keychain
   * (docs/helper.md, "Removed").
   */
  async signOutMadeLogin(file: string): Promise<MachineLoginOutcome> {
    const made = readMadeLogin(file);
    if (!made) return "kept";
    const dir = this.configDir();
    return runExclusiveStoreTask(dir, async (): Promise<MachineLoginOutcome> => {
      // Gone already: signed out by hand, or by an earlier try.
      if ((await this.statusNow(dir))?.connected === false) return "signed-out";
      const { login } = claudeCredentialStamp(
        await this.readStore(dir).catch((): ClaudeStoreRead => ({ state: "unreadable" })),
      );
      if (login !== undefined && made.login !== undefined && login !== made.login) return "kept";
      if (login === undefined || made.login === undefined) return "not-signed-out";
      try {
        await this.run(["auth", "logout"], dir);
      } catch {
        return "not-signed-out";
      }
      return (await this.statusNow(dir))?.connected === false ? "signed-out" : "not-signed-out";
    });
  }

  /**
   * Sessions own renewal. After a vendor rejection only, and only while no
   * client, a session or a model list read, is live on the account and its
   * store slot is free, ask the idle
   * client its own usage read once (`askClaudeUsage`): the client refreshes
   * its saved sign-in before sending it. No proactive refresh, command ladder
   * or wait. The outcome is judged only by whether the saved sign-in changed,
   * read after the step on every path: a client that renewed and then failed
   * or ran out of time still renewed. This keeps AccountBackend.renew as the
   * one recovery seam for every provider.
   */
  async renew(account: AccountRef, reason: RenewReason): Promise<RenewalOutcome> {
    if (reason !== "vendor_rejected") return { outcome: "unsupported" };
    const started = Date.now();
    const { step, ...outcome } = await this.renewOnce(account);
    await this.recordRenewal(account, outcome, step, Date.now() - started);
    return outcome;
  }

  /** The outcome, and the client step when one ran. */
  private async renewOnce(
    account: AccountRef,
  ): Promise<RenewalOutcome & { step?: ClaudeRenewalStep }> {
    // The client runs the token command again itself after a refusal; the
    // app has nothing of its own to renew.
    if (await this.access()) return { outcome: "unsupported" };
    const dir = this.folderOf(account);
    const claimed = await tryExclusiveStoreTask(
      dir,
      async (): Promise<RenewalOutcome & { step?: ClaudeRenewalStep }> => {
        const options = { preferKeychain: true, bypassCache: true };
        const before = await this.readStore(dir, options);
        if (before.state !== "present") {
          return { outcome: before.state === "absent" ? "no_credential" : "unreadable" };
        }
        const output = refreshLineCollector();
        const step = await this.usageRead(dir, output.write).then(
          (answer): ClaudeRenewalStep => ({
            ended: "answered",
            ...(answer ? { planWindows: answer.planWindows } : {}),
            lines: output.lines(),
          }),
          (caught: unknown): ClaudeRenewalStep => ({
            ended: renewalStepEnd(caught),
            lines: output.lines(),
            error: cleanRenewalText(caught instanceof Error ? caught.message : String(caught)),
          }),
        );
        const after = await this.readStore(dir, options);
        if (after.state !== "present") return { outcome: "unreadable", step };
        if (credentialMarker(after.auth) !== credentialMarker(before.auth)) {
          return { outcome: "renewed", step };
        }
        return { outcome: step.ended === "answered" ? "unchanged" : "failed", step };
      },
    );
    return claimed.ran
      ? claimed.value
      : { outcome: claimed.refusal === "session_active" ? "deferred_session" : "deferred_busy" };
  }

  /**
   * One line in the local renewal record: typed outcomes, the client's
   * version and the step's cleaned lines, the account by its internal id.
   * The usage answer's windows are noted as present or not and never read
   * as an allowance reading (docs/claude-renew-probe.md, "The record").
   */
  private async recordRenewal(
    account: AccountRef,
    outcome: RenewalOutcome,
    step: ClaudeRenewalStep | undefined,
    ms: number,
  ): Promise<void> {
    if (!this.renewalRecord) return;
    const client = await this.client().catch(() => undefined);
    const version = client && client.state !== "missing" ? client.version : undefined;
    const line: ClaudeRenewalLine = {
      at: new Date().toISOString(),
      account: account.accountId,
      outcome: outcome.outcome,
      ...(step ? { step: step.ended } : {}),
      ...(step?.planWindows !== undefined ? { planWindows: step.planWindows } : {}),
      ...(version ? { client: version } : {}),
      ms,
      ...(step && step.lines.length > 0 ? { lines: step.lines } : {}),
      ...(step?.error ? { error: step.error } : {}),
    };
    await this.renewalRecord.append(line);
  }

  /**
   * Health reads the account's store, never a refreshing client status poll.
   * Its modification-date cache follows the live client's writes. Saved expiry
   * remains advisory; only an absent store is unsigned, unreadable is degraded.
   */
  async health(account: AccountRef): Promise<CredentialHealth> {
    const client = await this.client();
    const version = client.state === "missing" ? undefined : client.version;
    const { access, gateway } = await this.readAccess();
    // A token command set up for Claude Code is what the client signs in
    // with, ahead of any subscription in the store: the store is not read,
    // and the access's digest is the login a refusal is recorded under. An
    // address alone leaves the subscription serving, through that address.
    const health: CredentialHealth = access
      ? {
          state: "healthy",
          authType: "api_key",
          access: access.source,
          stamp: { login: `access:${access.digest}`, ...(version ? { client: version } : {}) },
        }
      : await this.subscriptionHealth(account, version, gateway);
    // The client is a fact beside the credential (F14): a live login with
    // no client to run it is degraded with the sentence, never a sign-out,
    // and a sign-out stays a sign-out whatever the client's state.
    const issue = claudeClientIssueReason(client);
    if (issue === undefined || health.state === "unsigned" || health.state === "needs_reauth") {
      return health;
    }
    const detail = claudeClientIssueText(client);
    return { ...health, state: "degraded", reason: issue, ...(detail ? { detail } : {}) };
  }

  /**
   * A subscription's health, saying which login it is (`AccountView.claudeLogin`),
   * signed in or not: a computer's home reads it off any of its Claude rows to
   * know whether that computer takes another Claude account.
   */
  private async subscriptionHealth(
    account: AccountRef,
    version: string | undefined,
    gateway: ClaudeAccessSource | undefined,
  ): Promise<CredentialHealth> {
    const health = {
      ...(await this.storeHealth(this.folderOf(account), version)),
      ...(gateway ? { gateway } : {}),
    };
    return { ...health, claudeLogin: readOwnFolder(account.dir) ? "own-folder" : "terminal" };
  }

  /** Health, identity and the real-refusal stamp from one silent read of the store. */
  private async storeHealth(
    folder: string,
    version: string | undefined,
  ): Promise<CredentialHealth> {
    const read = await this.readStore(folder);
    const credential = this.credentialHealth(read);
    const stamp = { ...claudeCredentialStamp(read), ...(version ? { client: version } : {}) };
    return Object.keys(stamp).length > 0 ? { ...credential, stamp } : credential;
  }

  /** A store we cannot read is stale, never evidence that a login went away. */
  private credentialHealth(read: ClaudeStoreRead): CredentialHealth {
    if (read.state === "present") {
      const identity = {
        ...(read.identity.label ? { label: read.identity.label } : {}),
        ...(read.identity.organization ? { organization: read.identity.organization } : {}),
        ...(read.auth.subscriptionType ? { plan: planLabel(read.auth.subscriptionType) } : {}),
      };
      return {
        state: "healthy",
        authType: "oauth",
        ...(Object.keys(identity).length ? { identity } : {}),
        ...(read.auth.expiresAt !== undefined ? { expiresAt: read.auth.expiresAt } : {}),
      };
    }
    return read.state === "unreadable"
      ? { state: "degraded", reason: read.reason ?? "unknown" }
      : { state: "unsigned" };
  }

  async status(account: AccountRef): Promise<AccountStatus> {
    return statusFromHealth(await this.health(account));
  }

  /** The client's own status read, inside a store task already held; nothing when it cannot answer. */
  private async statusNow(dir: string): Promise<AccountStatus | undefined> {
    try {
      return parseJsonStatus((await this.run([...CLAUDE_AUTH_STATUS_ARGS], dir)).stdout);
    } catch {
      return undefined;
    }
  }

  binding(account: AccountRef): AccountBinding {
    const own = readOwnFolder(account.dir);
    return own === undefined ? { via: "default-login" } : { via: "own-folder", configDir: own };
  }
}

export function parseStatus(stdout: string): AccountStatus {
  return parseJsonStatus(stdout) ?? { connected: false };
}

/**
 * The same read, keeping the one distinction `status` turns on: `undefined`
 * means the client did not give us an answer at all, which is not the same
 * claim as "this store is signed out".
 */
function parseJsonStatus(stdout: string): AccountStatus | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object") return undefined;
  const record = parsed as Record<string, unknown>;
  if (typeof record.loggedIn !== "boolean") return undefined;
  if (!record.loggedIn) return { connected: false };
  const email = typeof record.email === "string" ? record.email : undefined;
  const subscription =
    typeof record.subscriptionType === "string" ? record.subscriptionType : undefined;
  const organization = typeof record.orgName === "string" && record.orgName ? record.orgName : "";
  const identity =
    email || subscription
      ? {
          ...(email ? { label: email } : {}),
          ...(organization ? { organization } : {}),
          ...(subscription ? { plan: planLabel(subscription) } : {}),
        }
      : undefined;
  return {
    connected: true,
    authType: record.authMethod === "apiKey" ? "api_key" : "oauth",
    ...(identity ? { identity } : {}),
  };
}

/** Plan names as the user knows them, not as the API spells them. */
function planLabel(subscriptionType: string): string {
  const known: Record<string, string> = {
    max: "Max",
    pro: "Pro",
    team: "Team",
    enterprise: "Enterprise",
  };
  return known[subscriptionType] ?? subscriptionType;
}

/** The line Node.js prints last when an uncaught error ends its process. */
const NODE_CRASH_FOOTER = /^Node\.js v\d+\.\d+\.\d+$/;
/** The line naming an uncaught error: "Error: ...", "TypeError [ERR_X]: ...". */
const NODE_ERROR_LINE = /^[A-Za-z]*(?:Error|Exception)\b[^:]*:\s/;

/**
 * Why a login run left no new login. A run that ended cleanly said what it
 * did on stdout, which is no reason; only what it wrote as an error is.
 */
function unfinishedWords(
  ran: Awaited<ReturnType<RunClaude>>,
  text: string,
  crashed: (error: string) => string,
): string {
  return loginFailure(ran.stderr, ran.code === 0 ? "" : ran.stdout, text, crashed);
}

/**
 * Claude's own words when a sign-in fails; a generic message helps nobody.
 * Its error stream says why when it says anything, before what it printed
 * while it waited. A line ending in a colon only introduces a reason, so an
 * error stream of those alone ("Login failed: ") gives none: the sign-in
 * then ends with `unfinished`, never the bare label or a waiting line.
 *
 * A client that died in Node.js itself (#1701) wrote a stack trace whose
 * last lines are the printed error object's closing brackets and Node's
 * footer ("Node.js v24.14.1"), which say nothing. Its error line ("Error:
 * Cannot find module ...") is the reason, inside `crashed`'s sentence saying
 * Claude Code broke before signing in and should be reinstalled or updated.
 */
function loginFailure(
  stderr: string,
  stdout: string,
  unfinished: string,
  crashed: (error: string) => string,
): string {
  const lines = (stream: string) =>
    stream
      .split("\n")
      .map((line) => line.trim())
      // What it printed while it waited is not why it stopped: the authorize
      // URL is machinery, and by failure time it is spent, as are its prompts.
      .filter(
        (line) =>
          line &&
          !line.includes("https://") &&
          !line.startsWith("Opening browser") &&
          !line.includes("Paste code here"),
      );
  const why = lines(stderr);
  const footer = why.at(-1);
  if (footer && NODE_CRASH_FOOTER.test(footer)) {
    return crashed(why.find((line) => NODE_ERROR_LINE.test(line)) ?? footer);
  }
  const said = (why.length > 0 ? why : lines(stdout)).filter((line) => !line.endsWith(":"));
  return said.slice(-3).join(" ") || unfinished;
}
