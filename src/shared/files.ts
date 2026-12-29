import { z } from "zod";
import { commitSchema } from "./workIdentity";

/**
 * Reading a file on another of the captain's computers (docs/files.md): the
 * command a crewmate runs, the orders the home asks a computer that runs
 * work for one of its files, and the answers they carry. It only reads:
 * nothing here writes onto another computer.
 */

/** The command in every crewmate's shell (docs/axi-commands.md, "The files command"). */
export const FILES_COMMAND = "infinitary-files-axi";

/** One piece of a file the home reads from another computer, as the other copies read theirs. */
export const FILE_PIECE_BYTES = 4 * 1024 * 1024;

/** A path on the computer that answers: absolute, or from that computer's home folder (`~`). */
const pathSchema = z.string().min(1).max(4096);

/** What one folder holds, by name, as `ls` prints it. */
export const fileListingSchema = z.object({
  /** The folder as that computer resolved it. */
  folder: z.string(),
  entries: z.array(
    z.object({
      name: z.string(),
      /** `protected`: a place closed to the files command, not a claim about its contents. */
      kind: z.enum(["file", "folder", "link", "other", "protected"]),
      size: z.number().int().nonnegative().optional(),
      /** When it last changed, in ms since the epoch. */
      modified: z.number().optional(),
    }),
  ),
});
export type FileListing = z.infer<typeof fileListingSchema>;

/**
 * One file set aside to be read whole: a copy that stays as it was while
 * the home reads it, by the id it reads it with. `database` says the copy
 * came through the database's own backup.
 */
export const fileSnapshotSchema = z.object({
  id: z.string().uuid(),
  /** The file as that computer resolved it, links followed. */
  path: z.string(),
  size: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  database: z.boolean().optional(),
});
export type FileSnapshot = z.infer<typeof fileSnapshotSchema>;

/**
 * A folder on a computer, as that computer reads it for adding it as a
 * project from there (docs/fleet.md, "A folder on another computer"),
 * without writing anything into it.
 */
export const folderFactsSchema = z.object({
  /** The folder as that computer resolved it, links followed. */
  folder: z.string(),
  /** Its last part, the name the project starts from. */
  name: z.string().min(1),
  /** It is the top of a git repository of its own. */
  git: z.boolean(),
  /** The branch it has checked out; null when detached, unborn or without git. */
  branch: z.string().min(1).max(255).nullable(),
  /** Its remotes, each address with any sign-in taken out; origin among them when it has one. */
  remotes: z.array(z.object({ name: z.string().min(1).max(255), url: z.string().min(1) })),
});
export type FolderFacts = z.infer<typeof folderFactsSchema>;

/**
 * A folder bundled to be read as a set-aside copy (`inf:files:read`,
 * `inf:files:release`): every branch and tag, and the files git does not
 * ignore that differ from its checkout, as one commit on
 * `FOLDER_WORKTREE_REF`. A folder without git is one commit on `branch`.
 */
export const folderBundleSchema = z.object({
  /** The copy to read; absent when the folder holds nothing to bundle. */
  copy: z
    .object({
      id: z.string().uuid(),
      size: z.number().int().positive(),
      sha256: z.string().regex(/^[0-9a-f]{64}$/),
    })
    .optional(),
  facts: folderFactsSchema,
  /** The branch the copy checks out; null when the folder is detached at `head`. */
  branch: z.string().min(1).max(255).nullable(),
  /** The commit it has checked out; null when it has none. */
  head: commitSchema.nullable(),
  /** The commit holding its changed files on `FOLDER_WORKTREE_REF`; null when nothing changed. */
  worktree: commitSchema.nullable(),
});
export type FolderBundle = z.infer<typeof folderBundleSchema>;

/** The ref a folder's bundle carries its changed files on, made only in the bundle. */
export const FOLDER_WORKTREE_REF = "refs/infinitary/folder-worktree";

/**
 * The orders a home asks a computer that runs work for one of its files,
 * on the current work major: list a folder, set a file aside, read it piece by
 * piece, and let it go. Each answers live; a computer quitting lets go of
 * everything it set aside. A computer that lists `folder-bundle` also reads
 * a folder, bundles it as a copy to read the same way, and finds folders by
 * name.
 */
export const fileOrders = {
  "inf:files:list": {
    effect: "read",
    request: z.tuple([z.object({ path: pathSchema })]),
    response: fileListingSchema,
  },
  "inf:files:snapshot": {
    effect: "change",
    request: z.tuple([z.object({ path: pathSchema })]),
    response: fileSnapshotSchema,
  },
  /** The copy set aside, from `offset`: at most `FILE_PIECE_BYTES`. */
  "inf:files:read": {
    effect: "read",
    request: z.tuple([z.object({ id: z.string().uuid(), offset: z.number().int().nonnegative() })]),
    response: z.object({
      size: z.number().int().nonnegative(),
      offset: z.number().int().nonnegative(),
      /** The bytes from `offset`, base64. */
      data: z.string(),
    }),
  },
  "inf:files:release": {
    effect: "change",
    request: z.tuple([z.object({ id: z.string().uuid() })]),
    response: z.object({ ok: z.literal(true) }),
  },
  /** A folder's facts, read without writing anything into it (`folder-bundle`). */
  "inf:files:folder": {
    effect: "read",
    request: z.tuple([z.object({ path: pathSchema })]),
    response: folderFactsSchema,
  },
  /** Bundles a folder as a copy set aside there, writing nothing into it (`folder-bundle`). */
  "inf:files:bundle": {
    effect: "change",
    request: z.tuple([z.object({ path: pathSchema })]),
    response: folderBundleSchema,
  },
  /** The folders there named like `name`, as locate_project finds them (`folder-bundle`). */
  "inf:files:find": {
    effect: "read",
    request: z.tuple([z.object({ name: z.string().min(1).max(255) })]),
    response: z.object({ folders: z.array(z.string()).max(16) }),
  },
} as const satisfies Record<
  `inf:files:${string}`,
  { effect: "read" | "change"; request: z.ZodType; response: z.ZodType }
>;

export type FileOrderChannel = keyof typeof fileOrders;
export type FileOrderRequest<C extends FileOrderChannel> = z.infer<
  (typeof fileOrders)[C]["request"]
>;
export type FileOrderResponse<C extends FileOrderChannel> = z.infer<
  (typeof fileOrders)[C]["response"]
>;
export const FILE_ORDER_CHANNELS = Object.keys(fileOrders) as FileOrderChannel[];

export function isFileOrderChannel(channel: string): channel is FileOrderChannel {
  return Object.hasOwn(fileOrders, channel);
}

/** What the files command answers: rows, or a refusal's words, as the integrations answer. */
export const filesAnswerSchema = z.object({
  data: z.record(z.string(), z.unknown()).optional(),
  text: z.string().optional(),
  refused: z.enum(["refused", "invalid"]).optional(),
});
export type FilesAnswer = z.infer<typeof filesAnswerSchema>;

/**
 * What a crewmate on a computer that runs work asks its home through the
 * files command: the computers it may name, or one folder's listing
 * (`computer:folder`).
 */
export const filesReadInputSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("computers") }),
  z.object({ op: z.literal("list"), target: z.string().min(1).max(4200) }),
]);
export type FilesReadInput = z.infer<typeof filesReadInputSchema>;
