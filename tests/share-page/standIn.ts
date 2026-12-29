import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { type WebSocket, WebSocketServer } from "ws";
import { CARD_LINK_ALLOWANCE } from "../../src/shared/cardLinks";

/**
 * A stand-in for the share service (the infinitary-infra repository's `docs/share-service.md` is the contract it
 * follows), for the page's browser tests on computers that cannot run the service itself: GitHub's runners cannot
 * reach that private repository. It keeps links in memory and answers the routes the page and an author's app use,
 * with the service's own rules for what a viewer sees: a question's split only once that browser voted on it, a vote
 * or note only after the bot check, flat replies, a link's version and its end. It keeps the live connection's rules
 * a page's own mistakes meet: the bare text `ping` answered with `pong` and never counted, any other message not on
 * the service's list refused, and a socket closed on its eleventh refused message. `openLinks` is what a new link's
 * answer says of the sharer's open links; the stand-in itself never counts them. What it leaves out - the other
 * limits, the ledger, fingerprints, reports pausing a link after three networks - the service's own tests own; `pause`
 * stands in for that last one. The same page tests run against the service itself through `SHARE_SERVICE`
 * (docs/card-links.md, "Testing the page").
 */

/** The token the stand-in bot check hands out and the stand-in service takes. */
export const STAND_IN_TURNSTILE_TOKEN = "stand-in-person";

/** The stand-in bot check: what Turnstile's script offers the page, passing at once. */
export const STAND_IN_TURNSTILE_SCRIPT = `window.turnstile = {
  render: function (el, options) { setTimeout(function () { options.callback(${JSON.stringify(STAND_IN_TURNSTILE_TOKEN)}); }, 50); return "w"; },
  remove: function () {}
};`;

const id = (bytes: number) => randomBytes(bytes).toString("base64url");

/** The messages a page or an author may send, as the service's own list has them. */
const MESSAGES = new Set(["hello", "verify", "vote", "unvote", "note", "unnote"]);

/** Refused messages a socket may have; the service closes it on the next (its `refusals` limit). */
const REFUSALS = 10;

type Person = { viewer: string; guest: number; verified: boolean };
type Vote = { viewer: string; q: string; o: string };
type Note = {
  id: string;
  guest: number;
  writer: string;
  sealed: string;
  at: number;
  parent?: string;
};
type Link = {
  owner: string;
  card: Buffer;
  version: number;
  expires: number;
  closed: boolean;
  decision?: string;
  paused: boolean;
  people: Map<string, Person>;
  votes: Map<string, Vote>;
  notes: Map<string, Note>;
  sockets: Set<WebSocket>;
  /** The link's own preview as it came, sealed under the code in the link's address. */
  preview?: Buffer;
};

type Who = { owner?: true; viewer?: string };

export class ShareStandIn {
  private readonly links = new Map<string, Link>();
  private readonly server = new WebSocketServer({ noServer: true });
  private readonly who = new WeakMap<WebSocket, Who>();
  private readonly refused = new WeakMap<WebSocket, number>();
  /**
   * The open links a sharer may have, said with each new link, or null for no count. Unset leaves the field out, as a
   * service from before it does.
   */
  openLinks: number | null | undefined;
  /** Whether links may take a preview of their own; false reads as a service that ships them closed. */
  previews = false;
  /** Answers every preview put or taken away with this status instead, as a failing service would. */
  previewFails: number | undefined;
  /** Every report the page sent, for the tests to read. */
  readonly reports: { id: string; key: string; reason: string }[] = [];

  /** Answers a request when it is one of the service's; false when it is not. */
  handle(request: IncomingMessage, response: ServerResponse): boolean {
    const url = new URL(request.url ?? "/", "http://stand-in");
    const parts = url.pathname.split("/").filter(Boolean);
    if (parts[0] !== "v1") return false;
    void this.route(request, response, parts.slice(1)).catch(() =>
      send(response, 500, { error: "stand-in" }),
    );
    return true;
  }

