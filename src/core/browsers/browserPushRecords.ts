import { timingSafeEqual } from "node:crypto";
import { chmod, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type BrowserPushAnswer,
  type BrowserPushShown,
  type BrowserPushSubscription,
  browserPushSubscriptionSchema,
  pushServiceOf,
} from "@shared/browserPush";
import { browserIdSchema } from "@shared/browsers";
import { z } from "zod";
import { canonicalPath } from "../devices/canonicalPath";
import { writePrivateFile } from "../secrets/custody";
import type { BrowserPairing } from "./browserPairing";
import { newVapidKeys, sealsFor, shownReceipt, type VapidKeys } from "./webPush";

const PUSH_FILE = "push.json";

const keptSchema = z.strictObject({
  ...browserPushSubscriptionSchema.shape,
  /** When a notification last showed there, by what the browser said, ms since the epoch. */
  shownAt: z.number().int().nonnegative().optional(),
});
type Kept = z.infer<typeof keptSchema>;

const fileSchema = z.strictObject({
  version: z.literal(1),
  /** The data folder and computer the browsers subscribed to, as `push-home.json` keeps for a phone. */
  home: z.strictObject({ folder: z.string().min(1), computer: z.string().min(1) }),
  keys: z.strictObject({
    publicKey: z.string().regex(/^[A-Za-z0-9_-]{87}$/),
    privateKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  }),
  browsers: z.record(browserIdSchema, keptSchema),
});

export type BrowserPushTarget = { browserId: string; subscription: BrowserPushSubscription };

/** What Settings -> Devices says of one browser's notifications. */
export type BrowserNotifications = { on: boolean; shownAt?: number };

/**
 * Where each paired browser's cards are pushed (docs/browser-door.md,
 * "Notifications"): the one writer of `userData/browsers/push.json`, which
 * holds this computer's own push keys and each browser's subscription.
 *
 * A subscription lives only as long as its browser is paired: every reader
 * asks the pairing first, so a removed browser has none from the moment it
 * leaves the list, before the file is written. A copy of the data folder, or
 * the folder on another computer, reads none of them and makes keys of its
 * own, so a copied record never notifies the person's browsers.
 */
export class BrowserPushRecords {
  private keys: VapidKeys | null = null;
  private browsers = new Map<string, Kept>();
  /** The endpoint each browser's service said is gone, this run: handed again, it is not kept. */
  private readonly gone = new Map<string, string>();
  private writing: Promise<void>;
  /** Once both this file and the browsers list are read. */
  private ready = false;
  private readonly home: { folder: string; computer: string };
  private readonly stopFollowing: () => void;
  /** Once the file is read. */
  readonly loaded: Promise<void>;

  constructor(
    private readonly options: {
      dir: string;
      pairing: Pick<BrowserPairing, "holds" | "subscribe" | "loaded">;
      now: () => number;
      changed: () => void;
      onProblem: (text: string) => void;
      /** A development run's own push service (`StandIns.browserPushService`). */
      standIn?: string;
      /** This computer's own identity, which a new network or name leaves alone; null where none is read. */
      computer: string | null;
    },
  ) {
    this.home = {
      folder: canonicalPath(options.dir),
      computer: options.computer ?? "unnamed",
    };
    this.loaded = this.load();
    this.writing = this.loaded;
    this.stopFollowing = options.pairing.subscribe(() => this.dropRemoved());
  }

  private async load(): Promise<void> {
    let text: string | null = null;
    try {
      text = await readFile(join(this.options.dir, PUSH_FILE), "utf8");
    } catch {
      // None was kept yet.
    }
    if (text !== null)
      try {
        const kept = fileSchema.parse(JSON.parse(text));
        if (kept.home.folder === this.home.folder && kept.home.computer === this.home.computer) {
          this.keys = kept.keys;
          this.browsers = new Map(Object.entries(kept.browsers));
        }
      } catch (error) {
        // Read as none: each browser subscribes again when its page next connects.
        // i18n-exempt: the home's log line, which only a developer reads
        this.options.onProblem(`the push record could not be read: ${(error as Error).name}`);
      }
    // The list of browsers is read beside this one; before it is in, every browser reads as removed.
    await this.options.pairing.loaded;
    this.ready = true;
    this.dropRemoved();
    if (this.browsers.size > 0) this.options.changed();
  }

  /** This computer's public key, made and saved the first time a browser asks. */
  async publicKey(): Promise<string> {
    await this.loaded;
    if (!this.keys) {
      this.keys = newVapidKeys();
      this.save();
      await this.writing;
    }
    return this.keys.publicKey;
  }

