import { z } from "zod";

/**
 * The page's side of the share service (docs/share-service.md in the service's own repository; docs/card-links.md
 * here): one read of the sealed card, one live connection for votes and notes, and Report. Every answer is a
 * stranger's input to the page: each is checked against its shape before anything reads it.
 */

/** Why a card cannot be shown, as the service answers it. */
export type CardGone = "ended" | "paused" | "unavailable";

export type CardRead = { sealed: Uint8Array; version: number } | { gone: CardGone };

/**
 * Reads the sealed card. `base` is the service's address, the page's own in production. `firstOpen` says this browser
 * kept no key for the link: the read then carries `Share-First-Open: 1`, which the service counts as one viewer
 * (docs/card-links.md, "What is counted"), and no other read carries the header.
 */
export async function readCard(base: string, id: string, firstOpen: boolean): Promise<CardRead> {
  let answer: Response;
  let sealed: Uint8Array;
  try {
    answer = await fetch(`${base}/v1/links/${encodeURIComponent(id)}/card`, {
      cache: "no-store",
      credentials: "omit",
      ...(firstOpen ? { headers: { "Share-First-Open": "1" } } : {}),
    });
    if (answer.status === 404 || answer.status === 410) return { gone: "ended" };
    if (answer.status === 423) return { gone: "paused" };
    if (!answer.ok) return { gone: "unavailable" };
    sealed = new Uint8Array(await answer.arrayBuffer());
  } catch {
    return { gone: "unavailable" };
  }
  const version = Number(answer.headers.get("Share-Version"));
  if (!Number.isInteger(version) || version < 1 || sealed.length === 0)
    return { gone: "unavailable" };
  return { sealed, version };
}

export const REPORT_REASONS = [
  "scam",
  "malware",
  "harmful",
  "copyright",
  "private",
  "other",
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number];

/**
 * Sends a report; true once the service took it. It carries the link's own key, so the person who judges it can open
 * the page (docs/share-service.md, "Report").
 */
export async function report(
  base: string,
  id: string,
  linkKey: string,
  reason: ReportReason,
  turnstile: string,
): Promise<boolean> {
  try {
    const answer = await fetch(`${base}/v1/links/${encodeURIComponent(id)}/report`, {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: linkKey, reason, turnstile }),
    });
    return answer.status === 202;
  } catch {
    return false;
  }
}

/**
 * The longest live message the page reads, in characters: the service's welcome at its largest, 500 notes each sealed
 * in at most 12,288 characters, with room for votes on 200 questions and the decision.
 */
const LIVE_MESSAGE_CHARS = 500 * 12_288 + 2 * 1024 * 1024;

const digest = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const sealedText = z.string().min(1).max(16_384);
const noteId = z.string().min(1).max(64);
/** A guest's number on the link; the author's own notes carry 0. */
const guest = z.number().int().nonnegative().max(1_000_000);

/**
 * One question's votes as this browser may see them (the captain's answer "after" to question 3): how many until it
 * voted on the question, then how they split and its own option.
 */
const tallySchema = z.union([
  z.strictObject({ q: digest, total: z.number().int().nonnegative() }),
  z.strictObject({
    q: digest,
    counts: z.record(digest, z.number().int().nonnegative()),
    mine: digest.optional(),
  }),
]);
export type Tally = z.infer<typeof tallySchema>;

const liveNoteSchema = z.strictObject({
  id: noteId,
  guest,
  sealed: sealedText,
  at: z.number().int().nonnegative(),
  parent: noteId.optional(),
  /** This browser wrote it, so it may take it back. */
  mine: z.literal(true).optional(),
});
export type LiveNote = z.infer<typeof liveNoteSchema>;