  /** Takes a WebSocket upgrade when it is a link's live connection; false when it is not. */
  upgrade(request: IncomingMessage, socket: Duplex, head: Buffer): boolean {
    const match = /^\/v1\/links\/([A-Za-z0-9_-]{22})\/live$/.exec(
      new URL(request.url ?? "/", "http://stand-in").pathname,
    );
    const link = match?.[1] ? this.links.get(match[1]) : undefined;
    if (!match?.[1]) return false;
    if (!link) {
      socket.end("HTTP/1.1 404 Not Found\r\n\r\n");
      return true;
    }
    if (link.paused) {
      socket.end("HTTP/1.1 423 Locked\r\n\r\n");
      return true;
    }
    this.server.handleUpgrade(request, socket, head, (ws) => this.join(link, ws));
    return true;
  }

  /** The sealed preview a link holds now, for the tests to open with the code in its address. */
  previewOf(linkId: string): Buffer | undefined {
    return this.links.get(linkId)?.preview;
  }

  /** Pauses a link as three reports from three networks would. */
  pause(linkId: string): void {
    const link = this.links.get(linkId);
    if (!link) return;
    link.paused = true;
    for (const ws of link.sockets) if (!this.who.get(ws)?.owner) ws.close(4001, "paused");
  }

  private async route(
    request: IncomingMessage,
    response: ServerResponse,
    parts: string[],
  ): Promise<void> {
    const method = request.method ?? "GET";
    if (parts[0] === "status")
      return send(response, 200, { open: true, stable: true, previews: this.previews });
    if (parts[0] !== "links") return send(response, 404, { error: "not-found" });
    if (parts.length === 1 && method === "POST") {
      const card = await body(request);
      const linkId = id(16);
      const owner = id(32);
      // As the service does: the days asked for, at most its plan's, which are also a link's days when none are asked.
      const asked = Number(request.headers["share-days"] ?? CARD_LINK_ALLOWANCE.days);
      const expires = Date.now() + Math.min(asked, CARD_LINK_ALLOWANCE.days) * 86_400_000;
      this.links.set(linkId, {
        owner,
        card,
        version: 1,
        expires,
        closed: false,
        paused: false,
        people: new Map(),
        votes: new Map(),
        notes: new Map(),
        sockets: new Set(),
      });
      return send(response, 201, { id: linkId, owner, expires, openLinks: this.openLinks });
    }
    const linkId = parts[1] ?? "";
    const link = this.links.get(linkId);
    const rest = parts.slice(2);
    if (!link) return send(response, 404, { error: "gone" });
    if (method === "GET" && rest[0] === "card") {
      if (link.paused) return send(response, 423, { error: "paused" });
      response.writeHead(200, {
        "Content-Type": "application/octet-stream",
        "Cache-Control": "no-store",
        "Share-Version": String(link.version),
        "Share-Expires": String(link.expires),
      });
      response.end(link.card);
      return;
    }
    if (method === "POST" && rest[0] === "report") {
      const sent = JSON.parse((await body(request)).toString("utf8")) as {
        key: string;
        reason: string;
        turnstile: string;
      };
      if (sent.turnstile !== STAND_IN_TURNSTILE_TOKEN)
        return send(response, 403, { error: "verify-failed" });
      this.reports.push({ id: linkId, key: sent.key, reason: sent.reason });
      return send(response, 202, { paused: false });
    }
    if (request.headers.authorization !== `Bearer ${link.owner}`)
      return send(response, 403, { error: "not-owner" });
    if (method === "PUT" && rest[0] === "card") {
      link.card = await body(request);
      link.version += 1;
      this.broadcast(link, () => ({ t: "version", version: link.version }));
      return send(response, 200, { version: link.version });
    }
    if (rest[0] === "preview" && (method === "PUT" || method === "DELETE")) {
      const sealed = method === "PUT" ? await body(request) : undefined;
      if (this.previewFails) return send(response, this.previewFails, { error: "unavailable" });
      if (!sealed) delete link.preview;
      else if (!this.previews) return send(response, 503, { error: "previews-closed" });
      else if (sealed.length > 315_422) return send(response, 413, { error: "preview-too-large" });
      else if (sealed[0] === 0xff && sealed[1] === 0xd8)
        return send(response, 400, { error: "not-sealed" });
      else link.preview = sealed;
      return send(response, 204);
    }
    if (method === "POST" && rest[0] === "decide") {
      const sent = (await body(request)).toString("utf8");
      const decision = sent ? (JSON.parse(sent) as { decision?: string }).decision : undefined;
      link.closed = true;
      if (decision) link.decision = decision;
      this.broadcast(link, () => ({ t: "closed", ...(decision ? { decision } : {}) }));
      return send(response, 204);
    }
    // The owner's read of everything that came in, and the owner's Remove (the service's contract, "The owner").
    if (method === "GET" && rest[0] === "items") {
      const guestOf = (viewer: string) => link.people.get(viewer)?.guest ?? 0;
      return send(response, 200, {
        version: link.version,
        expires: link.expires,
        closed: link.closed,
        paused: link.paused,
        people: link.people.size,
        votes: [...link.votes.values()].map((vote) => ({
          q: vote.q,
          o: vote.o,
          guest: guestOf(vote.viewer),
        })),
        notes: [...link.notes.values()].map(({ writer: _writer, ...note }) => note),
      });
    }
    if (method === "DELETE" && rest[0] === "notes" && rest[1]) {
      const note = link.notes.get(rest[1]);
      if (!note) return send(response, 404, { error: "not-found" });
      const gone = [
        note.id,
        ...[...link.notes.values()].filter((n) => n.parent === note.id).map((n) => n.id),
      ];
      for (const n of gone) link.notes.delete(n);
      for (const n of gone) this.broadcast(link, () => ({ t: "unnote", id: n }));
      return send(response, 204);
    }
    if (method === "DELETE" && rest.length === 0) {
      this.links.delete(linkId);
      for (const ws of link.sockets) ws.close(4000, "ended");
      return send(response, 204);
    }
    return send(response, 404, { error: "not-found" });
  }

