import type { AddedItem } from "./addedItems";
import * as m from "./i18n/messages.generated.ts";

/** Who made an added item, from where and which version; a folder's panel may name no maker or version, and its line leaves that out. */
export function addedFromLine({ author, source, version }: AddedItem): string {
  if (author && version) return m.settingsAddedFrom({ author, source, version });
  if (author) return m.settingsAddedFromUnversioned({ author, source });
  return version ? m.settingsAddedFromFolder({ source, version }) : source;
}

/** What Community last said of an added item, in one line, or undefined when nothing waits. */
export function addedStateLine(added: AddedItem): string | undefined {
  if (added.stopped) return m.settingsAddedStopped();
  if (added.withdrawn === "harmful") return m.settingsAddedWithdrawnHarmful();
  if (added.withdrawn === "author") return m.settingsAddedWithdrawnAuthor();
  if (added.withdrawn === "gone") return m.settingsAddedWithdrawnGone();
  if (added.asking) return m.settingsAddedAsking();
  return added.update === undefined
    ? undefined
    : m.settingsAddedUpdateListed({ version: added.update });
}
