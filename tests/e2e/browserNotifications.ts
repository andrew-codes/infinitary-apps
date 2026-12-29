import type { BrowserContext, CDPSession, Page, Worker } from "@playwright/test";
import { expect } from "@playwright/test";
import type { BrowserPushSubscription } from "@shared/browserPush";

/**
 * What a journey stands in for in a paired browser's notifications
 * (docs/browser-door.md, "Notifications"). Headless Chromium has no push
 * service, no person to ask and refuses to show any notification, whatever a
 * test grants, so three things are answered here: may this page notify, where
 * is it pushed to, and what the system shows. The page, its worker, the door
 * and the computer's sender are the real ones.
 */

/**
 * Answers this context's pages as a browser whose person has not chosen yet,
 * says yes when the page asks, and subscribes at the stand-in push service.
 */
export async function standInBrowserPush(
  context: BrowserContext,
  subscription: BrowserPushSubscription,
): Promise<void> {
  await context.addInitScript((given) => {
    const CHOSE = "test-notifications-allowed";
    const KEY = "test-push-key";
    Object.defineProperty(Notification, "permission", {
      get: () => (localStorage.getItem(CHOSE) ? "granted" : "default"),
    });
    Notification.requestPermission = async () => {
      localStorage.setItem(CHOSE, "1");
      return "granted";
    };
    const bytes = (text: string) =>
      Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (each) =>
        each.charCodeAt(0),
      ).buffer;
    const held = () => {
      const key = localStorage.getItem(KEY);
      if (!key) return null;
      return {
        endpoint: given.endpoint,
        options: { userVisibleOnly: true, applicationServerKey: bytes(key) },
        getKey: (name: "p256dh" | "auth") => bytes(given[name]),
        unsubscribe: async () => {
          localStorage.removeItem(KEY);
          return true;
        },
      } as unknown as PushSubscription;
    };
    PushManager.prototype.getSubscription = async () => held();
    PushManager.prototype.subscribe = async (options) => {
      localStorage.setItem(KEY, String(options?.applicationServerKey));
      return held() as PushSubscription;
    };
  }, subscription);
}

/** Hands pushes to the page's own worker as the browser does, from a page that is not the first mate's. */
export async function workerPushes(beside: Page, origin: string) {
  const cdp: CDPSession = await beside.context().newCDPSession(beside);
  const registrations = new Map<string, string>();
  cdp.on("ServiceWorker.workerRegistrationUpdated", ({ registrations: updated }) => {
    for (const each of updated)
      if (each.isDeleted) registrations.delete(each.registrationId);
      else registrations.set(each.registrationId, each.scopeURL);
  });
  await cdp.send("ServiceWorker.enable");
  return {
    registrations: () => [...registrations.values()].filter((scope) => scope === `${origin}/`),
    async deliver(plain: unknown): Promise<void> {
      await expect.poll(() => registrations.size).toBe(1);
      const [registrationId = ""] = registrations.keys();
      const data = JSON.stringify(plain);
      await cdp.send("ServiceWorker.deliverPushMessage", { origin, registrationId, data });
    },
  };
}

type Shown = { title: string; body: string; tag: string };
type ShowingWorker = {
  registration: ServiceWorkerRegistration;
  clients: { openWindow(url: string): Promise<unknown> };
  WindowClient: { prototype: { focus(): Promise<unknown> } };
  ExtendableEvent: new (type: string) => Event;
  dispatchEvent(event: Event): boolean;
};

/** Keeps what `worker` shows as a system does: one notification a tag, the newest in its place, until it is closed. */
export function standInShown(worker: Worker): Promise<void> {
  return worker.evaluate(() => {
    const { registration } = globalThis as unknown as ShowingWorker;
    const shown = new Map<string, Notification>();
    registration.showNotification = async (title, options) => {
      const tag = options?.tag ?? "";
      const close = () => shown.delete(tag);
      shown.set(tag, { ...options, title, tag, close } as unknown as Notification);
    };
    registration.getNotifications = async () => [...shown.values()];
  });
}

/** The notifications the browser is showing for the page, as its worker reads them. */
export function shownNotifications(worker: Worker): Promise<Shown[]> {
  return worker.evaluate(async () => {
    const { registration } = globalThis as unknown as ShowingWorker;
    const shown = await registration.getNotifications();
    return shown.map(({ title, body, tag }) => ({ title, body, tag }));
  });
}

/**
 * Presses the notification whose first line names `card`. A browser lets a worker open or
 * raise a tab only inside a real press, which no headless browser has, so the
 * tab the worker asks for is answered back: the address of a new one, or null
 * when it raised an open one.
 */
export function pressNotification(worker: Worker, card: string): Promise<string | null> {
  return worker.evaluate(async (wanted) => {
    const scope = globalThis as unknown as ShowingWorker;
    const pressed = (await scope.registration.getNotifications()).find(
      (each) => each.body.split("\n")[0] === wanted,
    );
    if (!pressed) throw new Error(`no notification names ${wanted}`);
    return await new Promise<string | null>((asked, failed) => {
      scope.clients.openWindow = async (url) => {
        asked(url);
        return null;
      };
      scope.WindowClient.prototype.focus = async function focus() {
        asked(null);
        return this;
      };
      // Only the browser's own event may hold the worker open, so this one hands its work's failure back.
      const waitUntil = (work: Promise<unknown>) => void work.catch(failed);
      scope.dispatchEvent(
        Object.assign(new scope.ExtendableEvent("notificationclick"), {
          notification: pressed,
          waitUntil,
        }),
      );
    });
  }, card);
}
