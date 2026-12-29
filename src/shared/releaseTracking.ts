import { z } from "zod";
import { isAlphaVersion } from "./semver";

/**
 * Which app version this profile last ran, and what it has been told about
 * releases (docs/release-notes.md "Version tracking"). Core-owned: the
 * renderer and the installer's channel marker are never the baseline.
 *
 * `profile` is decided once, by the migration that created the record:
 * `fresh` for a profile created after tracking existed, `legacy` for one that
 * already had saved work. It never changes here, so a fresh profile keeps its
 * classification while setup is pending.
 */
export const releaseIdentitySchema = z.object({
  /** The exact logical version, as `host.app.version` reports it. */
  version: z.string().min(1),
  /** The bundled catalog's source commit, or null when this build carries none. */
  source: z.string().min(1).nullable(),
  recordedAt: z.number(),
});
export type ReleaseIdentity = z.infer<typeof releaseIdentitySchema>;

/** One target release's delivery, kept so a restart or reinstall never reissues it. */
export const releaseDeliverySchema = z.object({
  /** The previous version this delivery's interval began at; null when unknown. */
  boundary: z.object({ version: z.string().nullable(), source: z.string().nullable() }),
  entryIds: z.array(z.string()),
  coverage: z.enum(["complete", "partial", "unavailable"]),
  cardId: z.string().nullable(),
  deliveredAt: z.number(),
});
export type ReleaseDelivery = z.infer<typeof releaseDeliverySchema>;

/** A stretch of history a catalog could not cover, kept until one can. */
export const unresolvedRangeSchema = z.object({
  from: z.string().nullable(),
  to: z.string(),
  reason: z.string(),
});
export type UnresolvedRange = z.infer<typeof unresolvedRangeSchema>;

/**
 * The What's new note's ask to star the project (docs/release-notes.md "The
 * star ask"): what stops it for good and what spaces it out. Absent on a
 * record no build with the ask has written, which reads as never shown.
 */
export const starAskRecordSchema = z.object({
  /** When each note that carried the ask was delivered, oldest first. */
  shownAt: z.array(z.number()),
  /** When the person first opened the project's page from the app; null until then. */
  openedAt: z.number().nullable(),
  /** The last answer the person's github.com sign-in gave, and when it was read; null until one. */
  star: z.object({ starred: z.boolean(), readAt: z.number() }).nullable(),
});
export type StarAskRecord = z.infer<typeof starAskRecordSchema>;

/** The project the star ask names, as GitHub names it. */
export const STAR_PROJECT = "infinitary-labs/infinitary-apps";
/** The project's page, where the person stars it themselves. */
export const STAR_PAGE_URL = `https://github.com/${STAR_PROJECT}`;
/** The form that reports a listed panel or runbook, with the listing and version filled in (.github/ISSUE_TEMPLATE/listing-report.yml). */
export function listingReportPage(listing: string, version: string): string {
  const fields = new URLSearchParams({ template: "listing-report.yml", listing, version });
  return `${STAR_PAGE_URL}/issues/new?${fields}`;
}
/** The project's account on X, which a note that lists changes closes on. */
export const X_HANDLE = "@getinfinitary";
export const X_PAGE_URL = "https://x.com/getinfinitary";
/** The invite to the project's Discord server. */
export const DISCORD_INVITE_URL = "https://discord.gg/Wsy2NpnZDu";
export const STAR_ASKS_MAX = 3;
const DAY_MS = 24 * 60 * 60 * 1000;
export const STAR_ASK_SPACING_MS = 30 * DAY_MS;
/** At most one read of the star a day. */
export const STAR_READ_EVERY_MS = DAY_MS;

export const NO_STAR_ASK: StarAskRecord = { shownAt: [], openedAt: null, star: null };

/** Whether the ask could ever show again: no star, no visit, and asks left. */
export function starAskOpen(ask: StarAskRecord): boolean {
  return ask.star?.starred !== true && ask.openedAt === null && ask.shownAt.length < STAR_ASKS_MAX;
}

export const releaseTrackingSchema = z.object({
  schema: z.literal(1),
  profile: z.enum(["fresh", "legacy"]),
  /** The last successfully reconciled launch; null until one is known. */
  baseline: releaseIdentitySchema.nullable(),
  /** The baseline the last recorded change replaced. */
  previous: releaseIdentitySchema.nullable(),
  /** Keyed by target version. */
  deliveries: z.record(z.string(), releaseDeliverySchema),
  unresolved: z.array(unresolvedRangeSchema),
  starAsk: starAskRecordSchema.optional(),
});
export type ReleaseTrackingRecord = z.infer<typeof releaseTrackingSchema>;

export function starAskOf(tracking: ReleaseTrackingRecord): StarAskRecord {
  return tracking.starAsk ?? NO_STAR_ASK;
}

/** A profile whose record is missing or unreadable: no known baseline, no history to invent. */
export const UNKNOWN_RELEASE_TRACKING: ReleaseTrackingRecord = {
  schema: 1,
  profile: "legacy",
  baseline: null,
  previous: null,
  deliveries: {},
  unresolved: [],
};

/** What Settings' Community tab shows of the star: whether the person's github.com sign-in last showed one. */
export const starViewSchema = z.object({ starred: z.boolean() });
export type StarView = z.infer<typeof starViewSchema>;

/**
 * "stable 0.1.27", "alpha 0.1.28-alpha.3": one name for each, in an English
 * sentence, as the core's release notes write it. Settings names versions in
 * the reader's language with `versionLabel` (updateWords.ts).
 */
export function versionName(version: string): string {
  return `${isAlphaVersion(version) ? "alpha" : "stable"} ${version}`;
}

/**
 * A release note the app showed, as Settings lists it and What's new opens
 * it again (docs/release-notes.md "Reading a note again"): its card, read
 * as it was shown, never written again.
 */
export const shownReleaseNoteSchema = z.object({
  version: z.string(),
  /**
   * The version as an English sentence names it, with its channel: "stable 0.1.27".
   * Settings names it from `version` in the reader's language; this stays for windows built before.
   */
  name: z.string(),
  cardId: z.string(),
  /** It listed changes; false for a note that said nothing was new or that the notes could not be read. */
  listed: z.boolean(),
  shownAt: z.number(),
});
export type ShownReleaseNote = z.infer<typeof shownReleaseNoteSchema>;

export const releaseNotesViewSchema = z.object({
  /** The version running now, and its English name in a sentence, as `ShownReleaseNote.name`. */
  version: z.string(),
  name: z.string(),
  /** Every note the app showed, newest first. */
  notes: z.array(shownReleaseNoteSchema),
});
export type ReleaseNotesView = z.infer<typeof releaseNotesViewSchema>;

/**
 * The note What's new opens: the one shown for `version` when named,
 * otherwise the newest that listed changes, so a note that only said
 * nothing was new never hides the last one that did; with none that
 * listed changes, the newest.
 */
export function releaseNoteToShow(
  notes: readonly ShownReleaseNote[],
  version?: string | null,
): ShownReleaseNote | undefined {
  if (version) return notes.find((note) => note.version === version);
  return notes.find((note) => note.listed) ?? notes[0];
}
