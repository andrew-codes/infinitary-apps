import type { AgentSession } from "@earendil-works/pi-coding-agent";
import {
  type ObservedRequest,
  type PiRequestClock,
  type PiSessionShared,
  REQUEST_END_ENTRY,
} from "./piEvents";
import { retentionLifetimeMs, sentRetention } from "./requestObserver";

/** The requests each session's runtime sent (`observeRequests`), for marking them. */
export const sentRequests = new WeakMap<AgentSession, readonly ObservedRequest[]>();

/** Each session's request facts, shared by its subscriptions (`PiRequestClock.shared`). */
const sharedFacts = new WeakMap<AgentSession, PiSessionShared>();

/** The newest request end each session kept, so its subscriptions save it once. */
const keptEnds = new WeakMap<AgentSession, number>();

/**
 * The session's cache facts for marking its requests: each observed
 * request's own retention, else the model's listed lifetime for the
 * retention Pi resolves when a request names none.
 */
export function requestClock(session: AgentSession): PiRequestClock {
  return {
    cacheLifetimeMs: () => {
      const model = session.model;
      return model ? retentionLifetimeMs(model, sentRetention(model, undefined)) : undefined;
    },
    entries: () => session.sessionManager.getBranch(),
    now: Date.now,
    requests: () => sentRequests.get(session) ?? [],
    shared: () => {
      const shared = sharedFacts.get(session) ?? {};
      sharedFacts.set(session, shared);
      return shared;
    },
    keepEnd: (endedAt) => {
      if (keptEnds.get(session) === endedAt) return;
      try {
        session.sessionManager.appendCustomEntry(REQUEST_END_ENTRY, { endedAt });
        keptEnds.set(session, endedAt);
      } catch (error) {
        // Timing for Observe only: the summary's own outcome is still delivered.
        console.error("[session] could not save a request's end", error);
      }
    },
  };
}
