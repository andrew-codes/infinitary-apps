import { typedName } from "@shared/share/names";
import { type ShareKeys, unsealJson } from "@shared/share/sealing";
import { type SharedNote, sharedNoteSchema } from "@shared/share/sharedCard";
import type { LiveNote } from "./service";

/**
 * Notes on a shared card (docs/card-links.md, "Notes"): each note as the service keeps it, opened with the link's note
 * key, then grouped as the page lists them - each note with its replies under it, flat, and the notes on parts a
 * later version changed under "On an earlier version".
 */

export type OpenNote = LiveNote & { note: SharedNote };

/**
 * Opens one note, its writer's name as the page draws it; undefined for one the link's key does not open or whose
 * words do not fit a note's shape.
 */
export async function openNote(
  keys: Pick<ShareKeys, "note">,
  live: LiveNote,
): Promise<OpenNote | undefined> {
  const value = await unsealJson(keys.note, live.sealed);
  const parsed = sharedNoteSchema.safeParse(value);
  if (!parsed.success) return undefined;
  const { name, ...note } = parsed.data;
  const typed = typedName(name);
  return { ...live, note: typed ? { ...note, name: typed } : note };
}

export type NoteThread = { note: OpenNote; replies: OpenNote[] };

/**
 * The notes as the page lists them, oldest first: `now` those on the card as it is, `earlier` those on a part a later
 * version changed or took away. `partText` gives the words of the part a note points at in the card shown now,
 * undefined when it has no such part. A reply whose note is gone is not shown, as the service deletes it with its note.
 */
export function noteThreads(
  notes: readonly OpenNote[],
  version: number,
  partText: (start: number) => string | undefined,
): { now: NoteThread[]; earlier: NoteThread[] } {
  const sorted = [...notes].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const threads = new Map<string, NoteThread>();
  for (const note of sorted) if (!note.parent) threads.set(note.id, { note, replies: [] });
  for (const note of sorted) if (note.parent) threads.get(note.parent)?.replies.push(note);
  const now: NoteThread[] = [];
  const earlier: NoteThread[] = [];
  for (const thread of threads.values())
    (stillThere(thread.note.note, version, partText) ? now : earlier).push(thread);
  return { now, earlier };
}

/** Whether a note still points at the card as it is: written on this version, or its part still holds its words. */
function stillThere(
  note: SharedNote,
  version: number,
  partText: (start: number) => string | undefined,
): boolean {
  if (note.version >= version || !note.at) return true;
  const words = partText(note.at.start);
  if (words === undefined) return false;
  const squeeze = (text: string) => text.replace(/\s+/g, " ").trim();
  return squeeze(words).includes(squeeze(note.at.excerpt));
}
