import { z } from "zod";
import { LISTING_WITHDRAWN_REASONS } from "./addedItems";
import type { MineItem } from "./listingShare";
import { newestListed } from "./newestListed";
import { PERSONAL_ID_MAX_LENGTH, PERSONAL_ID_PATTERN } from "./personal/manifest";

/**
 * One panel or runbook in the public registry: the one owner of what its
 * listing file holds, read by the app and by the registry's own checks
 * (docs/personal-panels.md, "Listing for others"). A listing points at
 * files in their author's public GitHub repository and never holds them:
 * each version names one commit, so what was checked is what is added.
 */

/** Control characters, line breaks and the marks that reorder text, any of which could make a line read as another. */
const HIDDEN_CHARACTERS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

const line = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .refine((text) => text === text.trim() && !HIDDEN_CHARACTERS.test(text), {
      message: "must be one line of plain words with no space at either end",
    });

/** Every commit is whole: a short one could come to name another. */
export const listingCommitSchema = z
  .string()
  .regex(/^[0-9a-f]{40}$/, "must be a commit's whole 40 characters, in lowercase");

/** A folder inside the repository, `/` between its parts. */
export const listingFolderSchema = z
  .string()
  .max(200)
  .refine(
    (folder) =>
      !HIDDEN_CHARACTERS.test(folder) &&
      !folder.includes("\\") &&
      folder
        .split("/")
        .every((part) => part && ![".", "..", ".git", "node_modules"].includes(part)),
    { message: "must be a folder inside the repository, such as panels/clock" },
  );

/** GitHub's own rule: letters, digits and single hyphens, never at an end. */
const LOGIN = "[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}";

/**
 * GitHub reads a login in any letter case, as the registry's own rules do
 * (scripts/registry/rules.mjs).
 */
export const sameLogin = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

const listingVersionSchema = z.strictObject({
  /** The author's number: a panel's has three parts, a runbook's may be as short as "1". */
  version: z
    .string()
    .max(40)
    .regex(/^\d+(?:\.\d+){0,2}(?:-[0-9A-Za-z.-]+)?$/, 'must be a version number, such as "1.0.0"'),
  commit: listingCommitSchema,
  /** The day it was listed, as `2026-12-23`. */
  listedOn: z.iso.date(),
});

export const listingSchema = z.strictObject({
  id: z
    .string()
    .max(PERSONAL_ID_MAX_LENGTH)
    .regex(PERSONAL_ID_PATTERN, 'must be lowercase words joined by hyphens, such as "tokyo-clock"'),
  kind: z.enum(["panel", "runbook"]),
  name: line(60),
  description: line(200),
  /** The author's GitHub login. */
  author: z.string().regex(new RegExp(`^${LOGIN}$`), "must be a GitHub login"),
  repository: z
    .string()
    .regex(
      new RegExp(`^https://github\\.com/${LOGIN}/(?!\\.{1,2}$)(?!.*\\.git$)[A-Za-z0-9._-]{1,100}$`),
      "must be a GitHub repository's address, such as https://github.com/octocat/clock",
    ),
  /** GitHub's number for the repository, which a new repository under the same address does not share. */
  repositoryId: z.int().positive(),
  /** The folder that holds it, when it is not at the repository's top. */
  folder: listingFolderSchema.optional(),
  /** Its licence's SPDX name, such as `MIT`. */
  license: z
    .string()
    .max(100)
    .regex(/^[A-Za-z0-9][A-Za-z0-9.+-]*(?: (?:OR|AND|WITH) [A-Za-z0-9][A-Za-z0-9.+-]*)*$/, {
      message: 'must be a licence\'s SPDX name, such as "MIT"',
    }),
  versions: z
    .array(listingVersionSchema)
    .min(1)
    .refine((versions) => new Set(versions.map((one) => one.version)).size === versions.length, {
      message: "must list each version number once",
    }),
  withdrawn: z.strictObject({ reason: z.enum(LISTING_WITHDRAWN_REASONS) }).optional(),
});

export type Listing = z.infer<typeof listingSchema>;

/**
 * The registry branch's `index.json`: every listing, withdrawn ones included, so a reader learns of
 * a withdrawal. The registry's workflow writes it (scripts/registry/rules.mjs, `indexText`).
 */
export const listingIndexSchema = z.strictObject({
  version: z.literal(1),
  listings: z.array(listingSchema),
});

/**
 * What an index holds for this version of the app: each listing it can read, or null for an index
 * of a version it does not know. One listing written some later way hides no other, and an id two
 * listings claim names neither, since nothing says which was meant.
 */
