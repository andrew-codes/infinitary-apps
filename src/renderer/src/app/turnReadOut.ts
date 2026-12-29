import { useEffect, useState } from "react";

/**
 * What a screen reader has heard of each turn of a call (docs/composer.md
 * "The last turn"): a turn's words are read out once, when they settle, and
 * a line that grew says only what is new. Kept by the window, so a strip
 * drawn again after Settings says nothing twice.
 */
const heard = new Map<string, string>();
/** Enough for the turns a strip can still draw. */
const KEPT = 24;

/** The part of `text` that line `key` has not read out yet, now read out. */
export function unread(key: string, text: string): string {
  const before = heard.get(key) ?? "";
  if (text === before) return "";
  heard.delete(key);
  heard.set(key, text);
  for (const old of [...heard.keys()].slice(0, -KEPT)) heard.delete(old);
  return before && text.startsWith(before) ? text.slice(before.length).trim() : text;
}

/** The words a line's status region says now; `text` is undefined until the line settles. */
export function useReadOut(key: string, text: string | undefined): string {
  const [said, setSaid] = useState("");
  useEffect(() => {
    if (!text) return;
    const next = unread(key, text);
    // A second run of the same settle, such as a strict-mode remount's, leaves the region as it is.
    if (next) setSaid(next);
  }, [key, text]);
  return said;
}
