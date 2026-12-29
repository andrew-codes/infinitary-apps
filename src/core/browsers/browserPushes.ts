import { type BrowserPushCard, pushServiceOf } from "@shared/browserPush";
import type { Card } from "@shared/cards";
import { cutText } from "@shared/textCut";
import type { CardNotice } from "../notifications";
import { withdrawable } from "../phonePush";
import type { BrowserPushRecords, BrowserPushTarget } from "./browserPushRecords";
import {
  PUSH_PLAIN_LIMIT,
  pushTopic,
  sealWebPush,
  shownReceipt,
  vapidAuthorization,
} from "./webPush";

/** Who a push service may contact about these pushes: the product's site, never the person (RFC 8292, section 2.1). */
const SUBJECT = "https://getinfinitary.com";

/** How long a service keeps a card for a browser that is off, in seconds. */
const TTL_SECONDS = 86_400;

/** How long one post may take. */
const POST_TIMEOUT_MS = 10_000;

/** How long one signed statement lasts, and how long it is used again: Apple refuses one signed anew too often. */
const STATEMENT_MS = 12 * 3_600_000;
const STATEMENT_REUSE_MS = 6 * 3_600_000;

/** How long a service that asked for a pause gets when it names no time. */
const PAUSE_MS = 60_000;

/** The answers that ask for a later try; Edge's service says 406 for one that sends too much. */
const LATER: ReadonlySet<number> = new Set([406, 429, 500, 502, 503, 504]);
/** The answers that say a subscription ended (RFC 8030, section 7.3). */
const GONE: ReadonlySet<number> = new Set([404, 410]);

/** A title longer than this is cut, as a phone's is. */
const TITLE_CUT = 200;

/**
 * Sends each card to the paired browsers that asked (docs/browser-door.md,
 * "Notifications"): sealed to that browser, straight to its own push service,
 * with no relay. The service reads the computer's public key, when a push
 * came and about how long it is, never a word of it.
 *
 * Every try reads the record again as it posts, with nothing awaited between,
 * so a browser removed while a card waited is posted nothing.
 */
export class BrowserPushes {
  private readonly inFlight = new Set<Promise<void>>();
  /** Until when each service asked for no more pushes. */
  private readonly pauses = new Map<string, number>();
  private readonly statements = new Map<string, { key: string; text: string; madeAt: number }>();
  /** The newest cards broadcast, which a later try reads: a card seen meanwhile notifies no one. */
  private cards = new Map<string, Card>();
  private closed = false;

  constructor(
    private readonly options: {
      records: Pick<BrowserPushRecords, "targets" | "subscriptionOf" | "vapidKeys" | "forget">;
      /** Whether this browser may read the first mate's cards now: the organization's policy and the yes at home. */
      allowed: (browserId: string) => boolean;
      /** Ends a post under way when the organization turns browsers off. */
      signal?: () => AbortSignal;
      now?: () => number;
      fetch?: typeof fetch;
      later?: (run: () => void, ms: number) => void;
      standIn?: string;
      onProblem: (text: string) => void;
    },
  ) {}

  /** Whether any browser takes notifications now. */
  any(): boolean {
    return this.options.records.targets().some(({ browserId }) => this.options.allowed(browserId));
  }

  observe(cards: readonly Card[]): void {
    this.cards = new Map(cards.map((card) => [card.id, card]));
  }

  send(notice: CardNotice): void {
    for (const { browserId } of this.options.records.targets())
      this.attempt(browserId, notice, true);
  }

  /** Once every post under way has answered. */
  async settled(): Promise<void> {
    while (this.inFlight.size > 0) await Promise.all(this.inFlight);
  }

  close(): void {
    this.closed = true;
  }

  private attempt(browserId: string, notice: CardNotice, again: boolean): void {
    if (this.closed || !this.options.allowed(browserId)) return;
    const subscription = this.options.records.subscriptionOf(browserId);
    if (!subscription) return;
    const service = pushServiceOf(subscription.endpoint, this.options.standIn);
    if (!service) return;
    const wait = (this.pauses.get(service) ?? 0) - this.now();
    // Another push's answer can move the pause on while this one waits, so waiting spends no try.
    if (wait > 0) {
      this.tryLater(browserId, notice, wait, again);
      return;
    }
    const post = this.post({ browserId, subscription }, service, notice, again).catch((error) =>
      // i18n-exempt: the home's log line, which only a developer reads
      this.options.onProblem(`a push failed: ${(error as Error).name}`),
    );
    this.inFlight.add(post);
    void post.finally(() => this.inFlight.delete(post));
  }

