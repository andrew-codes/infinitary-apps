import type { FmEvent } from "@shared/events";
import type { CorePushChannel } from "@shared/ipc";
import type { FrameError } from "@shared/plugins/bridge";
import { type ReadEntry, type ReadGrant, type ReadName, readCatalog } from "@shared/reads";
import type { z } from "zod";
import type { ReadRound } from "./oneTime";

/**
 * Executes read-catalog subscriptions for the plugin host (docs/ui-plugins.md,
 * phase 1). A subscriber names a catalog entry and args; the executor
 * validates the args against the entry's own schema, runs the read, and
 * re-runs it on every invalidation the entry declares - an event the
 * predicate accepts, a core push, a poll tick - handing each value to the
 * subscriber. It is the "host executes and pushes" half of the read
 * catalog; the frame controller turns these values into bridge messages.
 *
 * Re-runs coalesce: a burst of invalidations (a streaming turn's deltas)
 * becomes one read per COALESCE_MS, and an invalidation that lands while a
 * read is in flight is honoured by exactly one follow-up read. A push the
 * entry names as its VALUE (`valueFromPush`) is different: the payload is
 * handed to the subscriber the moment it arrives, with no window and no
 * read, and a read still in flight from before it is dropped as stale.
 * Such a pushed read runs once however many read it: readers of the same
 * request share one run and one held value, and a reader that arrives
 * later is handed that value with no read of its own.
 * Framework-free and built over an injected api, so it is unit-tested
 * against fakes and served in the app over `window.infinitary`.
 */

export type ReadApi = {
  /** Local presentation overlay; the raw value remains the delta base. `grant` is the read's own. */
  present?: (name: ReadName, value: unknown, grant?: ReadGrant) => unknown;
  onPresentation?: (listener: () => void) => () => void;
  /** `grant` is what the host adds for the plugin (src/shared/reads.ts ReadGrant). */
  /** `held` names the value the reader holds, for a read that declares `held` (src/shared/reads.ts). */
  read: (
    name: ReadName,
    args: unknown,
    grant: ReadGrant,
    held?: string,
    round?: ReadRound,
  ) => Promise<unknown>;
  onEvent: (listener: (event: FmEvent) => void) => () => void;
  onPush: (
    channel: Exclude<CorePushChannel, "inf:event">,
    listener: (payload: unknown) => void,
  ) => () => void;
  /** Every read runs again: the source of truth could not replay a gap (docs/view.md). */
  onResync?: (listener: (round?: ReadRound) => void) => () => void;
  /** Every read whose last run failed runs again (./resync.ts): the link came back, or the person asked. */
  onRetryFailed?: (listener: (round?: ReadRound) => void) => () => void;
};

export type ReadListener = {
  onValue: (value: unknown) => void;
  onError: (error: FrameError) => void;
};

export const COALESCE_MS = 40;

export class ReadSubscriptionError extends Error {
  constructor(
    readonly code: FrameError["code"],
    message: string,
  ) {
    super(message);
    this.name = "ReadSubscriptionError";
  }
}

type AnyEntry = ReadEntry<never, z.ZodType>;

/** Whether what was heard may move this value; asked of nothing while none is held. */
type Moves = (held: unknown) => boolean;

/**
 * One running read; `join` adds a reader and returns what removes it. A
 * reader of an entry that `narrows` says whether it asks for less.
 */
type Source = { join: (listener: ReadListener, asksLess?: boolean) => () => void };

export class ReadExecutor {
  /** The running pushed reads, by name and request, while any reader holds one. */
  private readonly shared = new Map<string, Source>();

  constructor(
    private readonly api: ReadApi,
    private readonly catalog: Record<string, AnyEntry> = readCatalog as unknown as Record<
      string,
      AnyEntry
    >,
  ) {}

  /**
   * Starts one subscription. Throws synchronously when the read is not in
   * the catalog or the args do not parse; every later failure reaches
   * `listener.onError`. The returned function stops it. `grant` is the
   * plugin's, from its manifest, added by the host that binds it - never
   * something the subscriber passes.
   */
  subscribe(
    name: string,
    rawArgs: unknown,
    listener: ReadListener,
    grant: ReadGrant = {},
  ): () => void {
    const entry = Object.hasOwn(this.catalog, name) ? this.catalog[name] : undefined;
    if (!entry) throw new ReadSubscriptionError("read_unknown", `no read named "${name}"`);
    const parsed = entry.args.safeParse(rawArgs);
    if (!parsed.success) {
      throw new ReadSubscriptionError("bad_args", `"${name}" args: ${parsed.error.message}`);
    }
    const args = parsed.data;
    const readName = name as ReadName;
    const { invalidate } = entry;
    // A pushed read's value is kept current by its pushes, so every reader
    // of the same request shares one: one read, one held value, and a new
    // reader takes that value instead of asking the core to rebuild it.
    // The task board is the one this is for: a hover summary that opens
    // per row, and a Tasks panel remounted on the way back from Settings,
    // each rebuilt the whole board in the core (INF-1860). An entry marked
    // `shared` is kept current by its invalidations the same way: a shown
    // task record's card and frame each rebuilt the whole record.
    // Readers that ask for less share the source of those asking for all
    // of it (`narrows`), keyed by the whole request.
    const { narrows } = entry;
    const asksLess = narrows?.asksLess(args) ?? false;
    const whole = asksLess ? entry.args.parse({}) : args;
    const key =
      invalidate.valueFromPush || invalidate.deltaFromPush || entry.shared
        ? `${name}\u0000${JSON.stringify(entry.toRequest(whole as never, grant))}`
        : undefined;
    let source = key === undefined ? undefined : this.shared.get(key);
    if (!source) {
      source = this.open(readName, entry, whole, grant, () => {
        if (key !== undefined) this.shared.delete(key);
      });
      if (key !== undefined) this.shared.set(key, source);
    }
    return source.join(listener, asksLess);
  }

