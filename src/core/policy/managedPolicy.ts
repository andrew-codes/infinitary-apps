import {
  type ManagedPolicy,
  POLICY_KEY_RULES,
  type PolicySource,
  policyOf,
  remoteRefusal,
} from "@shared/managedPolicy";
import { ReadDrain } from "@shared/readOrder";
import { REMOTE_KINDS, type RemoteKind, someRemoteAllowed } from "@shared/remoteAccess";
import { type FolderWatcher, watchFolder } from "../folderWatch";
import { hostPlatform } from "../platform";
import type { StandIns } from "../standIns";
import {
  type AddressFetch,
  POLICY_ADDRESS_TIMEOUT_MS,
  PolicyAddressReader,
  sameConfig,
} from "./policyAddress";
import {
  type PolicyChangeLine,
  PolicyChangeRecord,
  type PolicyChangeState,
  type PolicyProgramRun,
} from "./policyChangeRecord";
import {
  addressesOf,
  isFolder,
  type PolicyIo,
  type PolicyPlaces,
  policyPlacesFor,
  readPolicySources,
  systemPolicyIo,
  watchedFolders,
} from "./readPolicy";

/**
 * How often the places are read again whatever a watch said: the registry
 * has no watch Node can set, and a folder made after the start is only
 * watched once a read finds it.
 */
export const POLICY_POLL_MS = 30_000;
/** A burst of file events, such as a profile's install, is read once. */
const SETTLE_MS = 200;
/**
 * How long a source whose reads get no answer keeps its last answered
 * reading, from the end of the first read that got none (docs/managed-policy.md,
 * "When a read gets no answer").
 */
export const POLICY_HOLD_MS = 60_000;

type Listener = (policy: ManagedPolicy) => void;

/** A reader's programs as they ran, gathered until the owner takes the read that started them. */
type WatchedIo = { io: PolicyIo; runs: PolicyProgramRun[] };

/**
 * One watch per reader, so the first read before the owner exists and every
 * later read go through the same `PolicyIo`, which `readRegistryKey`
 * remembers a refusing `reg` by.
 */
const watchedIos = new WeakMap<PolicyIo, WatchedIo>();

function watchedIo(io: PolicyIo, now: () => number): WatchedIo {
  const held = watchedIos.get(io);
  if (held) return held;
  const runs: PolicyProgramRun[] = [];
  const program = (file: string): PolicyProgramRun["program"] =>
    file === io.reg
      ? "reg"
      : file === io.powershell
        ? "powershell"
        : file === io.plutil
          ? "plutil"
          : "other";
  const watched: WatchedIo = {
    runs,
    io: {
      ...io,
      run: async (file, args) => {
        const started = now();
        const answer = await io.run(file, args);
        const ms = Math.max(0, Math.round(now() - started));
        // runProgram answers -1 for a program that never ran or was stopped.
        if (answer.timedOut) runs.push({ program: program(file), outcome: "no-answer", ms });
        else if (answer.code === 0) runs.push({ program: program(file), outcome: "answered", ms });
        else if (answer.code < 0) runs.push({ program: program(file), outcome: "not-started", ms });
        else runs.push({ program: program(file), outcome: "exited", code: answer.code, ms });
        return answer;
      },
    },
  };
  watchedIos.set(io, watched);
  watchedIos.set(watched.io, watched);
  return watched;
}

/** A source's place, the same across reads. */
const placeOf = (source: Pick<PolicySource, "kind" | "location">) =>
  `${source.kind} ${source.location}`;

/**
 * A place whose reads get no answer, keeping what its last answered read
 * gave until `until`. Held in memory only, so nothing from before a start
 * is ever held.
 */
type Hold = {
  /** The last answered reading; null where that read found no source there. */
  reading: PolicySource | null;
  since: number;
  until: number;
  timer: NodeJS.Timeout;
};

/** What one place came to at the last read, as the change record names it. */
type Seen = Pick<PolicySource, "kind" | "location" | "problem" | "problemKey"> & {
  state: Exclude<PolicyChangeState, "start" | "absent">;
};

