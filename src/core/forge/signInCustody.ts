import { randomUUID } from "node:crypto";
import { hostOfSignInKey } from "@shared/forgeAccounts";
import * as m from "@shared/i18n/messages.generated";
import {
  intoOf,
  isoOf,
  keptName,
  keptReason,
  lifetimeOf,
  messageOf,
  type Renewal,
} from "./signInReadings";
import {
  type ForgeSignInRecord,
  keptKey,
  keptOf,
  RENEW_LEAD_MS,
  renews,
  sameLasting,
} from "./signInStore";
import type {
  ForgeIssued,
  ForgeRenewal,
  ForgeServer,
  ForgeSignInProvider,
  ForgeSignInsOptions,
} from "./signIns";
import {
  type ForgeSignInValues,
  type KeptAnswer,
  type KeptSignIn,
  leavingValues,
} from "./signInValues";

/** A token in memory only, for the kept value it came from (`keptKey`). */
type Held = { from: string; token: string; expiresAt?: number };

/** What custody reads and calls on `ForgeSignIns`. */
export type SignInCustodyReach = {
  options: Pick<ForgeSignInsOptions, "store" | "values" | "onRenewed">;
  /** Every sign-in key on file. */
  signedInHosts: () => string[];
  usable: (host: string) => ForgeSignInRecord | undefined;
  provider: (key: string) => ForgeSignInProvider | undefined;
  serverFor: (kind: string) => ForgeServer | undefined;
  write: (line: string) => void;
  log: (message: string) => void;
  now: () => number;
};

/**
 * Where each sign-in's values are while the app runs (docs/forge.md, "Where a
 * sign-in is kept"): the token held in memory, the lasting value in this
 * computer's custody, and everything that changes either - renewal, the move
 * out of a file, the seal before a first mate leaves, and forgetting.
 */
export class SignInCustody {
  private readonly renewing = new Map<string, Promise<Renewal>>();
  /** Each kept sign-in's token, in memory only: a renewal's, or a token read once from its custody. */
  private readonly held = new Map<string, Held>();
  /** Kept values this computer answered it can never open, by `keptKey`: those sign-ins need making again. */
  private readonly unopenable = new Set<string>();
  private readonly reading = new Map<string, Promise<KeptAnswer<string>>>();
  private readonly moving = new Map<string, Promise<void>>();
  private forgettingLeft: Promise<void> | undefined;
  /** Kept sign-ins whose renewal found the host or the store unable to answer, until the next tick. */
  private readonly renewPaused = new Set<string>();
  private values: ForgeSignInValues | undefined;

  constructor(private readonly reach: SignInCustodyReach) {
    this.values = reach.options.values;
  }

  /** A sign-out, or a sign-in through GitHub CLI, holds no token of an earlier one. */
  drop(host: string): void {
    this.held.delete(host);
  }

  /** A health tick or Check now asks a paused renewal again. */
  resumeRenewals(): void {
    this.renewPaused.clear();
  }

  /**
   * Where this computer keeps its sign-ins from now on: the home's Secrets
   * once they open after the forges started. A file still holding its token
   * moves on the next `move`.
   */
  keepValuesIn(values: ForgeSignInValues): void {
    this.values = values;
  }

  /**
   * Moves each sign-in whose file still holds its token into this
   * computer's custody, and forgets the entries a sign-out could not; never
   * rejects. The app's start and each health tick ask it.
   */
  async move(): Promise<void> {
    if (!this.values) return;
    await this.forgetLeft();
    await Promise.all(this.reach.signedInHosts().map((host) => this.moveHost(host)));
  }

  /**
   * Before a first mate moves away from this computer (docs/forge.md,
   * "Where a sign-in is kept"): each sign-in kept in Secrets is sealed into
   * its file under `sealed`, this computer's own sealing key its work half
   * opens after the move, and its entry is forgotten, so the record carries
   * none to the new home. A sign-in whose value cannot be read or sealed now
   * stays as it was. From here on this run seals what it renews and takes
   * no seal back into Secrets; a move that fails starts the app again, and
   * that start's move takes them back. Never rejects.
   */
  async sealForLeaving(sealed: ForgeSignInValues): Promise<void> {
    const home = this.values;
    if (home?.kind !== "secret" || sealed.kind !== "sealed") return;
    // Entries a sign-out could not forget would otherwise cross with the record too.
    await this.forgetLeft();
    this.values = leavingValues(home, sealed);
    await Promise.all(this.reach.signedInHosts().map((host) => this.sealHost(host, home, sealed)));
  }

