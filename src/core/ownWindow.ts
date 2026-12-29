import { randomUUID } from "node:crypto";
import { HOME_UPDATE_CHECKS } from "@shared/homeUpdate";
import {
  OWN_WINDOW_WORDS,
  type OwnWindowAnswer,
  type OwnWindowAsk,
  type OwnWindowAsked,
} from "@shared/ownWindow";
import type { BrowserViewer } from "./browser/browserViews";
import { contractChange, listsChange } from "./connection/contractChanges";
import type { HostPanelShot, RecoveryNoPicker, RecoveryPaths } from "./host";
import type { FreshAuthentication } from "./secrets/approvals";
import type { SecretClipboard } from "./secrets/clipboard";

/** The window photographs a panel for its first mate (`window-panel-capture.md`). */
const WINDOW_PANEL_CAPTURE = contractChange("window-panel-capture");
/** The window chooses Secrets recovery files for its first mate (`window-secret-recovery.md`). */
const WINDOW_SECRET_RECOVERY = contractChange("window-secret-recovery");
/** The window writes Copy value with its own clipboard writer (`window-secret-copy.md`). */
const WINDOW_SECRET_COPY = contractChange("window-secret-copy");
/** The window a Windows confirmation belongs to (`window-confirmation-owner.md`). */
const WINDOW_CONFIRMATION_OWNER = contractChange("window-confirmation-owner");
/** The window checks for updates and changes the channel for its first mate (`home-update-check.md`). */
const WINDOW_UPDATE_CHECK = contractChange(HOME_UPDATE_CHECKS);

/**
 * How long the first mate waits for the window's answer to one panel
 * picture: a physical limit. The window bounds each picture itself at 20 s
 * and says which step never answered (`CAPTURE_WAIT_MS`,
 * src/main/host/panelCaptureWait.ts), so this ends only a window that never
 * answers at all, such as one built before that bound.
 */
export const PANEL_CAPTURE_ANSWER_MS = 30_000;

/**
 * How long a Copy value waits for the window to take its value and write
 * it: a physical limit. The window answers within milliseconds; past this
 * the copy ends `unknown`, since its clipboard may have changed.
 */
export const SECRET_COPY_ANSWER_MS = 15_000;

/**
 * How long a confirmation waits for the window it belongs to: a physical
 * limit. The window answers within milliseconds; past this the prompt goes
 * out on its own rather than not at all.
 */
export const CONFIRMATION_WINDOW_ANSWER_MS = 2_000;

type Kind = OwnWindowAsk["kind"];
type AnswerOf<K extends Kind> = Extract<OwnWindowAnswer, { kind: K }>;
type Waiting = {
  kind: Kind;
  resolve: (answer: OwnWindowAnswer) => void;
  reject: (error: Error) => void;
};

/**
 * This computer's window, as a first mate a command started reaches it
 * (docs/run.md, "The window opened beside it"). That first mate has no
 * desktop: what only a program in the person's own session can do, it asks
 * of the window opened beside it, over the window's own connection, and
 * the window answers from its own program. With no window open there is
 * nobody to ask, which each caller says in its own plain words.
 */
export class OwnWindow {
  private window: BrowserViewer | null = null;
  private readonly waiting = new Map<string, Waiting>();
  /** Each Copy value waiting for the window to take it, by its single-use token. */
  private readonly secretCopies = new Map<string, Buffer>();

  /** Told as each window says it is open. */
  onHere: (() => void) | undefined;

  constructor(private readonly send: (asked: OwnWindowAsked) => void) {}

  /** The window says it is open, on the connection that asked; it is forgotten when that connection drops. */
  here(window: BrowserViewer): void {
    if (this.window === window) return;
    this.window = window;
    window.onGone(() => {
      if (this.window !== window) return;
      this.window = null;
      for (const [id, ask] of this.waiting) {
        this.waiting.delete(id);
        ask.reject(new Error(OWN_WINDOW_WORDS.windowLeft));
      }
    });
    this.onHere?.();
  }

  open(): boolean {
    return this.window !== null;
  }

  /** Whether the open window answers the `capture-panel` ask: a window from before it never answers it. */
  takesPanelCaptures(): boolean {
    return listsChange(this.window?.changes, WINDOW_PANEL_CAPTURE);
  }

  /** Whether the open window answers an update's `check` and `channel` steps: a window from before never does. */
  checksUpdates(): boolean {
    return listsChange(this.window?.changes, WINDOW_UPDATE_CHECK);
  }

  /**
   * Asks the window one thing; rejects in plain words when none is open, it
   * leaves, it could not, or it gives no answer within `within` (milliseconds,
   * with the words that say so), and with the signal's reason once the
   * signal aborts. A stopped ask is forgotten, so its late answer changes nothing.
   */
  async ask<K extends Kind>(
    ask: Extract<OwnWindowAsk, { kind: K }>,
    within?: { ms: number; words: string },
    signal?: AbortSignal,
  ): Promise<AnswerOf<K>> {
    if (!this.window) throw new Error(OWN_WINDOW_WORDS.noWindow);
    signal?.throwIfAborted();
    const id = randomUUID();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped: (() => void) | undefined;
    const answered = new Promise<OwnWindowAnswer>((resolve, reject) => {
      this.waiting.set(id, { kind: ask.kind, resolve, reject });
      if (within)
        timer = setTimeout(() => {
          this.waiting.delete(id);
          reject(new Error(within.words));
        }, within.ms);
      if (signal) {
        stopped = () => {
          this.waiting.delete(id);
          reject(signal.reason);
        };
        signal.addEventListener("abort", stopped, { once: true });
      }
    });
    this.send({ id, ask });
    const answer = await answered.finally(() => {
      clearTimeout(timer);
      if (stopped) signal?.removeEventListener("abort", stopped);
    });
    if (answer.kind === "failed") throw new Error(answer.message);
    return answer as AnswerOf<K>;
  }