/** How a policy address is read: where its copy is kept, as whom, and through what. */
export type PolicyAddressOptions = {
  /** The app data folder where each address's last good copy is kept; none keeps nothing. */
  folder?: string;
  /** Starts without keeping copies; a work run can enable writes via `startKeepingAddressCopies`. */
  loadOnly?: boolean;
  /** The User-Agent each read sends: the app and its version. */
  userAgent: string;
  fetch?: AddressFetch;
  now?: () => number;
};

/**
 * This computer's administrator policy (docs/managed-policy.md): read once
 * before anything starts, then kept current - each change applied at once,
 * whichever way it goes. The one owner every computer builds
 * (`createManagedPolicy`), from the home's `createServices` and a computer
 * that runs work's `startHelper` alike (docs/helper.md, "A new feature").
 */
export class ManagedPolicyOwner {
  private policy: ManagedPolicy;
  private local: PolicySource[] = [];
  private readers: PolicyAddressReader[] = [];
  /** One per set of kinds asked for, aborted while the policy leaves none of them open. */
  private readonly remote = new Map<string, { kinds: readonly RemoteKind[]; c: AbortController }>();
  private readonly listeners = new Set<Listener>();
  private readonly watchers = new Map<string, FolderWatcher>();
  private poll: NodeJS.Timeout | undefined;
  private settle: NodeJS.Timeout | undefined;
  private readonly reads = new ReadDrain();
  private stopped = false;
  private keeping: boolean;
  private readonly pendingCopies = new Set<Promise<void>>();
  private readonly watched: WatchedIo;
  /** Whether a read has been taken yet in this run, so the first one's lines say `start`. */
  private taken = false;
  private readonly changes: PolicyChangeRecord | undefined;
  /** The last read's sources as the reader gave them, before any hold. */
  private raw: PolicySource[] = [];
  private readonly holds = new Map<string, Hold>();
  private seen = new Map<string, Seen>();

  constructor(
    private readonly places: PolicyPlaces,
    io: PolicyIo,
    first: ManagedPolicy,
    private readonly addressOptions: PolicyAddressOptions = { userAgent: "Infinitary" },
    /** Where each change of a source is kept (`policyChangeRecordPath`); none keeps nothing. */
    changesPath?: string,
  ) {
    this.policy = first;
    this.keeping = !addressOptions.loadOnly;
    this.watched = watchedIo(io, addressOptions.now ?? Date.now);
    this.changes = changesPath ? new PolicyChangeRecord(changesPath) : undefined;
  }

  private get io(): PolicyIo {
    return this.watched.io;
  }

  private now(): number {
    return (this.addressOptions.now ?? Date.now)();
  }

  /**
   * Takes the sources a read found. A registry key or profile whose read
   * got no answer keeps the reading its last answered read gave, no source
   * included, for `POLICY_HOLD_MS` from this read's end, unless this is the
   * run's first read or the place was already unreadable; any answer ends
   * the hold, so a refusal or a value that is not policy is unreadable at
   * once. Policy files never go unanswered, since they are read with no
   * time limit. Then the addresses the sources name: an address named as
   * before keeps its reader, and a new one is read before it counts, up to
   * ten seconds - at once from its kept copy where that copy still holds -
   * and unreadable after that until its answer comes.
   */
  async take(sources: PolicySource[]): Promise<void> {
    const at = this.now();
    const first = !this.taken;
    this.taken = true;
    const prior = new Map(this.local.map((source) => [placeOf(source), source]));
    const silent = new Set<string>();
    for (const source of sources) {
      if (source.state !== "unreadable" || source.problem !== "no-answer") continue;
      const place = placeOf(source);
      silent.add(place);
      const was = prior.get(place);
      // No place is absent from a taken read but one that read found no source at.
      if (first || this.holds.has(place) || (was && was.state !== "read")) continue;
      this.hold(place, was ?? null, at);
    }
    for (const place of [...this.holds.keys()]) if (!silent.has(place)) this.release(place);
    this.raw = sources;
    await this.apply(at, first, this.watched.runs.splice(0));
  }