  /** One host's seal, after any move or seal of it already running; renewals asked meanwhile wait for it. */
  private sealHost(host: string, home: ForgeSignInValues, sealed: ForgeSignInValues) {
    const before = this.moving.get(host) ?? Promise.resolve();
    const seal: Promise<void> = before
      .then(() => this.runSeal(host, home, sealed))
      .catch((caught) =>
        // i18n-exempt: a line for the console log, never shown to a person
        this.reach.log(`could not seal the sign-in for ${host}: ${messageOf(caught)}`),
      )
      .finally(() => {
        if (this.moving.get(host) === seal) this.moving.delete(host);
      });
    this.moving.set(host, seal);
    return seal;
  }

  private async runSeal(host: string, home: ForgeSignInValues, sealed: ForgeSignInValues) {
    // A renewal already running keeps its new value in the entry before it is read.
    await this.renewing.get(host);
    const record = this.reach.usable(host);
    const kept = record ? keptOf(record) : undefined;
    if (!record || !kept || !("secret" in kept)) return;
    const name = this.reach.provider(host)?.name ?? host;
    const opened = await home
      .use({ host, name, kept, use: "read", work: async (value) => value })
      .catch((): KeptAnswer<string> => ({ problem: "unavailable" }));
    const stored =
      "value" in opened
        ? await sealed.keep(opened.value, this.labelOf(host, record)).catch(() => undefined)
        : undefined;
    if (!stored) {
      // i18n-exempt: a line of the health log, never shown to a person
      const why = "value" in opened ? "no sealing key here" : keptReason(opened.problem);
      // i18n-exempt: a line of the health log, never shown to a person
      this.reach.write(`${isoOf(this.reach.now())} ${host} sign-in not sealed: ${why}`);
      return;
    }
    const now = this.reach.usable(host);
    if (!now || !sameLasting(now, record)) return;
    // The seal is written while the file still names the entry, so a start here after a cut
    // before the forget takes the seal back under the same reference, not a second entry.
    const both: ForgeSignInRecord = { ...now, ...stored };
    this.reach.options.store.write(host, both);
    const held = this.heldFor(host, record);
    if (held) this.held.set(host, { ...held, from: keptKey(both) });
    const forgotten = await home.forget(kept).catch(() => false);
    // One Secrets cannot forget now goes with the record; the home forgets it at its next start here.
    if (!forgotten) this.writeForgetting([...this.reach.options.store.forgetting(), kept]);
    const { secret: _left, ...next } = both;
    this.reach.options.store.write(host, next);
    // i18n-exempt: a line of the health log, never shown to a person
    this.reach.write(
      `${isoOf(this.reach.now())} ${host} sign-in sealed for this computer's work${forgotten ? "" : "; its Secrets entry could not be forgotten"}`,
    );
  }

  /**
   * Renew a short-lived sign-in with its refresh token, one renewal at a
   * time per host: a refresh token works once, so two racing would spend it
   * twice and the second would read as a refusal.
   */
  renew(host: string, record: ForgeSignInRecord, inMove = false): Promise<Renewal> {
    const running = this.renewing.get(host);
    if (running) return running;
    // A renewal answered after a move rewrote the file would read as
    // superseded and drop the host's new refresh token, so one asked during a
    // move waits for it. A move that rewrote the file renewed a renewing
    // sign-in itself; one that left the file as it was (nothing to move, or
    // Secrets or the seal refused) leaves the renewal to be run here.
    const moving = inMove ? undefined : this.moving.get(host);
    if (moving)
      return moving.then(() => {
        const now = this.reach.usable(host);
        return now && sameLasting(now, record)
          ? this.renew(host, now)
          : ({ outcome: "superseded" } as const);
      });
    const renewal = this.runRenewal(host, record).finally(() => this.renewing.delete(host));
    this.renewing.set(host, renewal);
    return renewal;
  }