/** What the live connection tells the page. Anything else is dropped. */
export const liveMessageSchema = z.union([
  z.strictObject({
    t: z.literal("welcome"),
    guest: guest.optional(),
    verified: z.boolean().optional(),
    version: z.number().int().positive(),
    // Sent by the service and not drawn: the page shows no end date.
    expires: z.number().nonnegative().optional(),
    closed: z.boolean().optional(),
    decision: sealedText.optional(),
    votes: z.array(tallySchema).max(1_000),
    notes: z.array(liveNoteSchema).max(5_000),
  }),
  z.strictObject({ t: z.literal("votes"), q: digest, total: z.number().int().nonnegative() }),
  z.strictObject({
    t: z.literal("votes"),
    q: digest,
    counts: z.record(digest, z.number().int().nonnegative()),
    mine: digest.optional(),
  }),
  z.strictObject({ t: z.literal("note"), note: liveNoteSchema }),
  z.strictObject({ t: z.literal("unnote"), id: noteId }),
  z.strictObject({ t: z.literal("version"), version: z.number().int().positive() }),
  z.strictObject({ t: z.literal("closed"), decision: sealedText.optional() }),
  z.strictObject({ t: z.literal("paused") }),
  z.strictObject({ t: z.literal("verified"), guest: guest.optional() }),
  z.strictObject({
    t: z.literal("error"),
    error: z.string().max(64),
    for: z.string().max(32).optional(),
  }),
]);
export type LiveMessage = z.infer<typeof liveMessageSchema>;

/** What the page may send. */
export type LiveSend =
  | { t: "hello"; viewer: string }
  | { t: "verify"; token: string }
  | { t: "vote"; q: string; o: string }
  | { t: "unvote"; q: string }
  | { t: "note"; sealed: string; parent?: string }
  | { t: "unnote"; id: string };

/** Why the service closed the connection, by its close code. */
export type LiveEnd =
  | "ended"
  | "paused"
  | "busy"
  | "too-fast"
  | "idle"
  | "day"
  | "refused"
  | "lost";

export function liveEnd(code: number): LiveEnd {
  switch (code) {
    case 4000:
      return "ended";
    case 4001:
      return "paused";
    case 4004:
      return "busy";
    case 4005:
      return "too-fast";
    case 4006:
      return "idle";
    case 4007:
      return "day";
    case 4008:
      return "refused";
    default:
      return "lost";
  }
}

/** The address the live connection opens at, from the service's address. */
export function liveAddress(base: string, id: string): string {
  const url = new URL(`${base}/v1/links/${encodeURIComponent(id)}/live`);
  url.protocol = url.protocol === "http:" ? "ws:" : "wss:";
  return url.toString();
}

/**
 * The keep-alive: the service's runtime answers this bare text with the bare text `pong` without waking the link, so it
 * is never billed or counted. Any other text is a message: a JSON ping is refused as `bad-message`, and the service
 * closes a socket on its eleventh refused message (docs/share-service.md in the service's own repository, "GET
 * /v1/links/:id/live").
 */
const KEEP_ALIVE = "ping";

/**
 * One live connection: it says hello, hands each checked message to `heard`, sends the keep-alive while open so the
 * service keeps it, and reports how it ended once. It never reconnects on its own: the page decides, since an ended
 * link must not try. The service's `pong` is not JSON, so it is dropped with anything else the page cannot read.
 */
export class Live {
  private socket: WebSocket;
  private ping: ReturnType<typeof setInterval> | undefined;
  private ended = false;

  constructor(
    address: string,
    viewer: string,
    heard: (message: LiveMessage) => void,
    private readonly gone: (end: LiveEnd) => void,
  ) {
    this.socket = new WebSocket(address);
    this.socket.addEventListener("open", () => {
      this.send({ t: "hello", viewer });
      // The service drops a connection that says nothing for a while; a ping each 30 s keeps an open page counted.
      this.ping = setInterval(() => {
        if (this.socket.readyState === WebSocket.OPEN) this.socket.send(KEEP_ALIVE);
      }, 30_000);
    });
    this.socket.addEventListener("message", (event) => {
      if (typeof event.data !== "string" || event.data.length > LIVE_MESSAGE_CHARS) return;
      let value: unknown;
      try {
        value = JSON.parse(event.data);
      } catch {
        return;
      }
      const parsed = liveMessageSchema.safeParse(value);
      if (parsed.success) heard(parsed.data);
    });
    this.socket.addEventListener("close", (event) => this.end(liveEnd(event.code)));
    this.socket.addEventListener("error", () => this.end("lost"));
  }

  send(message: LiveSend): boolean {
    if (this.socket.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(message));
    return true;
  }

  close(): void {
    this.ended = true;
    clearInterval(this.ping);
    this.socket.close(1000);
  }

  private end(end: LiveEnd): void {
    clearInterval(this.ping);
    if (this.ended) return;
    this.ended = true;
    this.gone(end);
  }
}