  private hold(place: string, was: PolicySource | null, at: number): void {
    const timer = setTimeout(() => void this.expire(place), POLICY_HOLD_MS);
    timer.unref();
    let reading: PolicySource | null = null;
    if (was) {
      const { notAnsweringSince: _since, heldUntil: _until, ...answered } = was;
      reading = answered;
    }
    this.holds.set(place, { reading, since: at, until: at + POLICY_HOLD_MS, timer });
  }

  private release(place: string): void {
    const hold = this.holds.get(place);
    if (!hold) return;
    clearTimeout(hold.timer);
    this.holds.delete(place);
  }

  /** A hold's end with no read: its place is unreadable from now, as its silent read said. */
  private async expire(place: string): Promise<void> {
    if (!this.holds.has(place) || this.stopped) return;
    this.release(place);
    await this.apply(this.now(), false, []);
    this.recompute();
  }

  /**
   * Works out the sources from the last read and the holds, stamping each
   * unreadable one with when it turned unreadable, kept while it stays so;
   * follows the addresses they name; and, on the owner that keeps this data
   * folder's files, writes one line for each place whose state or problem
   * moved, with the programs the read started. Every field moves before the
   * first await, so a hold's end and a read never interleave halfway.
   */
  private async apply(at: number, first: boolean, programs: PolicyProgramRun[]): Promise<void> {
    const stamp = new Date(at).toISOString();
    const prior = new Map(this.local.map((source) => [placeOf(source), source]));
    const seen = new Map<string, Seen>();
    this.local = this.raw.flatMap((source): PolicySource[] => {
      const place = placeOf(source);
      const hold = this.holds.get(place);
      seen.set(place, {
        kind: source.kind,
        location: source.location,
        state: hold ? "held" : source.state,
        ...(source.problem ? { problem: source.problem } : {}),
        ...(source.problemKey ? { problemKey: source.problemKey } : {}),
      });
      if (hold)
        return hold.reading
          ? [
              {
                ...hold.reading,
                notAnsweringSince: new Date(hold.since).toISOString(),
                heldUntil: new Date(hold.until).toISOString(),
              },
            ]
          : [];
      if (source.state !== "unreadable") return [source];
      const held = prior.get(place);
      const since =
        held?.state === "unreadable" && held.unreadableSince ? held.unreadableSince : stamp;
      return [{ ...source, unreadableSince: since }];
    });
    const lines = this.lines(this.seen, seen, first, stamp, programs);
    this.seen = seen;
    const opened = this.follow(addressesOf(this.local));
    // Awaited so a read's lines are on disk before the read is published.
    if (this.changes && this.keeping && !this.stopped)
      for (const each of lines) await this.changes.append(each);
    await Promise.all(opened.map((reader) => openReader(reader)));
  }

  /** One line for each place whose state or problem moved between two reads. */
  private lines(
    before: ReadonlyMap<string, Seen>,
    after: ReadonlyMap<string, Seen>,
    first: boolean,
    at: string,
    programs: PolicyProgramRun[],
  ): PolicyChangeLine[] {
    const line = (place: Seen, from: PolicyChangeState, to: PolicyChangeLine["to"]) => ({
      at,
      location: place.location,
      kind: place.kind,
      from,
      to,
      ...(to !== "read" && to !== "absent" && place.problem ? { problem: place.problem } : {}),
      ...(to !== "read" && to !== "absent" && place.problemKey
        ? { problemKey: place.problemKey }
        : {}),
      programs,
    });
    const lines: PolicyChangeLine[] = [];
    for (const [key, place] of after) {
      const held = before.get(key);
      const from: PolicyChangeState = first ? "start" : (held?.state ?? "absent");
      const moved =
        from !== place.state ||
        (place.state === "unreadable" &&
          (held?.problem !== place.problem || held?.problemKey !== place.problemKey));
      if (moved) lines.push(line(place, from, place.state));
    }
    if (!first)
      for (const [key, held] of before)
        if (!after.has(key)) lines.push(line(held, held.state, "absent"));
    return lines;
  }