  private async runRenewal(host: string, record: ForgeSignInRecord): Promise<Renewal> {
    // A new, unfinished registration may be cached for Retry; it never renews the saved sign-in.
    const provider =
      record.applicationId && record.kind
        ? this.reach.serverFor(record.kind)?.signIn(hostOfSignInKey(host), record.applicationId)
        : this.reach.provider(host);
    const kept = keptOf(record);
    const renewWith = provider?.renew;
    if (!renewWith || !renews(record)) {
      return { outcome: "unavailable", reason: "nothing renews this sign-in" };
    }
    const asked = (refresh: string) =>
      renewWith(refresh).catch(
        (caught): ForgeRenewal => ({ outcome: "unavailable", reason: messageOf(caught) }),
      );
    let answer: ForgeRenewal;
    if (kept) {
      const used = await this.spendKept(host, record, kept, "renew", asked);
      answer =
        "value" in used ? used.value : { outcome: "unavailable", reason: keptReason(used.problem) };
      // Each attempt is a Secrets use in Use history: an outage waits for the tick, not each request.
      if (answer.outcome === "unavailable") this.renewPaused.add(keptKey(record));
      if (!("value" in used)) return answer;
    } else answer = await asked(record.refreshToken as string);
    // Signed out, or signed in afresh, while the host answered: the file is
    // no longer this sign-in's, and nothing here may overwrite it.
    const now = this.reach.usable(host);
    if (!now || !sameLasting(now, record)) return { outcome: "superseded" };
    const at = this.reach.now();
    if (answer.outcome === "renewed") {
      const lifetime = lifetimeOf(answer, at);
      const scopes = answer.scopes.length > 0 ? answer.scopes : now.scopes;
      if (kept) await this.keepRenewed(host, now, kept, answer, scopes, lifetime);
      else {
        const { refreshToken: _spent, expiresAt: _ended, refreshExpiresAt: _lapsed, ...rest } = now;
        this.reach.options.store.write(host, { ...rest, token: answer.token, scopes, ...lifetime });
      }
      this.reach.write(
        `${isoOf(at)} ${host} sign-in renewed${lifetime.expiresAt ? `, short-lived until ${isoOf(lifetime.expiresAt)}` : ""}`,
      );
      this.reach.options.onRenewed?.(host);
      return { outcome: "renewed" };
    }
    if (answer.outcome === "refused") {
      // A refused refresh token never works again: keep the sign-in, drop it.
      if (kept) await this.keepRefused(host, now, kept);
      else {
        const { refreshToken: _refused, refreshExpiresAt: _lapsed, ...rest } = now;
        this.reach.options.store.write(host, rest);
      }
    }
    this.reach.write(`${isoOf(at)} ${host} sign-in renewal ${answer.outcome} (${answer.reason})`);
    return answer;
  }

  /**
   * A kept sign-in's renewal: the new lasting value replaces the old one in
   * its custody (in place, under the same Secrets reference), the new token
   * stays in memory, and the file keeps only when each ends. A custody that
   * cannot take it now leaves the values in the file, as on a computer
   * with none, and the next move takes them again.
   */
  private async keepRenewed(
    host: string,
    record: ForgeSignInRecord,
    kept: KeptSignIn,
    answer: ForgeIssued,
    scopes: string[],
    lifetime: Pick<ForgeSignInRecord, "refreshToken" | "expiresAt" | "refreshExpiresAt">,
  ): Promise<void> {
    const {
      refreshToken: _spent,
      expiresAt: _ended,
      refreshExpiresAt: _lapsed,
      sealed: _old,
      renews: _was,
      ...rest
    } = record;
    const values = this.values;
    const stored = values
      ? await values.keep(
          answer.refreshToken ?? answer.token,
          this.labelOf(host, record),
          intoOf(record, kept),
        )
      : undefined;
    const now = this.reach.usable(host);
    if (!now || !sameLasting(now, record)) {
      // Signed out while it was kept: the entry a sign-out forgot must not come back.
      if (stored) this.forgetValue(stored);
      return;
    }
    if (!stored) {
      this.reach.options.store.write(host, { ...rest, token: answer.token, scopes, ...lifetime });
      return;
    }
    const { refreshToken: _new, ...times } = lifetime;
    const next: ForgeSignInRecord = {
      ...rest,
      ...stored,
      token: "",
      scopes,
      ...times,
      ...(answer.refreshToken ? { renews: true as const } : {}),
    };
    this.reach.options.store.write(host, next);
    this.held.set(host, {
      from: keptKey(next),
      token: answer.token,
      ...(times.expiresAt !== undefined ? { expiresAt: times.expiresAt } : {}),
    });
  }

