import { z } from "zod";
import { formatList, formatNumber } from "./i18n/format.ts";
import * as m from "./i18n/messages.generated.ts";
import { GOOGLE_DATA_FENCE } from "./outsideData.ts";
import { X_DATA_FENCE } from "./x.ts";

/**
 * What the app keeps of the words from outside its integrations hand an
 * agent, and for how long (INF-952; docs/task-retention.md, "Words from
 * outside"). A kind whose words are fenced (`@shared/outsideData`) declares
 * how many days they stay in saved conversations and what to call them; a
 * pass then puts a short note where they were, and the captain can do the
 * same for everything at once in Settings → Integrations' Data section.
 */

/** One kind of fenced words the app keeps for a while: its fence label, its days and its name. */
export const keptOutsideDataSchema = z.strictObject({
  label: z.string().min(1).max(48),
  days: z.number().int().positive(),
  /** What a person calls them: "Google content". */
  what: z.string().min(1).max(80),
});
export type KeptOutsideData = z.infer<typeof keptOutsideDataSchema>;

/**
 * What one delete did: the conversations it finished with a change, those
 * that follow, still working or with a saved file that could not be removed
 * yet though their words are gone (`waiting`), and those on a computer that runs work that follow once it
 * is back in reach, or once Infinitary there is updated (`outside-data-there.md`).
 */
export const outsideDataDeletedSchema = z.strictObject({
  conversations: z.number().int().nonnegative(),
  waiting: z.number().int().nonnegative(),
  elsewhere: z
    .array(
      z.strictObject({
        /** The computer's name, as Settings → Devices shows it. */
        computer: z.string().min(1).max(200),
        conversations: z.number().int().positive(),
        until: z.enum(["reach", "update"]),
      }),
    )
    .max(256)
    .optional(),
});
export type OutsideDataDeleted = z.infer<typeof outsideDataDeletedSchema>;

/** What is due in one pass, as a computer that runs work is sent it: each kind's words read by `until`, and the names calls reached a kind by before the fence. */
export const outsideDueSchema = z.object({
  kinds: z
    .array(
      z.object({
        label: z.string().min(1).max(48),
        until: z.number(),
        note: z.string().min(1).max(200),
      }),
    )
    .min(1)
    .max(64),
  legacy: z
    .array(
      z.object({
        label: z.string().min(1).max(48),
        names: z.array(z.string().min(1).max(200)).max(1024),
      }),
    )
    .max(64),
});

/**
 * The contract change a computer lists once it names the due files it could
 * not remove and takes an order for files alone, and a home once it reads
 * those names (`outside-files-stay.md`).
 */
export const OUTSIDE_FILES_STAY_CHANGE = "outside-files-stay";

/** What stands in a saved conversation where the words were. */
export function outsideDataDeletedNote(what: string): string {
  return `[${what} deleted]`;
}

/** Whether a saved text is that note and nothing else. */
export function isOutsideDataDeletedNote(text: string): boolean {
  return /^\[[^[\]]+ deleted\]$/.test(text);
}

/** The notes earlier versions left for a kind, by its label: saved conversations still hold them. */
export const EARLIER_DELETED_NOTES: Readonly<Partial<Record<string, readonly string[]>>> = {
  // i18n-exempt: found in saved files, never shown or written.
  [GOOGLE_DATA_FENCE]: [outsideDataDeletedNote("Gmail and Calendar content")],
};

type KeptWords = Omit<KeptOutsideData, "label"> & { label?: string };

function whatOf(kept: readonly KeptWords[]): string {
  return formatList(
    kept.map(({ label, what }) => {
      switch (label) {
        case GOOGLE_DATA_FENCE:
          return m.settingsOutsideDataGoogleContent();
        case X_DATA_FENCE:
          return m.settingsOutsideDataXContent();
        default:
          return what;
      }
    }),
  );
}

function conversationCount(count: number): string {
  return count === 1 ? "1 conversation" : `${count} conversations`;
}

/** Settings → Integrations' Data row (`delete-outside-data`). */
export const SAVED_OUTSIDE_DATA_WORDS = {
  title: (kept: readonly KeptWords[]) => m.settingsOutsideDataDelete({ what: whatOf(kept) }),
  /** `computer` names the first mate's computer where the row shows on a computer that controls it. */
  description: (kept: readonly KeptWords[], computer = m.placeThisComputer()) => {
    const days = formatList(
      [...new Set(kept.map((entry) => entry.days))].map((count) => formatNumber(count)),
      "or",
    );
    return m.settingsOutsideDataDescription({ what: whatOf(kept), computer, days });
  },
  get delete() {
    return m.settingsOutsideDataDeleteButton();
  },
  confirm: "Confirm delete",
  pending: "Deleting...",
  done: ({ conversations, waiting, elsewhere = [] }: OutsideDataDeleted) => {
    const later = [
      ...(waiting > 0
        ? [
            {
              count: waiting,
              where: "",
              once: waiting === 1 ? "its work pauses" : "their work pauses",
            },
          ]
        : []),
      ...elsewhere.map((entry) => ({
        count: entry.conversations,
        where: ` on ${entry.computer}`,
        once: entry.until === "reach" ? "it is back in reach" : "Infinitary there is updated",
      })),
    ];
    const oldCopies = m.settingsOutsideDataOldCopies();
    if (conversations === 0 && later.length === 0) return `Nothing left to delete. ${oldCopies}`;
    const sentences =
      conversations > 0 ? [`Deleted from ${conversationCount(conversations)}.`] : [];
    for (const entry of later) {
      const what = sentences.length > 0 ? `${entry.count} more` : conversationCount(entry.count);
      sentences.push(
        `${what}${entry.where} ${entry.count === 1 ? "is" : "are"} deleted once ${entry.once}.`,
      );
    }
    return [...sentences, oldCopies].join(" ");
  },
} as const;