  /**
   * Keeps the reader of each address named as before and makes one for each
   * new address, answering the new ones for the caller to open.
   */
  private follow(addresses: ReturnType<typeof addressesOf>): PolicyAddressReader[] {
    const kept: PolicyAddressReader[] = [];
    const opened: PolicyAddressReader[] = [];
    for (const config of addresses) {
      const held = this.readers.find((reader) => sameConfig(reader.config, config));
      if (held) kept.push(held);
      else {
        const reader = new PolicyAddressReader({
          config,
          ...this.addressOptions,
          keepWith: async (write) => {
            if (!this.keeping || this.stopped) return;
            const pending = write();
            this.pendingCopies.add(pending);
            try {
              await pending;
            } finally {
              this.pendingCopies.delete(pending);
            }
          },
          changed: () => this.recompute(),
        });
        opened.push(reader);
      }
    }
    for (const reader of this.readers) if (!kept.includes(reader)) reader.stop();
    this.readers = [...kept, ...opened];
    return opened;
  }

  /** The work run may publish only after it takes the worker folder. */
  startKeepingAddressCopies(): void {
    this.keeping = true;
    void this.readAddresses();
  }

  /** Drain any publication that started while the worker still held the folder. */
  async stopKeepingAddressCopies(): Promise<void> {
    this.keeping = false;
    await Promise.all(this.pendingCopies);
  }

  /** Reads every policy address again now, as its refresh would. */
  async readAddresses(): Promise<void> {
    await Promise.all(this.readers.map((reader) => reader.read()));
  }

  /** What the sources and addresses come to now. */
  compose(): ManagedPolicy {
    return policyOf(
      this.local,
      POLICY_KEY_RULES,
      this.readers.map((reader) => reader.source()),
    );
  }

  /** Takes what the sources and addresses come to now, telling the listeners when it moved. */
  recompute(): void {
    if (this.stopped) return;
    this.publish(this.compose());
  }

  private publish(next: ManagedPolicy): void {
    if (JSON.stringify(next) === JSON.stringify(this.policy)) return;
    this.policy = next;
    for (const held of this.remote.values()) {
      const open = someRemoteAllowed(next.effective, held.kinds);
      if (!open) held.c.abort(new Error(remoteRefusal(next.effective)));
      else if (held.c.signal.aborted) held.c = new AbortController();
    }
    for (const listener of [...this.listeners]) listener(next);
  }

  current(): ManagedPolicy {
    return this.policy;
  }

  /**
   * Aborted while the policy leaves none of `kinds` open (src/shared/remoteAccess.ts);
   * a run that started before stays cancelled after the policy lifts, and a
   * later ask gets a fresh signal.
   */
  remoteAccessSignal(kinds: readonly RemoteKind[] = REMOTE_KINDS): AbortSignal {
    const key = [...kinds].sort().join(" ");
    let held = this.remote.get(key);
    if (!held) {
      held = { kinds: [...kinds], c: new AbortController() };
      this.remote.set(key, held);
      if (!someRemoteAllowed(this.policy.effective, kinds))
        held.c.abort(new Error(remoteRefusal(this.policy.effective)));
    }
    return held.c.signal;
  }

  /** Told each time the policy comes to something new, never for a read that found it as it was. */
  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Reads every place again now. Reads never overlap: one asked while
   * another runs runs once more after it, so the last read is never older
   * than the last ask.
   */
  refresh(): Promise<void> {
    return this.reads.run("policy", async () => {
      if (this.stopped) return;
      const sources = await readPolicySources(this.places, this.io);
      if (this.stopped) return;
      await this.take(sources);
      if (this.stopped) return;
      await this.watch();
      this.publish(this.compose());
    });
  }

  /** Starts the watches and the poll. */
  start(pollMs = POLICY_POLL_MS): void {
    void this.watch();
    this.poll = setInterval(() => void this.refresh(), pollMs);
    this.poll.unref();
  }

  stop(): void {
    this.stopped = true;
    if (this.poll) clearInterval(this.poll);
    if (this.settle) clearTimeout(this.settle);
    for (const watcher of this.watchers.values()) watcher.close();
    this.watchers.clear();
    this.listeners.clear();
    for (const place of [...this.holds.keys()]) this.release(place);
    for (const reader of this.readers) reader.stop();
    this.readers = [];
  }

