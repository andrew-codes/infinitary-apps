import { randomUUID } from "node:crypto";
import { open, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { secretHistorySchema } from "@shared/secrets";
import { secretUseFailureSchema } from "@shared/secretUseFailure";
import { z } from "zod";
import type { RuleEffect } from "./authority";
import { canonical, type RootKeys, syncDirectory, writePrivateFile } from "./custody";
import {
  amongKept,
  COUNTING,
  type CountedEntry,
  type Counting,
  countable,
  countedEntries,
  countedHistory,
} from "./historyCounts";
import type { EndedUseReceipt, UseFailure, UseReceipt, UseState } from "./requests";

/** How a use was approved: fresh authentication here, a signed decision elsewhere, or a saved rule. */
/** `sign-in`: the app spent its own sign-in, made in the app, which is the consent. */
export type ApprovalMethod = "local" | "remote" | "rule" | "short-read" | "sign-in";

/** States a use can end in without launching, and the two a launch can end in. */
export type EndState = Exclude<UseState, "waiting" | "executing" | "completed">;

/**
 * Metadata only (docs/secrets.md, "History"): never a value, an environment
 * or a full request body. `program` is the bound executable's path and
 * `reason` the requester's own explanation, shown as theirs.
 */
export type JournalEntry =
  | {
      kind: "requested";
      request: string;
      intent: string;
      inputDigest: string;
      digest: string;
      secrets: string[];
      program: string;
      reason: string;
      rule: RuleEffect;
      /**
       * The person gave its keys with the program, which is the consent, so no
       * approval line follows (docs/secrets.md, "Programs that keep running").
       * It rides the request rather than a new approval method, so a build that
       * predates it reads the use as one with no approval.
       */
      given?: true;
      /**
       * The computer that runs work the program ran on, by the name the person
       * knows it by (docs/secrets.md, "On a computer that runs work").
       */
      computer?: string;
      /**
       * A bring, by the asker's word for the other tool (docs/secrets.md,
       * "Bringing secrets from another tool") or the website the host read
       * the key off ("Bringing a key a website shows"): the source ran or was
       * read, and `secrets` names what it would keep. It rides the request, so
       * a build that predates it reads the bring as a use with no approval.
       */
      brought?: string;
      /**
       * The captain copied the value in Settings (docs/secrets.md, "Copying a
       * value"): no program ran, and `program` is empty. It rides the request,
       * as `brought` does, so a build that predates it reads a use.
       */
      copied?: true;
      /**
       * The asking task's allowance covered it, which the person confirmed
       * earlier (docs/secrets.md, "Allow for this task"), so no approval line
       * follows. It rides the request, as `given` does, so a build that
       * predates it reads a use with no approval.
       */
      forTask?: true;
      /**
       * Every secret it names is set to Always allowed (docs/secrets.md,
       * "Always allowed"), so the setting allowed it: Use history says so
       * beside its approval. It rides the request, as `forTask` does, so a
       * build that predates it reads a saved decision.
       */
      bySetting?: true;
    }
  | { kind: "approved"; request: string; method: ApprovalMethod; device?: string }
  /** Written and synced before the recipient starts; the effect may follow. */
  | { kind: "consumed"; request: string }
  /**
   * `filesRemoved`: how many files the run left in its private folder (docs/secrets.md,
   * "Files a run saves"); `failure`: why it failed, from the closed list ("Why a run failed").
   */
  | {
      kind: "completed";
      request: string;
      exitCode?: number;
      filesRemoved?: number;
      failure?: UseFailure;
    }
  /** `reconciled` marks a state the owner settled at its next open, not one it watched happen. */
  | {
      kind: "ended";
      request: string;
      state: EndState;
      reconciled?: true;
      filesRemoved?: number;
      failure?: UseFailure;
    }
  /** An app sign-in's uses on one day, counted on one line by a fold (docs/secrets.md, "History"). */
  | CountedEntry;

type Line = { seq: number; at: number; entry: JournalEntry; mac: string };

export type HistoryItem = {
  request: string;
  intent: string;
  program: string;
  secrets: string[];
  reason: string;
  requestedAt: number;
  state: UseState;
  exitCode?: number;
  /** Why the run failed, from the closed list (docs/secrets.md, "Why a run failed"). */
  failure?: UseFailure;
  approval?: Exclude<ApprovalMethod, "sign-in">;
  /** An app sign-in covered it (docs/secrets.md, "App sign-ins"); no one approved it. */
  signIn?: true;
  /** The person gave its keys with the program (docs/secrets.md, "Programs that keep running"); no one approved it. */
  given?: true;
  /** The computer that runs work the program ran on, when it was not this one. */
  computer?: string;
  /** A bring, by the tool it brought secrets from (docs/secrets.md, "Bringing secrets from another tool"). */
  brought?: string;
  /** The captain copied the value in Settings (docs/secrets.md, "Copying a value"). */
  copied?: true;
  /** Every secret it named is set to Always allowed, which allowed it (docs/secrets.md, "Always allowed"). */
  bySetting?: true;
  device?: string;
  reconciled?: true;
  recoveredFrom?: string;
  recoveredAt?: number;
  /**
   * A line counting an app sign-in's uses on one day (docs/secrets.md,
   * "History"): how many, when the first was asked, and how many ended each
   * way. `requestedAt` and `state` are the newest one's.
   */
  counted?: { uses: number; first: number; states: Partial<Record<UseState, number>> };
};

/**
 * The ends of a use whose secrets left for its program: running, finished, or
 * cut off once started, which may have run. `invalidated` and `unavailable`
 * can follow `consumed` too, but only where no value was handed over: the
 * secret changed before its program started, or the clipboard or a computer
 * that runs work never took it.
 */
const GAVE_OUT = new Set<UseState>(["executing", "completed", "unknown"]);

/** A counted line gave its secrets out when any use it counts did. */
function gaveOut(item: HistoryItem): boolean {
  if (!item.counted) return GAVE_OUT.has(item.state);
  return Object.entries(item.counted.states).some(
    ([state, uses]) => uses && GAVE_OUT.has(state as UseState),
  );
}

/**
 * The newest use by date in `history` that gave `ref` out, which a secret's
 * row on the Secrets page names (docs/secrets.md, "Trusted controller"): a
 * request refused, cancelled, left to expire or stopped before its program
 * started is passed over, though Use history keeps it. It goes by
 * `requestedAt`, never by place, so a list in any order names the same use.
 * On the same date a live use wins over a recovered one, since only the live
 * copy keeps the request its asking task is known by; among live uses, or
 * among recovered ones, the later listed wins.
 */
export function lastUseOf(history: readonly HistoryItem[], ref: string): HistoryItem | undefined {
  let last: HistoryItem | undefined;
  for (const item of history) {
    if (!item.secrets.includes(ref) || !gaveOut(item)) continue;
    if (
      !last ||
      item.requestedAt > last.requestedAt ||
      (item.requestedAt === last.requestedAt && (!item.recoveredFrom || !!last.recoveredFrom))
    )
      last = item;
  }
  return last;
}

const recoveredSchema = z.array(
  z.strictObject({
    id: z.uuid(),
    home: z.string(),
    at: z.number(),
    uses: z.array(secretHistorySchema),
  }),
);
export type RecoveredHistory = z.infer<typeof recoveredSchema>[number];
export type JournalSnapshot = {
  entries: Pick<Line, "at" | "entry">[];
  recovered: RecoveredHistory[];
};

/**
 * `history()` names a recovered use `recovered:<collection>:<request>`, and a
 * backup made after a restore carries that name, so a use each restore
 * carried on holds one such prefix per restore.
 */
const RECOVERED_NAMES = /^(?:recovered:[0-9a-f-]{36}:)+/i;

/**
 * The uses among `uses` that no use in `held` already is, by the request each
 * was asked under, whichever restores carried it (docs/secrets.md, "Recovery
 * boundary"); each one kept joins `held`. A backup restored on the computer
 * that made it carries the uses its journal still holds, and the same backup
 * restored twice carries its uses twice.
 */
function unheld(
  uses: readonly RecoveredHistory["uses"][number][],
  held: Set<string>,
): RecoveredHistory["uses"] {
  return uses.filter((use) => {
    const asked = use.request.replace(RECOVERED_NAMES, "");
    if (held.has(asked)) return false;
    held.add(asked);
    return true;
  });
}

/**
 * The durable use journal (docs/secrets.md, "Journal and reconciliation").
 * Each line is synced before the call returns, and each carries a check
 * chained to the line before it, so a forged or edited line ends what is read.
 * `consumed` is written before any launch; a journal that cannot be written
 * refuses the launch. At open, a use consumed with no recorded end becomes
 * `unknown` - its effect may have happened - and a use still waiting becomes
 * `invalidated`. Nothing is ever replayed. It keeps history until the captain
 * deletes it; it is local evidence, not an immutable audit log, and truncating
 * its last lines is not detected. An app sign-in's uses past the newest of
 * each service are counted by day, and a fold rewrites them as counted lines
 * once enough wait (`foldIfDue`).
 */
export class UseJournal {
  private lines: Line[] = [];
  private lastMac = "";
  private recovered: RecoveredHistory[] = [];
  private writing: Promise<unknown> = Promise.resolve();
  /** A partial deletion may have removed the chain on disk; never append to that uncertain state. */
  private writable = true;
  /** A fold that could not be written is not tried again until the journal next opens. */
  private foldRefused = false;
  /** True when a line failed its check: the lines after it were not read. */
  broken = false;
  /** The uses this opening ended because the process before it stopped while they waited or ran. */
  private readonly cut: { intent: string; receipt: EndedUseReceipt }[] = [];

  private constructor(
    private readonly path: string,
    private readonly keys: RootKeys,
    private readonly now: () => number,
    private readonly counting: Counting,
  ) {}

  static async open(
    dir: string,
    keys: RootKeys,
    now: () => number = Date.now,
    counting: Counting = COUNTING,
  ): Promise<UseJournal> {
    const journal = new UseJournal(join(dir, "history.jsonl"), keys, now, counting);
    // A fold stopped before its rename leaves only this; the journal itself is
    // whole. One that will not go makes the next fold refuse, as a full disk does.
    await rm(journal.folding, { force: true }).catch(() => {});
    await journal.load();
    await journal.loadRecovered();
    await journal.reconcile();
    await journal.fold();
    return journal;
  }

  private get folding(): string {
    return `${this.path}.folding`;
  }

  /** A verified snapshot taken after the coordinator has paused and drained its uses. */
  async snapshot(): Promise<JournalSnapshot> {
    await this.writing;
    return structuredClone({
      entries: this.lines.map(({ at, entry }) => ({ at, entry })),
      recovered: this.recovered,
    });
  }

  /**
   * Re-key local history without replaying it; archive history remains a
   * separate read-only collection. Starting over imports no archive, so it
   * adds no collection and keeps only the ones already recovered.
   */
  static async restore(
    dir: string,
    keys: RootKeys,
    snapshot: JournalSnapshot,
    recovered?: RecoveredHistory,
  ): Promise<void> {
    // The restored journal folds when it next opens, never while it is being staged.
    const journal = new UseJournal(join(dir, "history.jsonl"), keys, Date.now, {
      ...COUNTING,
      at: Number.POSITIVE_INFINITY,
    });
    for (const { at, entry } of snapshot.entries) await journal.appendAt(entry, at);
    // A use this home already holds, whole or counted, is left out of the
    // file as well as when read, since a build that predates that reading
    // lists every recovered use the file holds.
    const held = new Set(
      snapshot.entries.flatMap(({ entry }) =>
        entry.kind === "requested"
          ? [entry.request]
          : entry.kind === "counted"
            ? (entry.requests ?? [])
            : [],
      ),
    );
    for (const collection of snapshot.recovered) unheld(collection.uses, held);
    const added = recovered && { ...recovered, uses: unheld(recovered.uses, held) };
    const collections = recoveredSchema.parse(
      added && added.uses.length > 0 ? [...snapshot.recovered, added] : snapshot.recovered,
    );
    if (collections.length === 0) return;
    await writePrivateFile(
      join(dir, "history.recovered.json"),
      JSON.stringify({
        collections,
        mac: keys.mac("journal", `recovered-history:${canonical(collections)}`),
      }),
    );
  }

  /** Append and sync. Rejects when the line could not be made durable. */
  append(entry: JournalEntry): Promise<void> {
    return this.appendAt(entry, this.now());
  }

  private appendAt(entry: JournalEntry, at: number): Promise<void> {
    const work = this.writing.then(async () => {
      if (!this.writable) throw new Error("Secrets history is unavailable.");
      const line = { seq: this.lines.length, at, entry };
      const mac = this.keys.mac("journal", this.lastMac + canonical(line));
      const full: Line = { ...line, mac };
      const handle = await open(this.path, "a", 0o600);
      try {
        await handle.write(`${JSON.stringify(full)}\n`);
        await handle.sync();
      } finally {
        await handle.close();
      }
      this.lines.push(full);
      this.lastMac = mac;
    });
    this.writing = work.catch(() => {});
    if (entry.kind !== "completed" && entry.kind !== "ended") return work;
    // The line that ends a use answers once any fold it made due is on disk.
    const folded = this.fold();
    return work.then(() => folded);
  }

  /** A fold in the writer turn, after every line already asked for; it never rejects. */
  private fold(): Promise<void> {
    const work = this.writing.then(() => this.foldIfDue()).catch(() => {});
    this.writing = work;
    return work;
  }

  /**
   * Once `counting.at` uses wait to be counted, rewrites the journal with them
   * as counted lines (docs/secrets.md, "Journal and reconciliation"): every
   * other line as written, the checks chained again from the first line, and
   * the file renamed into place whole, so a stop leaves the old journal or
   * the new one. Runs only in the writer turn.
   */
  private async foldIfDue(): Promise<void> {
    if (!this.writable || this.foldRefused) return;
    const { whole, counted } = this.read();
    const folded = countable(whole, this.counting.keep);
    if (folded.size < this.counting.at) return;
    const lines = countedEntries(
      counted,
      whole.filter((use) => folded.has(use.request)),
      this.counting.day,
    );
    const kept = this.lines.filter(
      ({ entry }) => entry.kind !== "counted" && !folded.has(entry.request),
    );
    let lastMac = "";
    const rewritten = amongKept<Pick<Line, "at" | "entry">>(
      kept,
      lines.map((entry) => ({ at: entry.last, entry })),
      (line) => line.at,
    ).map(({ at, entry }, seq): Line => {
      const line = { seq, at, entry };
      lastMac = this.keys.mac("journal", lastMac + canonical(line));
      return { ...line, mac: lastMac };
    });
    try {
      const handle = await open(this.folding, "w", 0o600);
      try {
        await handle.write(rewritten.map((line) => `${JSON.stringify(line)}\n`).join(""));
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(this.folding, this.path);
    } catch {
      this.foldRefused = true;
      await rm(this.folding, { force: true }).catch(() => {});
      return;
    }
    this.lines = rewritten;
    this.lastMac = lastMac;
    // The rename already replaced the journal; a directory that will not sync keeps it.
    await syncDirectory(dirname(this.path)).catch(() => {});
  }

  /**
   * Use history oldest first, which the page shows newest first: each use
   * once, this home's own copy, whole or on the counted line that names it,
   * over a recovered one and an earlier restore's over a later one, and the
   * recovered uses among this home's own by when they were asked
   * (docs/secrets.md, "History"). It leaves copies out as it reads, too,
   * since a home an earlier build restored keeps them on disk.
   */
  history(): HistoryItem[] {
    const { whole, counted } = this.read();
    const held = new Set(whole.map((use) => use.request));
    // Read only for a recovered use: a busy service's counted lines name thousands.
    if (this.recovered.length > 0)
      for (const line of counted) for (const request of line.requests ?? []) held.add(request);
    const recovered = this.recovered
      .flatMap((collection) =>
        unheld(collection.uses, held).map((item) => ({
          ...item,
          request: `recovered:${collection.id}:${item.request}`,
          recoveredFrom: item.recoveredFrom ?? collection.home,
          recoveredAt: item.recoveredAt ?? collection.at,
        })),
      )
      .sort((a, b) => a.requestedAt - b.requestedAt);
    return amongKept<HistoryItem>(
      countedHistory(whole, counted, this.counting),
      recovered,
      (use) => use.requestedAt,
    );
  }

  private liveHistory(): HistoryItem[] {
    return this.read().whole;
  }

  /** Every use the journal holds whole, in journal order, and its counted lines. */
  private read(): { whole: HistoryItem[]; counted: CountedEntry[] } {
    const items = new Map<string, HistoryItem>();
    const counted: CountedEntry[] = [];
    for (const { at, entry } of this.lines) {
      if (entry.kind === "counted") {
        counted.push(entry);
        continue;
      }
      if (entry.kind === "requested") {
        items.set(entry.request, {
          request: entry.request,
          intent: entry.intent,
          program: entry.program,
          secrets: entry.secrets,
          reason: entry.reason,
          requestedAt: at,
          state: "waiting",
          ...(entry.given ? { given: true as const } : {}),
          ...(entry.computer ? { computer: entry.computer } : {}),
          ...(entry.brought ? { brought: entry.brought } : {}),
          ...(entry.copied ? { copied: true as const } : {}),
          ...(entry.forTask ? { forTask: true as const } : {}),
          ...(entry.bySetting ? { bySetting: true as const } : {}),
        });
        continue;
      }
      const item = items.get(entry.request);
      if (!item) continue;
      if (entry.kind === "approved") {
        if (entry.method === "sign-in") item.signIn = true;
        else item.approval = entry.method;
        if (entry.device) item.device = entry.device;
      } else if (entry.kind === "consumed") item.state = "executing";
      else if (entry.kind === "completed") {
        item.state = "completed";
        if (entry.exitCode !== undefined) item.exitCode = entry.exitCode;
        failed(item, entry.failure);
      } else {
        item.state = entry.state;
        if (entry.reconciled) item.reconciled = true;
        failed(item, entry.failure);
      }
    }
    return { whole: [...items.values()], counted };
  }

  /** Settled receipts and the intents that named them, so a restart never runs an intent again. */
  restored(): { intent: string; inputDigest: string; receipt: UseReceipt }[] {
    const digests = new Map<string, string>();
    // Read from the lines, not a history item: recovery archives and Settings take an item's closed shape.
    const removed = new Map<string, number>();
    for (const { entry } of this.lines) {
      if (entry.kind === "requested") digests.set(entry.request, entry.inputDigest);
      if ((entry.kind === "completed" || entry.kind === "ended") && entry.filesRemoved)
        removed.set(entry.request, entry.filesRemoved);
    }
    return this.liveHistory().map((item) => ({
      intent: item.intent,
      inputDigest: digests.get(item.request) ?? "",
      receipt: {
        request: item.request,
        state: item.state,
        ...(item.exitCode !== undefined ? { exitCode: item.exitCode } : {}),
        ...(removed.has(item.request) ? { filesRemoved: removed.get(item.request) } : {}),
        ...(item.failure ? { failure: { ...item.failure } } : {}),
      },
    }));
  }

  /** The uses this opening ended (`reconcile`), with the intent that named each. */
  cutOff(): { intent: string; receipt: EndedUseReceipt }[] {
    return this.cut.map(({ intent, receipt }) => ({ intent, receipt: { ...receipt } }));
  }

  /** Bytes this history takes on disk, set-aside unreadable copies included, for the storage-use display. */
  async storageUse(): Promise<number> {
    let bytes = 0;
    for (const path of [
      this.path,
      join(dirname(this.path), "history.recovered.json"),
      ...(await this.setAside()),
    ]) {
      try {
        bytes += (await stat(path)).size;
      } catch {
        // Gone since it was listed.
      }
    }
    return bytes;
  }

  /** The history as the captain exports it: metadata only. */
  export(): string {
    return `${JSON.stringify({ exportedAt: this.now(), uses: this.history() }, null, 2)}\n`;
  }

  /**
   * The captain's deletion shares the append writer. Pending and running uses
   * keep their request metadata, so a later outcome still has its durable identity.
   * The protected owner supplies retained history paths from earlier generations.
   */
  clear(retained: readonly string[] = []): Promise<"cleared" | "busy"> {
    const paths = [...retained];
    const work = this.writing.then(async (): Promise<"cleared" | "busy"> => {
      if (this.liveHistory().some((item) => item.state === "waiting" || item.state === "executing"))
        return "busy";
      try {
        for (const path of new Set([
          this.path,
          this.folding,
          join(dirname(this.path), "history.recovered.json"),
          ...(await this.setAside()),
          ...paths,
        ]))
          await rm(path, { force: true });
        this.recovered = [];
        this.lines = [];
        this.lastMac = "";
        this.broken = false;
        this.writable = true;
        return "cleared";
      } catch (error) {
        this.writable = false;
        throw error;
      }
    });
    this.writing = work.catch(() => {});
    return work;
  }

  private async loadRecovered(): Promise<void> {
    const path = join(dirname(this.path), "history.recovered.json");
    let text: string;
    try {
      text = await readFile(path, "utf8");
    } catch {
      return;
    }
    try {
      const stored = JSON.parse(text);
      const parsed = recoveredSchema.safeParse(stored.collections);
      if (
        parsed.success &&
        this.keys.verify("journal", `recovered-history:${canonical(parsed.data)}`, stored.mac)
      ) {
        this.recovered = parsed.data;
        return;
      }
    } catch {
      /* Keep unreadable history rather than trusting it or deleting it. */
    }
    this.broken = true;
    await rename(path, join(dirname(path), `history.unreadable-recovered-${randomUUID()}.jsonl`));
  }

  private async load(): Promise<void> {
    let text: string;
    try {
      text = await readFile(this.path, "utf8");
    } catch {
      return;
    }
    const rows = text.split("\n").filter((row) => row.length > 0);
    for (const row of rows) {
      let line: Line;
      try {
        line = JSON.parse(row) as Line;
      } catch {
        this.broken = true;
        break;
      }
      const { mac, ...rest } = line;
      if (
        line.seq !== this.lines.length ||
        !this.keys.verify("journal", this.lastMac + canonical(rest), mac)
      ) {
        this.broken = true;
        break;
      }
      this.lines.push(line);
      this.lastMac = mac;
    }
    if (this.broken) {
      // Keep the readable prefix and continue the chain from it. The whole file
      // is set aside unchanged, so what failed its check is still there to read.
      await rename(this.path, join(dirname(this.path), `history.unreadable-${this.now()}.jsonl`));
      const kept = this.lines.map((line) => JSON.stringify(line)).join("\n");
      const handle = await open(this.path, "w", 0o600);
      try {
        await handle.write(kept.length > 0 ? `${kept}\n` : "");
        await handle.sync();
      } finally {
        await handle.close();
      }
    }
  }

  private async setAside(): Promise<string[]> {
    const dir = dirname(this.path);
    try {
      return (await readdir(dir))
        .filter((name) => name.startsWith("history.unreadable-") && name.endsWith(".jsonl"))
        .map((name) => join(dir, basename(name)));
    } catch {
      return [];
    }
  }

  private async reconcile(): Promise<void> {
    for (const item of this.liveHistory()) {
      const state =
        item.state === "executing" ? "unknown" : item.state === "waiting" ? "invalidated" : null;
      if (!state) continue;
      await this.append({ kind: "ended", request: item.request, state, reconciled: true });
      this.cut.push({ intent: item.intent, receipt: { request: item.request, state } });
    }
  }
}

/**
 * Sets an item's reason from an end line. A line a later build wrote may hold
 * a reason this build does not know; the item then has none, so the history
 * view's closed shape still holds.
 */
function failed(item: HistoryItem, failure: unknown): void {
  const known = secretUseFailureSchema.safeParse(failure);
  if (known.success) item.failure = known.data;
}
