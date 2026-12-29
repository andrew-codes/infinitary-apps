import { KEY_FORMATS } from "@shared/keyFormats";

/** What a key a signed-in task browser hides reads as, in place. */
export const KEY_HIDDEN = "[key hidden]";

export function hideKeys(text: string): string {
  let out = text;
  for (const pattern of Object.values(KEY_FORMATS)) out = out.replace(pattern, KEY_HIDDEN);
  return out;
}
