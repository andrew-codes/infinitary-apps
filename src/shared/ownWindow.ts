import { z } from "zod";
import { CONNECTION_MAX_FRAME_BYTES } from "./connection";
import { updateChannelSchema, updateStatusSchema } from "./update";

/**
 * What a first mate a command started asks of this computer's window
 * (docs/run.md, "The window opened beside it"): that first mate keeps the
 * settings, the records and the crew but has no desktop for a file picker.
 * A command with a starter manages its own start entry; only one without
 * a starter asks the window beside it about its native login item.
 */
export const ownWindowAskSchema = z.discriminatedUnion("kind", [
  /** Reads Start at login, or changes it first when `set` is given. */
  z.strictObject({ kind: z.literal("start-at-login"), set: z.boolean().optional() }),
  /** The file picker, for a page of a task's browser the captain holds. */
  z.strictObject({ kind: z.literal("choose-files"), multiple: z.boolean() }),
  /**
   * This computer's own update, asked from a paired view (`home-update.md`):
   * only a program in the person's session replaces the copy on a Mac, so
   * the window reads it, starts it for `from` (the view's name), or lets it go.
   * It also checks the releases now and follows `channel`
   * (`home-update-check.md`), since it installs from its own reading of both.
   */
  z.strictObject({
    kind: z.literal("update"),
    step: z.enum(["status", "install", "later", "check", "channel"]),
    /** The channel to follow, sent with the `channel` step alone. */
    channel: updateChannelSchema.optional(),
    from: z.string().min(1).max(200).optional(),
    /** Sent only by an older window, as its Update now; read as a plain install. */
    now: z.literal(true).optional(),
  }),
  /**
   * A picture of one panel as this computer's window draws it, in one token
   * theme (`window-panel-capture.md`): the window is the only program that
   * draws the panels, so a crewmate's `capture_panel` is taken there.
   */
  z.strictObject({
    kind: z.literal("capture-panel"),
    panelId: z.string().min(1).max(200),
    theme: z.enum(["dark", "light"]),
  }),
  /**
   * The file pickers for a Secrets backup or restore (`window-secret-recovery.md`):
   * `save` chooses the archive's and the key's new files, `restore` the two to
   * read. Only the chosen paths come back; the first mate writes or reads the
   * files itself (docs/secrets.md, "Recovery boundary").
   */
  z.strictObject({ kind: z.literal("secrets-recovery"), step: z.enum(["save", "restore"]) }),
  /**
   * Copy value's write or clear on this computer's own clipboard
   * (`window-secret-copy.md`; docs/secrets.md, "Copying a value"). The ask
   * reaches every connection, so a write names only a single-use `token`;
   * the window takes the value with `inf:own-window:secret-copy`, which the
   * first mate answers to its own window's connection alone.
   */
  z.strictObject({
    kind: z.literal("secret-copy"),
    step: z.enum(["write", "clear"]),
    /** The value's single-use token, sent with the `write` step alone. */
    token: z.string().min(1).max(64).optional(),
  }),
  /**
   * The window a system confirmation belongs to on a Windows PC
   * (`window-confirmation-owner.md`; docs/secrets.md, "Trusted approvals"),
   * asked as its prompt goes out, with the front let go for that prompt.
   */
  z.strictObject({ kind: z.literal("confirmation-window") }),
]);
export type OwnWindowAsk = z.infer<typeof ownWindowAskSchema>;

export const ownWindowAnswerSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("start-at-login"), enabled: z.boolean() }),
  z.strictObject({ kind: z.literal("choose-files"), paths: z.array(z.string().min(1)) }),
  /** The window's own update status, after the step it was asked. */
  z.strictObject({ kind: z.literal("update"), status: updateStatusSchema }),
  /**
   * The window's picture: the PNG as base64, or `no-panel` when it draws no
   * such panel, or `no-window` when this program has no window open to draw it in.
   */
  z.strictObject({
    kind: z.literal("capture-panel"),
    picture: z.union([
      z.strictObject({
        // Sent ahead in a frame of its own, so a frame's length is its most.
        png: z.string().min(1).max(CONNECTION_MAX_FRAME_BYTES),
        width: z.number().int().positive(),
        height: z.number().int().positive(),
      }),
      z.enum(["no-panel", "no-window"]),
    ]),
  }),
  /**
   * The two paths the window's pickers chose, or `cancelled` when the person
   * closed one, or `no-window` when this program has no window to show them over.
   */
  z.strictObject({
    kind: z.literal("secrets-recovery"),
    paths: z.union([
      z.strictObject({ archive: z.string().min(1), key: z.string().min(1) }),
      z.enum(["cancelled", "no-window"]),
    ]),
  }),
  /** Whether the window's own writer put the value on its clipboard; a clear answers false. */
  z.strictObject({ kind: z.literal("secret-copy"), written: z.boolean() }),
  /** The native handle of the window the person is in, or null when none is open to show a prompt over. */
  z.strictObject({
    kind: z.literal("confirmation-window"),
    window: z.number().int().positive().nullable(),
  }),
  /** The window could not do it; `message` says why in plain words. */
  z.strictObject({ kind: z.literal("failed"), message: z.string().min(1).max(400) }),
]);
export type OwnWindowAnswer = z.infer<typeof ownWindowAnswerSchema>;

/** One ask on its way to the window (`inf:own-window:ask`); the answer names its id. */
export const ownWindowAskedSchema = z.strictObject({
  id: z.string().min(1).max(64),
  ask: ownWindowAskSchema,
});
export type OwnWindowAsked = z.infer<typeof ownWindowAskedSchema>;

/** A paired view started this computer's own update: the window says so and follows it (`inf:update:asked`). */
export const updateAskedSchema = z.strictObject({ from: z.string().min(1).max(200) });
export type UpdateAsked = z.infer<typeof updateAskedSchema>;

/** Show in Dock as the first mate keeps it, for this computer's window to apply (`inf:presence:dock`). */
export const dockPresenceSchema = z.strictObject({ showInDock: z.boolean() });

export const OWN_WINDOW_WORDS = {
  /** Something asked of the window while none is open beside a first mate a command started. */
  noWindow: "Infinitary's window is not open on this computer. Open it, then try again.",
  noWindowForLogin:
    "Start at login is this computer's own setting, and only Infinitary's window can read or change it. Open Infinitary on this computer, then ask again.",
  windowLeft:
    "Infinitary's window on this computer closed before it answered. Open it, then try again.",
} as const;
