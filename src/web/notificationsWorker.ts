import { BROWSER_PUSH_CARD_QUERY, browserPushCardSchema } from "@shared/browserPush";
import { keepShown, keptKey, sayShown } from "./browserKey";

/**
 * The page's worker (docs/browser-door.md, "Notifications"): it shows each
 * card the computer sent while the page is closed, and opens the card on a
 * press. It answers no request of the page's, so what the page loads never
 * depends on it.
 */

/** What this worker uses of its own scope, which the window's types do not name. */
type WorkerEvent = Event & { waitUntil(work: Promise<unknown>): void };
type PushedEvent = WorkerEvent & { data: { json(): unknown } | null };
type PressedEvent = WorkerEvent & { notification: Notification };
type WorkerScope = {
  addEventListener(type: "install" | "activate", heard: (event: WorkerEvent) => void): void;
  addEventListener(type: "push", heard: (event: PushedEvent) => void): void;
  addEventListener(type: "notificationclick", heard: (event: PressedEvent) => void): void;
  skipWaiting(): Promise<void>;
  registration: ServiceWorkerRegistration;
  clients: {
    claim(): Promise<void>;
    matchAll(options: { type: "window"; includeUncontrolled: boolean }): Promise<PageClient[]>;
    openWindow(url: string): Promise<unknown>;
  };
};
type PageClient = {
  focused: boolean;
  visibilityState: DocumentVisibilityState;
  focus(): Promise<unknown>;
  postMessage(message: unknown): void;
};

const worker = globalThis as unknown as WorkerScope;

/** The square picture a system draws beside a notification. */
const ICON = "/web/icon-192.png";

function cardOf(event: PushedEvent) {
  try {
    const read = browserPushCardSchema.safeParse(event.data?.json());
    return read.success ? read.data : null;
  } catch {
    return null;
  }
}

async function show(event: PushedEvent): Promise<void> {
  const card = cardOf(event);
  if (!card) {
    // Safari ends a subscription whose pushes show nothing, so one that cannot be read still shows.
    await worker.registration.showNotification("Infinitary", { icon: ICON });
    return;
  }
  const options: NotificationOptions & { renotify: boolean } = {
    body: card.body,
    icon: ICON,
    // One notification a card: a reply takes the place of the card's own, and sounds again.
    tag: card.cardId,
    renotify: true,
    dir: "auto",
    data: { cardId: card.cardId },
  };
  await worker.registration.showNotification(card.title, options);
  const key = await keptKey().catch(() => null);
  if (!key) return;
  const { sentAt, receipt } = card;
  const said = { browserId: key.browserId, sentAt, receipt, shownAt: Date.now() };
  // Out of the computer's reach, as a phone away from Tailscale is: the page says it when it next opens.
  if (!(await sayShown(said))) await keepShown(said).catch(() => undefined);
}

async function open(notification: Notification): Promise<void> {
  const cardId = (notification.data as { cardId?: unknown } | null)?.cardId;
  const pages = await worker.clients.matchAll({ type: "window", includeUncontrolled: true });
  const page =
    pages.find((each) => each.focused) ??
    pages.find((each) => each.visibilityState === "visible") ??
    pages[0];
  if (page) {
    try {
      await page.focus();
      if (typeof cardId === "string") page.postMessage({ openCard: cardId });
      return;
    } catch {
      // The browser would not bring that tab forward; a new one opens on the card.
    }
  }
  const query =
    typeof cardId === "string" ? new URLSearchParams({ [BROWSER_PUSH_CARD_QUERY]: cardId }) : "";
  await worker.clients.openWindow(`/${query ? `?${query}` : ""}`);
}

worker.addEventListener("install", (event) => event.waitUntil(worker.skipWaiting()));
worker.addEventListener("activate", (event) => event.waitUntil(worker.clients.claim()));
worker.addEventListener("push", (event) => event.waitUntil(show(event)));
worker.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(open(event.notification));
});