  /** Watches each place's folder that is there now, and lets go of one that went. */
  private async watch(): Promise<void> {
    for (const folder of watchedFolders(this.places)) {
      const there = await isFolder(folder);
      if (this.stopped) return;
      const held = this.watchers.get(folder);
      if (there && !held) {
        try {
          const watcher = watchFolder(folder, { persistent: false }, () => this.changed());
          watcher.on("error", () => {
            watcher.close();
            this.watchers.delete(folder);
            this.changed();
          });
          this.watchers.set(folder, watcher);
        } catch {
          // The poll still reads it.
        }
      } else if (!there && held) {
        held.close();
        this.watchers.delete(folder);
      }
    }
  }

  private changed(): void {
    if (this.stopped) return;
    if (this.settle) clearTimeout(this.settle);
    this.settle = setTimeout(() => void this.refresh(), SETTLE_MS);
    this.settle.unref();
  }
}

/**
 * A new address's first read: from its kept copy at once where that copy
 * still holds, with a read in the background; otherwise a read awaited up
 * to ten seconds, which still applies its answer if it comes later.
 */
async function openReader(reader: PolicyAddressReader): Promise<void> {
  await reader.load();
  if (reader.holdsGoodCopy()) return reader.start();
  const first = reader.read();
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    first,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, POLICY_ADDRESS_TIMEOUT_MS);
      timer.unref();
    }),
  ]);
  clearTimeout(timer);
}

export type ManagedPolicyOptions = {
  /** The run's stand-ins: a journey's policy folder, which a packaged app never reads. */
  standIns: Pick<StandIns, "policyDir">;
  /** How a policy address a source names is read; a test stands in its own fetch. */
  address?: PolicyAddressOptions;
  /** The system's readers; a test stands in for `reg.exe` here. */
  io?: PolicyIo;
  /**
   * Where each change of a source is kept (`policyChangeRecordPath` of the
   * data folder); only an owner that keeps the data folder's files writes it.
   */
  changes?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
};

/**
 * Builds this computer's policy owner and reads it whole before answering,
 * so whoever awaits it starts no browser and no listener before the policy
 * is known; a policy address with no good copy holds the answer up to ten
 * seconds. The watches start with it.
 */
function readers(options: ManagedPolicyOptions) {
  const places = policyPlacesFor(
    options.platform ?? hostPlatform(),
    options.env ?? process.env,
    options.standIns.policyDir,
  );
  return { places, io: options.io ?? systemPolicyIo() };
}

export async function readManagedPolicy(options: ManagedPolicyOptions): Promise<ManagedPolicy> {
  const owner = await createManagedPolicy(options);
  const policy = owner.current();
  owner.stop();
  return policy;
}

export async function createManagedPolicy(
  options: ManagedPolicyOptions,
): Promise<ManagedPolicyOwner> {
  const { places, io } = readers(options);
  const watched = watchedIo(io, options.address?.now ?? Date.now);
  const sources = await readPolicySources(places, watched.io);
  const owner = new ManagedPolicyOwner(
    places,
    io,
    policyOf(sources),
    options.address,
    options.changes,
  );
  await owner.take(sources);
  owner.recompute();
  owner.start();
  return owner;
}

/**
 * Whether this computer's policy, the policy addresses its sources name
 * included, locks the update channel at Stable, read once and let go: for a
 * command that lives only as long as one update. It loads the last good
 * copies the long-running reader keeps in `folder` and never writes them, so
 * that reader stays their one writer; an address with no answer applies its
 * kept copy until it expires, as that reader's does, and with none reads as
 * unreadable, which locks Stable.
 */
export async function keepsStableNow(
  options: Omit<ManagedPolicyOptions, "address"> & { userAgent: string; folder?: string },
): Promise<boolean> {
  const { userAgent, folder, ...rest } = options;
  const owner = await createManagedPolicy({
    ...rest,
    address: { userAgent, ...(folder ? { folder } : {}), loadOnly: true },
  });
  try {
    return owner.current().effective.updateChannel === "stable";
  } finally {
    owner.stop();
  }
}