  /**
   * One panel's picture as the window draws it (`HostPanelCapture`):
   * `no-window` when none is open to ask. A window from before this ask
   * would never answer it, so it is refused in plain words instead.
   */
  async capturePanel(
    input: {
      panelId: string;
      theme: "dark" | "light";
    },
    signal?: AbortSignal,
  ): Promise<HostPanelShot | null | "no-window"> {
    if (!this.window) return "no-window";
    if (!this.takesPanelCaptures())
      throw new Error(
        "Infinitary's window on this computer is older than its first mate and cannot photograph a panel; quit Infinitary and open it again",
      );
    const { picture } = await this.ask(
      { kind: "capture-panel", ...input },
      {
        ms: PANEL_CAPTURE_ANSWER_MS,
        // i18n-exempt: served to the crewmate's capture_panel result.
        words: `Infinitary's window on this computer gave no answer within ${PANEL_CAPTURE_ANSWER_MS / 1000} seconds`,
      },
      signal,
    );
    if (picture === "no-window") return "no-window";
    if (picture === "no-panel") return null;
    return {
      png: Buffer.from(picture.png, "base64"),
      width: picture.width,
      height: picture.height,
    };
  }

  /**
   * The paths the window's own pickers chose for a Secrets backup (`save`) or
   * restore (`restore`), or `undefined` when the person closed one. With no
   * window to show them, or one from before it could, no picker opens. The
   * person may take their time, so no wait bounds it; a window that leaves
   * ends it as having none.
   */
  async chooseRecoveryPaths(
    step: "save" | "restore",
  ): Promise<RecoveryPaths | RecoveryNoPicker | undefined> {
    if (!this.window) return "no-window";
    if (!listsChange(this.window.changes, WINDOW_SECRET_RECOVERY)) return "old-window";
    let paths: AnswerOf<"secrets-recovery">["paths"];
    try {
      ({ paths } = await this.ask({ kind: "secrets-recovery", step }));
    } catch (error) {
      // A window that left forgot itself before its asks ended.
      if (!this.window) return "no-window";
      throw error;
    }
    return paths === "cancelled" ? undefined : paths;
  }

  /**
   * Copy value's writer for a first mate a command started (docs/secrets.md,
   * "Copying a value"): on Linux the command draws on a hidden display of
   * its own (src/main/ownDisplay.ts), whose clipboard no desktop app reads,
   * so the window opened beside it writes the value with its own writer.
   * On a Mac and a Windows PC the command's own writer reaches the person's
   * clipboard, so `own` comes back as it is. With no window open, or one
   * from before it could, `own` writes it as before. A clear asks both,
   * since each clears only its own write.
   */
  secretClipboard(own: SecretClipboard, platform: string): SecretClipboard {
    if (platform !== "linux") return own;
    return {
      concealed: own.concealed,
      write: async (value) => {
        if (!listsChange(this.window?.changes, WINDOW_SECRET_COPY)) return own.write(value);
        const token = randomUUID();
        // The caller zero-fills `value` once this write ends, so it is held, never copied.
        this.secretCopies.set(token, value);
        try {
          const { written } = await this.ask(
            { kind: "secret-copy", step: "write", token },
            {
              ms: SECRET_COPY_ANSWER_MS,
              // i18n-exempt: the copy ends unknown, and Settings shows its own catalog words for that.
              words: `Infinitary's window on this computer did not copy the value within ${SECRET_COPY_ANSWER_MS / 1000} seconds`,
            },
          );
          return written;
        } finally {
          this.secretCopies.delete(token);
        }
      },
      clear: async () => {
        if (listsChange(this.window?.changes, WINDOW_SECRET_COPY))
          await this.ask(
            { kind: "secret-copy", step: "clear" },
            { ms: SECRET_COPY_ANSWER_MS, words: OWN_WINDOW_WORDS.windowLeft },
          ).catch(() => {
            // A window that cannot answer still clears its own write at its own time.
          });
        await own.clear();
      },
    };
  }

  /**
   * The person's own confirmation for a first mate a command started
   * (docs/secrets.md, "Trusted approvals"): this program has no window, so on
   * a Windows PC its prompt belongs to the window opened beside it, which is
   * asked anew for each prompt. With no window open, or one from before it
   * could, the prompt stands on its own. The confirmation itself stays with
   * this program: the window only lends its handle.
   */
  confirmation(own: FreshAuthentication): FreshAuthentication {
    return (
      own.over?.(async () => {
        if (!listsChange(this.window?.changes, WINDOW_CONFIRMATION_OWNER)) return undefined;
        const { window } = await this.ask(
          { kind: "confirmation-window" },
          { ms: CONFIRMATION_WINDOW_ANSWER_MS, words: OWN_WINDOW_WORDS.windowLeft },
        );
        return window ?? undefined;
      }) ?? own
    );
  }

  /**
   * The value a `secret-copy` write named, once, to the window that was
   * asked: any other connection, a token already taken and one whose
   * write ended get nothing.
   */
  takeSecretCopy(window: BrowserViewer, token: string): { value: string } {
    const value = window === this.window ? this.secretCopies.get(token) : undefined;
    if (!value) throw new Error("No copy waits for this window.");
    this.secretCopies.delete(token);
    return { value: value.toString("base64") };
  }

  /** The window's answer to one ask; an answer to none, or of another kind, changes nothing. */
  answer(id: string, answer: OwnWindowAnswer): void {
    const ask = this.waiting.get(id);
    if (!ask || (answer.kind !== "failed" && answer.kind !== ask.kind)) return;
    this.waiting.delete(id);
    ask.resolve(answer);
  }
}