  private join(link: Link, ws: WebSocket): void {
    link.sockets.add(ws);
    ws.on("close", () => link.sockets.delete(ws));
    ws.on("message", (data, binary) => {
      // The service's runtime answers this itself, without waking the link or counting it as a message.
      if (!binary && String(data) === "ping") return ws.send("pong");
      let message: Record<string, unknown>;
      try {
        message = JSON.parse(String(data)) as Record<string, unknown>;
      } catch {
        return this.send(ws, { t: "error", error: "bad-message" });
      }
      this.heard(link, ws, message);
    });
  }

  // Each refusal returns as it sends, as the service's handler does.
  private heard(link: Link, ws: WebSocket, message: Record<string, unknown>) {
    const who = this.who.get(ws);
    if (!MESSAGES.has(String(message.t)))
      return this.send(ws, { t: "error", error: "bad-message" });
    if (message.t === "hello") {
      if (who) return this.send(ws, { t: "error", error: "already-introduced", for: "hello" });
      if (typeof message.owner === "string") {
        if (message.owner !== link.owner) return ws.close(4003, "bad owner");
        this.who.set(ws, { owner: true });
      } else if (typeof message.viewer === "string" && /^[A-Za-z0-9_-]{43}$/.test(message.viewer)) {
        this.who.set(ws, { viewer: message.viewer });
      } else return this.send(ws, { t: "error", error: "bad-message" });
      return this.welcome(link, ws);
    }
    if (!who) return this.send(ws, { t: "error", error: "hello-first", for: String(message.t) });
    const person = who.viewer ? link.people.get(who.viewer) : undefined;
    if (message.t === "verify") {
      if (who.owner) return this.send(ws, { t: "verified" });
      if (message.token !== STAND_IN_TURNSTILE_TOKEN)
        return this.send(ws, { t: "error", error: "verify-failed", for: "verify" });
      const viewer = who.viewer ?? "";
      const verified = person ?? { viewer, guest: link.people.size + 1, verified: true };
      verified.verified = true;
      link.people.set(viewer, verified);
      return this.send(ws, { t: "verified", guest: verified.guest });
    }
    if (!who.owner && !person?.verified)
      return this.send(ws, { t: "error", error: "verify-first", for: String(message.t) });
    if (message.t === "vote" || message.t === "unvote") {
      if (who.owner)
        return this.send(ws, { t: "error", error: "owner-cannot-vote", for: message.t });
      if (link.closed) return this.send(ws, { t: "error", error: "voting-closed", for: message.t });
      const q = String(message.q);
      const key = `${q}:${who.viewer}`;
      if (message.t === "vote")
        link.votes.set(key, { viewer: who.viewer ?? "", q, o: String(message.o) });
      else link.votes.delete(key);
      return this.broadcast(link, (role) => ({ t: "votes", ...this.view(link, role, q) }));
    }
    if (message.t === "note") {
      const parent =
        typeof message.parent === "string" ? link.notes.get(message.parent) : undefined;
      if (message.parent !== undefined && (!parent || parent.parent))
        return this.send(ws, { t: "error", error: "no-parent", for: "note" });
      const note: Note = {
        id: id(12),
        guest: who.owner ? 0 : (person?.guest ?? 0),
        writer: who.owner ? "owner" : (who.viewer ?? ""),
        sealed: String(message.sealed),
        at: Date.now(),
        ...(parent ? { parent: parent.id } : {}),
      };
      link.notes.set(note.id, note);
      return this.broadcast(link, (role) => ({ t: "note", note: publicNote(note, role) }));
    }
    if (message.t === "unnote") {
      const note = link.notes.get(String(message.id));
      if (!note || (!who.owner && note.writer !== who.viewer))
        return this.send(ws, { t: "error", error: "not-yours", for: "unnote" });
      const gone = [
        note.id,
        ...[...link.notes.values()].filter((n) => n.parent === note.id).map((n) => n.id),
      ];
      for (const n of gone) link.notes.delete(n);
      for (const n of gone) this.broadcast(link, () => ({ t: "unnote", id: n }));
    }
  }