export function readListingIndex(value: unknown): Listing[] | null {
  const index = z
    .looseObject({ version: z.literal(1), listings: z.array(z.unknown()) })
    .safeParse(value);
  if (!index.success) return null;
  const read = index.data.listings.flatMap((one) => {
    const listing = listingSchema.safeParse(one);
    return listing.success ? [listing.data] : [];
  });
  const claims = new Map<string, number>();
  for (const { id } of read) claims.set(id, (claims.get(id) ?? 0) + 1);
  return read.filter(({ id }) => claims.get(id) === 1);
}

/**
 * The newest version listed after `version`, or undefined when that is the newest. An index that
 * does not hold `version` is older than the add that took it, so nothing in it is newer.
 */
export function newerListed(listing: Listing, version: string): string | undefined {
  const newest = newestListed(listing).version;
  return newest !== version && listing.versions.some((one) => one.version === version)
    ? newest
    : undefined;
}

/**
 * How the last ask of the public index went: `ready`; `out-of-reach`, no answer; `unreadable`, an
 * answer this version of the app cannot read. Either of the last two keeps the listings read before.
 */
export const LISTINGS_STATES = ["ready", "out-of-reach", "unreadable"] as const;

export const listingsViewSchema = z.object({
  state: z.enum(LISTINGS_STATES),
  /** When the listings here were read, or null when none ever were. */
  readAt: z.number().nullable(),
  listings: z.array(listingSchema),
  /** The ids of listings added on the first mate's computer. */
  added: z.array(z.string()).optional(),
  /** The ids of listings whose repository the organization's install sources do not allow. */
  blocked: z.array(z.string()).optional(),
});

export type ListingsView = z.infer<typeof listingsViewSchema>;

/** The most rows one answer of `inf:settings:listings:find` holds. */
export const LISTED_ROWS = 20;
/** The rows of each kind an ask for both answers. */
export const LISTED_EACH_ROWS = 6;
export const LISTED_WORDS_MAX = 200;

const LISTED_PLACE = /^\d{1,3}\.[012]\.\d{4}-\d{2}-\d{2}\.[a-z0-9-]+$/;

/** A question to the public list; `listingSearch.ts` in the core says which item comes before which. */
export const listedAskSchema = z.strictObject({
  /** What is looked for, as typed; none asks for the newest. */
  words: z.string().max(LISTED_WORDS_MAX),
  kind: z.enum(["panel", "runbook"]).optional(),
  /** An earlier answer's `next`: the rows after its last one. */
  after: z.string().max(200).regex(LISTED_PLACE).optional(),
  /** The first few of each kind, judged as one search. */
  each: z.literal(true).optional(),
  /**
   * `newest` asks for the list again first, `daily` only when it is a day old. Without it the
   * answer is of the list as last read, so no key typed waits on a network.
   */
  read: z.enum(["newest", "daily"]).optional(),
});

export type ListedAsk = z.infer<typeof listedAskSchema>;

const { id, kind, name, description, author, repository, folder, license } = listingSchema.shape;

/** One found item: its newest version alone, and how it stands with this home. */
export const listedRowSchema = z.object({
  ...{ id, kind, name, description, author, repository, folder, license },
  version: listingVersionSchema.shape.version,
  commit: listingCommitSchema,
  added: z.literal(true).optional(),
  /** The organization's install sources do not allow its repository. */
  blocked: z.literal(true).optional(),
  /** The captain shared it. */
  mine: z.literal(true).optional(),
  /** The newer version Update takes, of an added item. */
  update: z.string().optional(),
});

export type ListedRow = z.infer<typeof listedRowSchema>;

const perKindSchema = z.object({ panel: z.number(), runbook: z.number() });

export const listedFoundSchema = z.object({
  state: z.enum(LISTINGS_STATES),
  /** When the list was read, or null when it never was. */
  readAt: z.number().nullable(),
  /** How many of each kind are shared, whatever was asked. */
  shared: perKindSchema,
  /** How many of each kind the question finds. */
  found: perKindSchema,
  /** Best first; an ask for each kind answers the runbooks, then the panels. */
  rows: z.array(listedRowSchema),
  /** Where to continue from, when more are found than these rows and those before them. */
  next: z.string().optional(),
});

export type ListedFound = z.infer<typeof listedFoundSchema>;

/**
 * Why a listed item is not shown or added: how the list was read or what it says of the item
 * (`out-of-reach` to `moved`), `blocked` by the organization's install sources, `unfetched` when its
 * files did not come, `taken` when its id is already something else's here, and `unusable` when its
 * files are not what this version of the app adds.
 */
export const LISTED_REFUSALS = [
  "out-of-reach",
  "unreadable",
  "unlisted",
  "withdrawn",
  "moved",
  "blocked",
  "unfetched",
  "taken",
  "unusable",
] as const;

export type ListedRefusal = (typeof LISTED_REFUSALS)[number];

