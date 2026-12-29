import type { RecordRefusal, UsageWrapped, UsageWrappedQuery } from "@shared/usageWrapped";
import { useEffect, useState } from "react";
import { appReadExecutor } from "../plugins/reads/appExecutor";

/** Why the numbers are missing: null while the home has not said, or when it does not know. */
export type WrappedFailure = { reason: RecordRefusal | null };

/**
 * One period's Wrapped numbers (docs/usage.md, "Wrapped"), read again as
 * `usage.wrapped` says. A read that fails is asked once more by itself, since
 * the read a time limit stopped leaves the record warmer for the next; only a
 * second failure in a row is told, with the home's reason, and `tryAgain`
 * starts over.
 */
export function useWrappedRead(query: UsageWrappedQuery): {
  read: UsageWrapped | null;
  failure: WrappedFailure | null;
  tryAgain: () => void;
} {
  const [read, setRead] = useState<UsageWrapped | null>(null);
  const [failure, setFailure] = useState<WrappedFailure | null>(null);
  const [asked, setAsked] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `asked` is Try again, which reads the same period anew.
  useEffect(() => {
    let live = true;
    let failures = 0;
    let stop = () => {};
    const start = () => {
      stop = appReadExecutor().subscribe("usage.wrapped", query, {
        onValue: (value) => {
          failures = 0;
          setRead(value as UsageWrapped);
          setFailure(null);
        },
        onError: () => {
          failures += 1;
          if (failures === 1) {
            stop();
            start();
            return;
          }
          const told = failures;
          setFailure((shown) => shown ?? { reason: null });
          // An older home refuses the question; the view then names no reason.
          window.infinitary.settings.getUsageWrappedRefusal(query).then(
            ({ reason }) => {
              if (live && failures === told) setFailure({ reason });
            },
            () => {},
          );
        },
      });
    };
    setFailure(null);
    start();
    return () => {
      live = false;
      stop();
    };
  }, [query, asked]);

  return {
    read: read?.query.period === query.period ? read : null,
    failure,
    tryAgain: () => setAsked((count) => count + 1),
  };
}