  /**
   * A kept refresh token the host refused: the token in memory, when one
   * is, becomes the lasting value, as a file keeps its token once its
   * refresh token is dropped; without one the sign-in reads as a token the
   * host refuses, so it asks to be made again.
   */
  private async keepRefused(
    host: string,
    record: ForgeSignInRecord,
    kept: KeptSignIn,
  ): Promise<void> {
    const { renews: _refused, refreshExpiresAt: _lapsed, ...rest } = record;
    const held = this.heldFor(host, record);
    const stored =
      held && this.values
        ? await this.values.keep(held.token, this.labelOf(host, record), intoOf(record, kept))
        : undefined;
    const now = this.reach.usable(host);
    if (!now || !sameLasting(now, record)) return;
    const next: ForgeSignInRecord = stored ? { ...rest, ...stored } : rest;
    this.reach.options.store.write(host, next);
    if (held && stored) this.held.set(host, { from: keptKey(next), token: held.token });
  }

  /** One use of a kept value; an answer that it can never open here is remembered for health. */
  private async spendKept<T>(
    host: string,
    record: ForgeSignInRecord,
    kept: KeptSignIn,
    use: "read" | "renew",
    work: (value: string) => Promise<T>,
  ): Promise<KeptAnswer<T>> {
    if (!this.values) return { problem: "unavailable" };
    const answer = await this.values
      .use({ host, name: this.reach.provider(host)?.name ?? host, kept, use, work })
      .catch((): KeptAnswer<T> => ({ problem: "unavailable" }));
    if ("problem" in answer && answer.problem === "absent") this.unopenable.add(keptKey(record));
    return answer;
  }

  /**
   * The token a request sends: the file's, or a kept sign-in's from memory,
   * read once from its custody where nothing renews it. A kept sign-in that
   * renews gets its token only from a renewal.
   */
  async accessOf(host: string, record: ForgeSignInRecord): Promise<KeptAnswer<string>> {
    const kept = keptOf(record);
    if (!kept) return { value: record.token };
    const held = this.heldFor(host, record);
    if (held) return { value: held.token };
    if (this.unopenable.has(keptKey(record))) return { problem: "absent" };
    if (record.renews) return { problem: "unavailable" };
    const running = this.reading.get(host);
    if (running) return running;
    const read = this.spendKept(host, record, kept, "read", async (value) => value)
      .then((answer) => {
        const now = this.reach.usable(host);
        if ("value" in answer && now && keptKey(now) === keptKey(record))
          this.held.set(host, { from: keptKey(record), token: answer.value });
        return answer;
      })
      .finally(() => this.reading.delete(host));
    this.reading.set(host, read);
    return read;
  }

  /** The token a request would send now, without asking any custody. */
  tokenNow(host: string, record: ForgeSignInRecord): string | undefined {
    return keptOf(record) ? this.heldFor(host, record)?.token : record.token;
  }

  keepsInSecrets(): boolean {
    return this.values?.kind === "secret";
  }

  /** Forgets what was read of a sign-in's kept value, whose entry holds a new one now. */
  async reread(host: string): Promise<void> {
    const forget = () => {
      const record = this.reach.usable(host);
      if (record) this.unopenable.delete(keptKey(record));
      this.held.delete(host);
    };
    forget();
    // A read already running may hand back the earlier value.
    const running = this.reading.get(host);
    if (!running) return;
    await running.catch(() => undefined);
    forget();
  }

