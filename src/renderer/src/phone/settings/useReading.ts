import { useCallback, useEffect, useRef, useState } from "react";
import { useShellStore } from "../../app/store";
import { appReadExecutor } from "../../plugins/reads/appExecutor";

export type Reading<T> = {
  /** The last answer, or null until one came; an answer that fails keeps it. */
  value: T | null;
  /** Reads again now, once after a change this page made. */
  refresh: () => Promise<void>;
};

/**
 * One thing Settings reads from the first mate's computer: read as the sheet
 * opens, again each time the link to that computer comes back, and every
 * `every` ms where nothing says it changed. `key` names what is read, so a
 * new period or project is a new reading and a late answer to the old one is
 * dropped.
 */
export function useReading<T>(key: string, read: () => Promise<T>, every?: number): Reading<T> {
  const linkBack = useShellStore((s) => s.thisMac?.linkBack ?? 0);
  const [kept, setKept] = useState<{ key: string; value: T } | null>(null);
  const reader = useRef(read);
  reader.current = read;
  const newest = useRef(0);
  const refresh = useCallback(async () => {
    const asked = ++newest.current;
    try {
      const value = await reader.current();
      if (asked === newest.current) setKept({ key, value });
    } catch {
      // Out of reach, or an older home without this request: the last reading stays.
    }
  }, [key]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a link that came back asks again
  useEffect(() => {
    void refresh();
    const timer = every ? setInterval(() => void refresh(), every) : undefined;
    return () => {
      newest.current++;
      clearInterval(timer);
    };
  }, [refresh, every, linkBack]);
  return { value: kept?.key === key ? kept.value : null, refresh };
}

/** A catalog read (`src/shared/reads.ts`), kept up by its own events; `args` null reads nothing. */
export function useCatalogReading<T>(name: string, args: object | null): T | null {
  const key = JSON.stringify(args);
  const [kept, setKept] = useState<{ key: string; value: T } | null>(null);
  useEffect(() => {
    const asked = JSON.parse(key) as object | null;
    if (!asked) return;
    return appReadExecutor().subscribe(name, asked, {
      onValue: (value) => setKept({ key, value: value as T }),
      onError: () => {},
    });
  }, [name, key]);
  return kept?.key === key ? kept.value : null;
}