  /** The service's rule for question 3, "after": the split only once this browser voted on the question. */
  private view(link: Link, who: Who, q: string): Record<string, unknown> {
    const of = [...link.votes.values()].filter((vote) => vote.q === q);
    const mine = of.find((vote) => vote.viewer === who.viewer)?.o;
    if (!who.owner && !mine) return { q, total: of.length };
    const counts: Record<string, number> = {};
    for (const vote of of) counts[vote.o] = (counts[vote.o] ?? 0) + 1;
    return { q, counts, ...(mine ? { mine } : {}) };
  }

  private welcome(link: Link, ws: WebSocket): void {
    const who = this.who.get(ws) ?? {};
    const person = who.viewer ? link.people.get(who.viewer) : undefined;
    const questions = [...new Set([...link.votes.values()].map((vote) => vote.q))];
    this.send(ws, {
      t: "welcome",
      ...(who.owner
        ? { owner: true }
        : { ...(person ? { guest: person.guest } : {}), verified: person?.verified === true }),
      version: link.version,
      expires: link.expires,
      closed: link.closed,
      ...(link.decision ? { decision: link.decision } : {}),
      votes: questions.map((q) => this.view(link, who, q)),
      notes: [...link.notes.values()].map((note) => publicNote(note, who)),
    });
  }

  private broadcast(link: Link, message: (who: Who) => Record<string, unknown>): void {
    for (const ws of link.sockets) {
      const who = this.who.get(ws);
      if (who) this.send(ws, message(who));
    }
  }

  /** A refusal past the socket's last closes it instead of answering, as the service's does. */
  private send(ws: WebSocket, message: Record<string, unknown>): void {
    if (message.t === "error") {
      const refused = (this.refused.get(ws) ?? 0) + 1;
      if (refused > REFUSALS) {
        ws.close(4008, "refused-messages");
        return;
      }
      this.refused.set(ws, refused);
    }
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
  }
}

function publicNote(note: Note, who: Who): Record<string, unknown> {
  const { writer, ...rest } = note;
  return {
    ...rest,
    ...((who.owner ? writer === "owner" : writer === who.viewer) ? { mine: true } : {}),
  };
}

function send(response: ServerResponse, status: number, value?: unknown): void {
  response.writeHead(
    status,
    value === undefined ? {} : { "Content-Type": "application/json", "Cache-Control": "no-store" },
  );
  response.end(value === undefined ? undefined : JSON.stringify(value));
}

async function body(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}