  private heldFor(host: string, record: ForgeSignInRecord): Held | undefined {
    const held = this.held.get(host);
    return held && held.from === keptKey(record) ? held : undefined;
  }

  /**
   * A new sign-in, kept where this computer keeps them: its token never
   * reaches the file when the custody takes it. One the custody cannot take
   * now is written whole, as before, and moves on the next tick. The
   * sign-in it replaces has its kept value forgotten. `copy` names the
   * Secrets entry that already holds the value, as a given key's does.
   */
  async keepNew(host: string, record: ForgeSignInRecord, copy?: string): Promise<void> {
    const before = this.reach.usable(host);
    const id = randomUUID();
    const values = this.values;
    const stored = copy
      ? { secret: copy }
      : values
        ? await values
            .keep(record.refreshToken ?? record.token, this.labelOf(host, record), undefined)
            .catch(() => undefined)
        : undefined;
    if (!stored) {
      this.held.delete(host);
      this.reach.options.store.replace(host, record);
      this.forgetKept(before);
      return;
    }
    const { token, refreshToken, ...rest } = record;
    const next: ForgeSignInRecord = {
      ...rest,
      id,
      token: "",
      ...stored,
      ...(refreshToken ? { renews: true as const } : {}),
    };
    this.reach.options.store.replace(host, next);
    this.forgetKept(before);
    const saved = this.reach.usable(host) ?? next;
    this.held.set(host, {
      from: keptKey(saved),
      token,
      ...(refreshToken && record.expiresAt !== undefined ? { expiresAt: record.expiresAt } : {}),
    });
  }

  /** Forgets a replaced or signed-out sign-in's kept value, unless a sign-in on file still names it. */
  forgetKept(record: ForgeSignInRecord | undefined): void {
    if (record?.secret) this.forgetValue({ secret: record.secret });
  }

  /**
   * Forgets a kept Secrets entry no file names, now or, where Secrets cannot
   * answer, on a later move; a seal goes with its file.
   */
  private forgetValue(kept: KeptSignIn): void {
    if (!("secret" in kept)) return;
    const named = this.reach
      .signedInHosts()
      .some((host) => this.reach.usable(host)?.secret === kept.secret);
    if (named) return;
    const values = this.values;
    const forgotten = values ? values.forget(kept).catch(() => false) : Promise.resolve(false);
    void forgotten.then((gone) => {
      if (gone) return;
      const left = this.reach.options.store.forgetting();
      if (!left.some((entry) => "secret" in entry && entry.secret === kept.secret))
        this.writeForgetting([...left, kept]);
    });
  }

  /**
   * Forgets each entry a sign-out left, unless a sign-in on file names it
   * again. One pass at a time: two would each write back what they read.
   */
  private forgetLeft(): Promise<void> {
    if (this.forgettingLeft) return this.forgettingLeft;
    const pass = this.runForgetLeft().finally(() => {
      this.forgettingLeft = undefined;
    });
    this.forgettingLeft = pass;
    return pass;
  }

  private async runForgetLeft(): Promise<void> {
    const left = this.reach.options.store.forgetting();
    if (left.length === 0 || !this.values) return;
    const named = new Set(
      this.reach
        .signedInHosts()
        .map((host) => this.reach.usable(host)?.secret)
        .filter((ref): ref is string => ref !== undefined),
    );
    const still: KeptSignIn[] = [];
    for (const entry of left) {
      if ("secret" in entry && named.has(entry.secret)) continue;
      if (!(await this.values.forget(entry).catch(() => false))) still.push(entry);
    }
    // Only what this pass read is settled: a forget refused meanwhile is added again.
    const read = new Set(left.map(keptName));
    const added = this.reach.options.store
      .forgetting()
      .filter((entry) => !read.has(keptName(entry)));
    this.writeForgetting([...still, ...added]);
  }

