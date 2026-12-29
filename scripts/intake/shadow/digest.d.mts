export const READINGS: string[];
export const LINK: RegExp;
export function checkDigest(
  answer: unknown,
  batch: number[],
  // biome-ignore lint/suspicious/noExplicitAny: a digest item is the schema's own JSON.
): { items: any[]; unread: { number: number | null; reason: string }[] };
export function dateDigest<T extends { number: number }, D extends { items: T[] }>(
  digest: D,
  read: { items: { number: number; actAt?: string }[] },
): Omit<D, "items"> & { items: (T & { actAt: string | null })[] };