const refusedSchema = z.object({ state: z.literal("refused"), why: z.enum(LISTED_REFUSALS) });

/** What a panel's files ask for, as its consent card words it (`consentSummary`). */
export const listedReachSchema = z.object({
  reads: z.array(z.string()),
  views: z.array(z.string()),
  integrations: z.array(
    z.object({
      integration: z.string(),
      actions: z.array(z.string()).optional(),
      events: z.array(z.string()).optional(),
      why: z.string(),
    }),
  ),
  storageBytes: z.number().nullable(),
  moves: z.boolean(),
  actions: z.array(z.string()),
});

/** One file of a listed runbook; `text` is absent for a file that is not text, such as a picture. */
export const listedFileSchema = z.object({
  name: z.string(),
  size: z.number(),
  text: z.string().optional(),
});

/**
 * What a listed runbook's files hold, read from them as adding it would serve
 * them and never from its listing (`runbookOutline`, src/core/runbooks/outline.ts).
 */
export const listedOutlineSchema = z.object({
  /** When the first mate reads its guide; absent when none is served to it. */
  guide: z.string().optional(),
  /** Which crewmates get its sections and skills; absent when it has neither. */
  crew: z
    .object({
      /**
       * Each section's conditions, all of which a task must meet; one with
       * none reaches every crewmate. `by` is a selector's own name, so a
       * window shows one it does not know instead of claiming a wider reach.
       */
      sections: z.array(z.array(z.object({ by: z.string(), values: z.array(z.string()) }))),
      /** The only projects its sections and skills reach. */
      projects: z.array(z.string()).optional(),
      /** The file names a project must hold for them to reach its tasks. */
      files: z.array(z.string()).optional(),
    })
    .optional(),
  /** `file` is the skill's text among the look's files; `line` is its front matter's. */
  skills: z.array(z.object({ name: z.string(), file: z.string(), line: z.string().optional() })),
  /** The card parts, by their file names. */
  parts: z.array(z.string()),
  /** The panels' titles. */
  panels: z.array(z.string()),
  /** The built-in runbook that adding it turns off. */
  turnsOff: z.object({ id: z.string(), name: z.string() }).optional(),
});

export type ListedOutline = z.infer<typeof listedOutlineSchema>;

/** What the list says of an item beyond its row, for its page in Community. */
export const listedAboutSchema = z.object({
  row: listedRowSchema,
  /** Every version with the day it was shared, newest first. */
  versions: z.array(listingVersionSchema.pick({ version: true, listedOn: true })),
  withdrawn: listingSchema.shape.withdrawn,
  /** The same author's other items, newest first. */
  more: z.array(listedRowSchema),
});

export type ListedAbout = z.infer<typeof listedAboutSchema>;

/** Absent from a home older than item pages, and when no list read names the item. */
const about = listedAboutSchema.optional();

/** A listed item's details, read from its files at the commit its listing names. Looking adds nothing. */
export const listedLookSchema = z.discriminatedUnion("state", [
  z.object({
    state: z.literal("runbook"),
    files: z.array(listedFileSchema),
    /** Absent from a home older than item pages. */
    inside: listedOutlineSchema.optional(),
    about,
  }),
  z.object({ state: z.literal("panel"), reach: listedReachSchema, about }),
  refusedSchema.extend({ about }),
]);

export type ListedLook = z.infer<typeof listedLookSchema>;

/** What pressing Add came to: `asking` names the consent card that now waits, `added` needed none. */
export const listedAddAnswerSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("asking"), cardId: z.string() }),
  z.object({ state: z.literal("added") }),
  refusedSchema,
]);

export type ListedAddAnswer = z.infer<typeof listedAddAnswerSchema>;

/** The window's requests about the public list (`FirstmateApi.listings`). */
export type ListingsApi = {
  /** The whole list, which the phone apps and windows from before `find` read. */
  get: (fresh?: boolean) => Promise<ListingsView>;
  /** The items a question finds, a page at a time. */
  find: (ask: ListedAsk) => Promise<ListedFound>;
  /** The captain's own panels and runbooks, each with how it stands in the list as last read. */
  mine: () => Promise<MineItem[]>;
  /** What a listed runbook's files say or a listed panel reaches, read there and added nowhere. */
  look: (id: string) => Promise<ListedLook>;
  /** Ask to add a listed item: its consent card comes up, as when asking the first mate. */
  add: (id: string) => Promise<ListedAddAnswer>;
};

/** GitHub's page of exactly the files a version lists. */
export function listedFilesPage(repository: string, commit: string, folder?: string): string {
  // Its author names the folder, so "%2e%2e" in one is a name, never a way to another page.
  const parts = folder?.split("/").map(encodeURIComponent) ?? [];
  return [`${repository}/tree/${commit}`, ...parts].join("/");
}