  private async post(
    { browserId, subscription }: BrowserPushTarget,
    service: string,
    notice: CardNotice,
    again: boolean,
  ): Promise<void> {
    const authorization = this.authorization(service);
    if (!authorization) return;
    const { auth, endpoint } = subscription;
    const body = sealWebPush(plainOf(notice, this.now(), auth), subscription);
    const timeout = AbortSignal.timeout(POST_TIMEOUT_MS);
    const policy = this.options.signal?.();
    let status: number;
    let retryAfter: string | null = null;
    try {
      const response = await (this.options.fetch ?? fetch)(endpoint, {
        method: "POST",
        headers: {
          Authorization: authorization,
          "Content-Type": "application/octet-stream",
          "Content-Encoding": "aes128gcm",
          TTL: String(TTL_SECONDS),
          Urgency: "high",
          Topic: pushTopic(auth, notice.cardId),
        },
        body: new Uint8Array(body),
        // A service that sends the post elsewhere would name an address no rule here read.
        redirect: "error",
        signal: policy ? AbortSignal.any([timeout, policy]) : timeout,
      });
      status = response.status;
      retryAfter = response.headers.get("retry-after");
      await response.body?.cancel();
    } catch (error) {
      // i18n-exempt: the home's log line, which only a developer reads
      this.options.onProblem(`${new URL(service).host} was not reached: ${(error as Error).name}`);
      if (again && !policy?.aborted) this.tryLater(browserId, notice, PAUSE_MS, false);
      return;
    }
    if (status >= 200 && status < 300) return;
    if (GONE.has(status)) return this.options.records.forget(browserId, endpoint);
    // i18n-exempt: the home's log line, which only a developer reads
    this.options.onProblem(`${new URL(service).host} answered ${status}`);
    if (!LATER.has(status)) return;
    const pause = pauseOf(retryAfter, this.now());
    this.pauses.set(service, this.now() + pause);
    if (again) this.tryLater(browserId, notice, pause, false);
  }

  /** `again` is whether the try that follows may be told to wait and still go once more. */
  private tryLater(browserId: string, notice: CardNotice, ms: number, again: boolean): void {
    const later =
      this.options.later ??
      ((run, after) => {
        setTimeout(run, after).unref?.();
      });
    later(() => {
      if (!withdrawable(this.cards.get(notice.cardId))) this.attempt(browserId, notice, again);
    }, ms);
  }

  private authorization(service: string): string | null {
    const keys = this.options.records.vapidKeys();
    if (!keys) return null;
    const now = this.now();
    const held = this.statements.get(service);
    if (
      held?.key === keys.publicKey &&
      now - held.madeAt < STATEMENT_REUSE_MS &&
      now >= held.madeAt
    )
      return held.text;
    const about = { service, subject: SUBJECT, expiresAt: now + STATEMENT_MS };
    const text = vapidAuthorization(keys, about);
    this.statements.set(service, { key: keys.publicKey, text, madeAt: now });
    return text;
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }
}

/** The pause a service asked for, in seconds or as a date, and never longer than a card is kept for a browser. */
function pauseOf(retryAfter: string | null, now: number): number {
  const seconds = Number(retryAfter ?? Number.NaN);
  const asked = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter ?? "") - now;
  return Number.isFinite(asked) && asked > 0 ? Math.min(asked, TTL_SECONDS * 1000) : PAUSE_MS;
}

/** A notice as the browser reads it, its body cut further where its characters take more room. */
export function plainOf(notice: CardNotice, sentAt: number, auth: string): Buffer {
  const card = (limit: number): Buffer =>
    Buffer.from(
      JSON.stringify({
        v: 1,
        kind: notice.kind,
        cardId: notice.cardId,
        title: cutText(notice.title, TITLE_CUT),
        body: cutText(notice.body, limit),
        sentAt,
        receipt: shownReceipt(auth, sentAt),
      } satisfies BrowserPushCard),
    );
  let limit = notice.body.length;
  let plain = card(limit);
  while (plain.length > PUSH_PLAIN_LIMIT && limit > 0) {
    limit = Math.floor(limit / 2);
    plain = card(limit);
  }
  return plain;
}