  private writeForgetting(entries: KeptSignIn[]): void {
    try {
      this.reach.options.store.setForgetting(entries);
    } catch (caught) {
      // i18n-exempt: a line for the console log, never shown to a person
      this.reach.log(`could not note an entry to forget: ${messageOf(caught)}`);
    }
  }

  /**
   * One host's move into this computer's custody: from its file, or, at a
   * home, from a seal the computer's work half made before a first mate
   * arrived here. A Secrets entry's reference is written to the file first,
   * then the value is kept under it, then the token fields leave the file,
   * so an interrupted move repeats onto the same entry. A sign-in that
   * renews renews once right after, so the values that sat in the file
   * stop working.
   */
  private moveHost(host: string): Promise<void> {
    const running = this.moving.get(host);
    if (running) return running;
    const move = this.runMove(host)
      .catch((caught) =>
        this.reach.log(`could not move the sign-in for ${host}: ${messageOf(caught)}`),
      )
      .finally(() => {
        if (this.moving.get(host) === move) this.moving.delete(host);
      });
    this.moving.set(host, move);
    return move;
  }

  private async runMove(host: string): Promise<void> {
    // A renewal already running finishes on the file it read before the move reads it.
    await this.renewing.get(host);
    const values = this.values;
    let record = this.reach.usable(host);
    if (!values || !record || record.way === "cli") return;
    const fromSeal = values.kind === "secret" && keptOf(record) !== undefined && !!record.sealed;
    if (keptOf(record) && !fromSeal) return;
    const label = this.labelOf(host, record);
    let lasting: string;
    let renewing: boolean;
    if (fromSeal) {
      const opened = await this.spendKept(
        host,
        record,
        { sealed: record.sealed as string },
        "read",
        async (value) => value,
      );
      if (!("value" in opened)) return;
      lasting = opened.value;
      renewing = record.renews === true;
    } else {
      renewing = record.refreshToken !== undefined;
      lasting = record.refreshToken ?? record.token;
    }
    const id = record.id ?? randomUUID();
    let into: KeptSignIn | undefined = record.secret ? { secret: record.secret } : undefined;
    if (!into && values.reserve) {
      into = await values.reserve(label);
      if (!into) return;
      const now = this.reach.usable(host);
      if (!now || !sameLasting(now, record)) return;
      record = { ...now, id, ...into };
      this.reach.options.store.write(host, record);
    }
    const stored = await values.keep(lasting, label, into).catch(() => undefined);
    if (!stored) return;
    const now = this.reach.usable(host);
    if (!now || !sameLasting(now, record)) return;
    const { token, refreshToken: _refresh, sealed: _seal, renews: _renews, ...rest } = now;
    const next: ForgeSignInRecord = {
      ...rest,
      id,
      token: "",
      ...stored,
      ...(renewing ? { renews: true as const } : {}),
    };
    this.reach.options.store.write(host, next);
    this.reach.write(`${isoOf(this.reach.now())} ${host} sign-in moved out of its file`);
    if (!renewing) {
      if (token) this.held.set(host, { from: keptKey(next), token });
      return;
    }
    await this.renew(host, next, true);
  }

  /** The Secrets entry's name: the host's and the account's, kept with the entry. */
  labelOf(host: string, record: Pick<ForgeSignInRecord, "login">): string {
    return m.integrationsForgeSignInKeyLabel({
      name: this.reach.provider(host)?.name ?? host,
      account: record.login ?? host,
    });
  }

  /** Whether a sign-in that renews needs its renewal now: its token ends soon, or none is in memory. */
  expiring(host: string, record: ForgeSignInRecord): boolean {
    if (!renews(record)) return false;
    if (keptOf(record)) {
      if (this.unopenable.has(keptKey(record)) || this.renewPaused.has(keptKey(record)))
        return false;
      const held = this.heldFor(host, record);
      if (!held) return true;
      return held.expiresAt !== undefined && this.reach.now() >= held.expiresAt - RENEW_LEAD_MS;
    }
    return record.expiresAt !== undefined && this.reach.now() >= record.expiresAt - RENEW_LEAD_MS;
  }
}