  vapidKeys(): VapidKeys | null {
    return this.keys;
  }

  /** A browser hands its subscription, or null when it has none. */
  async set(
    browserId: string,
    subscription: BrowserPushSubscription | null,
  ): Promise<BrowserPushAnswer> {
    await this.loaded;
    const before = this.browsers.get(browserId);
    // Refused or handed none, the browser no longer holds the one kept before.
    const refused = (why: "off" | "service"): BrowserPushAnswer => {
      if (this.browsers.delete(browserId)) this.saved();
      return { kept: false, why };
    };
    if (!subscription || !this.options.pairing.holds(browserId)) return refused("off");
    const known = pushServiceOf(subscription.endpoint, this.options.standIn);
    if (!known || !sealsFor(subscription)) return refused("service");
    if (!this.keys || this.gone.get(browserId) === subscription.endpoint)
      return { kept: false, why: "gone" };
    const same =
      before?.endpoint === subscription.endpoint &&
      before.p256dh === subscription.p256dh &&
      before.auth === subscription.auth;
    if (!same) {
      const { shownAt } = before ?? {};
      this.browsers.set(browserId, {
        ...subscription,
        ...(shownAt !== undefined ? { shownAt } : {}),
      });
      this.saved();
    }
    return { kept: true };
  }

  /** Each browser a card goes to now. */
  targets(): BrowserPushTarget[] {
    return [...this.browsers.keys()].flatMap((browserId) => {
      const subscription = this.subscriptionOf(browserId);
      return subscription ? [{ browserId, subscription }] : [];
    });
  }

  /** A browser's subscription, or null once it left the list or ended it. */
  subscriptionOf(browserId: string): BrowserPushSubscription | null {
    const kept = this.options.pairing.holds(browserId) ? this.browsers.get(browserId) : undefined;
    if (!kept || !this.keys) return null;
    const { endpoint, p256dh, auth } = kept;
    return { endpoint, p256dh, auth };
  }

  /** The browser's push service said this endpoint is gone. */
  forget(browserId: string, endpoint: string): void {
    this.gone.set(browserId, endpoint);
    if (this.browsers.get(browserId)?.endpoint !== endpoint) return;
    this.browsers.delete(browserId);
    this.saved();
  }

  /** The browser says it showed a push: taken only with that push's own receipt. */
  noteShown({ browserId, sentAt, receipt, shownAt }: BrowserPushShown): boolean {
    const kept = this.options.pairing.holds(browserId) ? this.browsers.get(browserId) : undefined;
    if (!kept) return false;
    const owed = Buffer.from(shownReceipt(kept.auth, sentAt));
    const said = Buffer.from(receipt);
    if (owed.length !== said.length || !timingSafeEqual(owed, said)) return false;
    // Another device's clock: never before the push went, nor after it is said.
    const at = Math.min(Math.max(shownAt, sentAt), this.options.now());
    if (kept.shownAt === undefined || at > kept.shownAt) {
      this.browsers.set(browserId, { ...kept, shownAt: at });
      this.saved();
    }
    return true;
  }

  notificationsOf(browserId: string): BrowserNotifications {
    const kept = this.browsers.get(browserId);
    return {
      on: this.subscriptionOf(browserId) !== null,
      ...(kept?.shownAt !== undefined ? { shownAt: kept.shownAt } : {}),
    };
  }

  /** Once every write asked so far is on disk. */
  written(): Promise<void> {
    return this.writing;
  }

  close(): void {
    this.stopFollowing();
  }

  private dropRemoved(): void {
    if (!this.ready) return;
    let dropped = false;
    for (const browserId of [...this.browsers.keys()])
      if (!this.options.pairing.holds(browserId)) {
        this.browsers.delete(browserId);
        this.gone.delete(browserId);
        dropped = true;
      }
    if (dropped) this.save();
  }

  private saved(): void {
    this.save();
    this.options.changed();
  }

  private save(): void {
    this.writing = this.writing.then(async () => {
      if (!this.keys) return;
      const text = JSON.stringify({
        version: 1,
        home: this.home,
        keys: this.keys,
        browsers: Object.fromEntries(this.browsers),
      } satisfies z.infer<typeof fileSchema>);
      try {
        await mkdir(this.options.dir, { recursive: true, mode: 0o700 });
        await chmod(this.options.dir, 0o700);
        await writePrivateFile(join(this.options.dir, PUSH_FILE), `${text}\n`);
      } catch (error) {
        // i18n-exempt: the home's log line, which only a developer reads
        this.options.onProblem(`the push record could not be saved: ${(error as Error).message}`);
      }
    });
  }
}