  /** One read's run, held value and invalidations, handed to every reader joined to it. */
  private open(
    readName: ReadName,
    entry: AnyEntry,
    args: unknown,
    grant: ReadGrant,
    closed: () => void,
  ): Source {
    const listeners = new Set<ReadListener>();
    // The readers that ask for all of a value that `narrows`: while there
    // are none it is read with the lesser args.
    const wholeReaders = new Set<ReadListener>();
    const { narrows } = entry;
    const readArgs = () => (narrows && wholeReaders.size === 0 ? narrows.args : args);
    const each = (send: (listener: ReadListener) => void) => {
      for (const listener of [...listeners]) {
        try {
          send(listener);
        } catch (caught) {
          // One failing reader must not starve the others.
          queueMicrotask(() => {
            throw caught;
          });
        }
      }
    };

    let disposed = false;
    let inFlight = false;
    let inFlightLesser = false;
    let dirty = false;
    let welcome: ReadRound | undefined;
    // The last read failed and nothing was delivered since: a retry owes the readers a value.
    let failed = false;
    // A retry came while a read was under way, which may yet be refused with the link it was asked on.
    let retry = false;
    // The next read was asked for by a resync: it brings changes no push will, so it is asked until an answer counts.
    let resynced = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Counts every value delivered. A read that started before a pushed
    // value landed resolves to an older snapshot than the subscriber
    // already holds, so its result is dropped rather than delivered late.
    let delivered = 0;
    // Counts every value handed over, a held one repainted included.
    let epoch = 0;
    // What was heard while a read is under way and moves nothing held: the
    // answer may name what the held value did not, from before that was
    // heard, so each is asked again of the answer.
    let passedOver: Moves[] = [];
    // The value the subscriber holds, for a delta push to fold onto.
    let current: unknown;
    let hasValue = false;
    // The last answer did not fit the value held, so the next read names none.
    let heldUnfit = false;
    const deliver = (value: unknown) => {
      delivered += 1;
      epoch += 1;
      current = value;
      hasValue = true;
      failed = false;
      const shown = this.api.present?.(readName, value, grant) ?? value;
      each((listener) => listener.onValue(shown));
    };

    const { sameValue } = entry.invalidate;
    const run = () => {
      timer = undefined;
      if (disposed) return;
      if (inFlight) {
        dirty = true;
        return;
      }
      inFlight = true;
      retry = false;
      const forResync = resynced;
      resynced = false;
      inFlightLesser = narrows !== undefined && wholeReaders.size === 0;
      passedOver = [];
      const started = delivered;
      const held = entry.held && hasValue && !heldUnfit ? entry.held.of(current) : undefined;
      heldUnfit = false;
      const input = readArgs();
      const round = welcome;
      const read = () =>
        round
          ? this.api.read(readName, input, grant, held, round)
          : this.api.read(readName, input, grant, ...(held === undefined ? [] : [held]));
      welcome = undefined;
      // The exact wire request includes the grant (notably the SQL views). A conditional read also needs its base.
      const result = round
        ? round.ask(entry.channel, entry.toRequest(input as never, grant, held), read)
        : read();
      result
        .then((value) => {
          if (disposed) return;
          if (started !== delivered) {
            // A push landed first; a value a failed read still owes, what a resync
            // missed, or a reader still waiting for the whole value, is read again.
            if (forResync) resynced = true;
            if (failed || forResync || wantsWhole()) dirty = true;
            return;
          }
          let next = value;
          if (held !== undefined && entry.held) {
            next = entry.held.after(current, value);
            if (next === current && !failed) return;
            if (next === null) {
              // The answer does not fit what is held: read it whole.
              heldUnfit = true;
              dirty = true;
              return;
            }
          }
          // Readers told their read failed are told it was read, though nothing moved.
          if (hasValue && !failed && sameValue?.(current, next)) return;
          deliver(next);
          if (passedOver.some((moves) => moves(next))) dirty = true;
        })
        .catch((caught: unknown) => {
          if (!disposed) {
            failed = true;
            if (retry) dirty = true;
            const error: FrameError = {
              code: "read_failed",
              message: caught instanceof Error ? caught.message : String(caught),
            };
            each((listener) => listener.onError(error));
          }
        })
        .finally(() => {
          inFlight = false;
          passedOver = [];
          if (dirty && !disposed) {
            dirty = false;
            schedule();
          }
        });
    };
    const schedule = () => {
      if (disposed || timer !== undefined) return;
      timer = setTimeout(run, COALESCE_MS);
    };
    const refresh = () => {
      // Even a coalesced trigger can be newer than a twin reader's pending welcome answer.
      welcome = undefined;
      schedule();
    };
    const heard = (moves: Moves) => {
      if (moves(hasValue ? current : undefined)) refresh();
      else if (inFlight) passedOver.push(moves);
    };
    const wantsWhole = () =>
      narrows !== undefined && wholeReaders.size > 0 && hasValue && narrows.lesser(current);

    const detach: (() => void)[] = [];
    const { invalidate } = entry;
    if (this.api.onPresentation && invalidate.presentation) {
      detach.push(
        this.api.onPresentation(() => {
          // With nothing held there is nothing to repaint, and the first
          // read still on its way is the only value coming: it lands, and
          // is presented for the stack as it is then. Dropping it left
          // every reader empty until a push arrived (INF-2526).
          if (disposed || !hasValue) return;
          // Repaint held raw data in the same local hide/restore transition.
          // Neither seq nor the delta base changes, and a read still on its
          // way lands presented for the stack as it is then. Nothing is read
          // again: a
          // change the core derives from the stack reaches the read through
          // its own declared pushes, and a re-read here would rebuild the
          // whole board once per subscriber on every card change.
          epoch += 1;
          const shown = this.api.present?.(readName, current, grant) ?? current;
          each((listener) => listener.onValue(shown));
        }),
      );
    }
    if (invalidate.events) {
      const accepts = invalidate.events;
      detach.push(this.api.onEvent((event) => heard((held) => accepts(event, args, held))));
    }
    for (const channel of invalidate.pushes ?? []) {
      detach.push(this.api.onPush(channel, refresh));
    }
    for (const { channel, moves } of invalidate.pushesWhen ?? []) {
      let last: unknown;
      detach.push(
        this.api.onPush(channel, (payload) => {
          const before = last;
          last = payload;
          heard((held) => moves(payload, args as never, held, before));
        }),
      );
    }
    if (invalidate.valueFromPush) {
      // The push is the value: deliver it as it lands, no window, no read.
      detach.push(
        this.api.onPush(invalidate.valueFromPush, (payload) => {
          if (disposed || (hasValue && sameValue?.(current, payload))) return;
          welcome = undefined;
          deliver(payload);
        }),
      );
    }
    if (invalidate.deltaFromPush) {
      // The push is a change to the value: folded onto what the subscriber
      // holds and delivered as one; when it cannot be (no value yet, a gap
      // in the sequence) the read runs again and the next delta lands on
      // that fresh value. An unchanged result is a stale delta: nothing.
      const { apply } = invalidate.deltaFromPush;
      detach.push(
        this.api.onPush(invalidate.deltaFromPush.channel, (payload) => {
          if (disposed) return;
          const next = hasValue ? apply(current, payload) : null;
          if (next === null) {
            refresh();
            return;
          }
          if (next !== current) {
            welcome = undefined;
            deliver(next);
          }
        }),
      );
    }
    if (invalidate.pollMs) {
      const poll = setInterval(refresh, invalidate.pollMs);
      detach.push(() => clearInterval(poll));
    }
    if (this.api.onResync)
      detach.push(
        this.api.onResync((round) => {
          welcome = round;
          resynced = true;
          schedule();
        }),
      );
    if (this.api.onRetryFailed) {
      detach.push(
        this.api.onRetryFailed((round) => {
          if (inFlight) retry = true;
          else if (failed) {
            welcome = round;
            schedule();
          }
        }),
      );
    }

    const stop = () => {
      if (disposed) return;
      disposed = true;
      if (timer !== undefined) clearTimeout(timer);
      for (const detachOne of detach) detachOne();
      closed();
    };
    return {
      join: (subscriber, asksLess = false) => {
        // Its own entry, so one listener object subscribed twice is two readers.
        const listener: ReadListener = {
          onValue: (value) => subscriber.onValue(value),
          onError: (error) => subscriber.onError(error),
        };
        const first = listeners.size === 0;
        listeners.add(listener);
        if (narrows && !asksLess) {
          wholeReaders.add(listener);
          // The lesser value held, or on its way, is read again whole.
          if (!first && inFlight && inFlightLesser) dirty = true;
          else if (wantsWhole()) refresh();
        }
        if (first) {
          run();
        } else if (hasValue) {
          // The held value, handed over after subscribe returns as a read's
          // would be; skipped when a newer value reached this reader first.
          const joined = epoch;
          queueMicrotask(() => {
            if (disposed || !listeners.has(listener) || epoch !== joined) return;
            listener.onValue(this.api.present?.(readName, current, grant) ?? current);
          });
        } else if (!inFlight) {
          // An earlier read failed and nothing has arrived since: try again.
          refresh();
        }
        return () => {
          wholeReaders.delete(listener);
          if (listeners.delete(listener) && listeners.size === 0) stop();
        };
      },
    };
  }
}
