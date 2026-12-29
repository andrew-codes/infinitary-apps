import {
  BROWSER_PUSH_CARD_QUERY,
  BROWSER_PUSH_WORKER_PATH,
  browserPushAnswerSchema,
  browserPushKeySchema,
  type NotificationsHere,
} from "@shared/browserPush";
import { base64url, forgetShown, keptShown, sayShown } from "./browserKey";

/** How long the page waits for its push service as it forgets this browser. */
const END_WAIT_MS = 2_000;

/** Whether this browser takes pushes at all: an iPhone does only for a page on its Home Screen. */
function supported(): boolean {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

const text = (bytes: ArrayBuffer | null): string => (bytes ? base64url(bytes) : "");

/**
 * The page's side of notifications (docs/browser-door.md, "Notifications"):
 * once the person allowed them, it hands the computer this browser's
 * subscription on every connection, and makes a new one when the computer's
 * key or its push service no longer takes the old.
 */
export class PageNotifications {
  private failed = false;
  /** One change of the subscription at a time, in the order they were asked. */
  private tail: Promise<void> = Promise.resolve();
  private ended = false;

  constructor(private readonly ask: (channel: string, args: unknown[]) => Promise<unknown>) {}

  async state(): Promise<NotificationsHere> {
    if (!supported()) return { state: "unsupported" };
    if (Notification.permission === "denied") return { state: "blocked" };
    if (Notification.permission === "default") return { state: "ask" };
    return { state: this.failed ? "failed" : "on" };
  }

  /** The person's press: the browser asks them, then this page subscribes. */
  async turnOn(): Promise<NotificationsHere> {
    if (!supported()) return this.state();
    // Asked before anything is awaited: Safari takes the question only inside the press itself.
    const permission = await Notification.requestPermission();
    if (permission === "granted") await this.follow();
    return this.state();
  }

  /** A connection is up: the computer hears where this browser stands. */
  connected(): void {
    void this.follow();
    void this.sayOwed();
  }

  /** This browser left the list: its push service and its worker forget the page. */
  async end(): Promise<void> {
    this.ended = true;
    if (!supported()) return;
    const forget = async () => {
      const worker = await navigator.serviceWorker.getRegistration("/");
      await (await worker?.pushManager.getSubscription())?.unsubscribe();
      await worker?.unregister();
      await forgetShown();
    };
    const waited = new Promise<void>((done) => setTimeout(done, END_WAIT_MS));
    await Promise.race([forget().catch(() => undefined), waited]);
  }

  private follow(): Promise<void> {
    this.tail = this.tail.then(async () => {
      if (this.ended) return;
      try {
        if (supported() && Notification.permission === "granted") {
          this.failed = !(await this.subscribe());
        } else {
          await this.ask("inf:browsers:push", [null]);
        }
      } catch {
        // No connection, or a push service that did not answer: the next connection asks again.
        this.failed = supported() && Notification.permission === "granted";
      }
    });
    return this.tail;
  }

  private async subscribe(): Promise<boolean> {
    const { key } = browserPushKeySchema.parse(await this.ask("inf:browsers:push-key", []));
    await navigator.serviceWorker.register(BROWSER_PUSH_WORKER_PATH, {
      scope: "/",
      updateViaCache: "none",
    });
    const { pushManager } = await navigator.serviceWorker.ready;
    let subscription = await pushManager.getSubscription();
    // A subscription is bound to the key it was made with, which a new data folder replaces.
    if (subscription && text(subscription.options.applicationServerKey) !== key) {
      await subscription.unsubscribe();
      subscription = null;
    }
    const made = () => pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const answer = await this.hand(subscription ?? (await made()));
    if (answer.kept) return true;
    await (await pushManager.getSubscription())?.unsubscribe();
    if (answer.why !== "gone") return false;
    return (await this.hand(await made())).kept;
  }

  private async hand(subscription: PushSubscription) {
    const said = {
      endpoint: subscription.endpoint,
      p256dh: text(subscription.getKey("p256dh")),
      auth: text(subscription.getKey("auth")),
    };
    return browserPushAnswerSchema.parse(await this.ask("inf:browsers:push", [said]));
  }

  private async sayOwed(): Promise<void> {
    const owed = await keptShown().catch(() => null);
    if (owed && (await sayShown(owed))) await forgetShown().catch(() => undefined);
  }
}

/** The card a pressed notification opened this tab for, taken off its address. */
export function cardInAddress(): string | null {
  const query = new URLSearchParams(location.search);
  const card = query.get(BROWSER_PUSH_CARD_QUERY);
  if (card === null) return null;
  history.replaceState(null, "", location.pathname);
  return card || null;
}

/** Hears the card a pressed notification asks this open tab for. */
export function onPressedCard(heard: (cardId: string) => void): void {
  if (!("serviceWorker" in navigator)) return;
  navigator.serviceWorker.addEventListener("message", (event: MessageEvent<unknown>) => {
    const { openCard } = (event.data ?? {}) as { openCard?: unknown };
    if (typeof openCard === "string") heard(openCard);
  });
  navigator.serviceWorker.startMessages();
}
