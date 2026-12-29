import { FRAME_REFUSAL } from "@shared/connection";
import { PROTOCOL_VERSION } from "@shared/protocolVersion";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readStaged, StagedTexts } from "../core/connection/stagedText";
import { DoorLink } from "./doorLink";
import { HomePages } from "./homePages";

/**
 * From the careful review of the browser door (its browser-sign-in-opens-no-page
 * and browser-long-message-drops-link findings): a paired browser opens the pages
 * a computer's window would, and sends a long message in parts as it does.
 */

const MIB = 1024 * 1024;
const SIGN_IN = {
  url: "https://accounts.google.com/o/oauth2/v2/auth?client_id=example",
  id: "return-1",
  port: 51_703,
};

/** The first mate's end of the socket: what the page sent, and what it is told. */
class Socket {
  static readonly OPEN = 1;
  static newest: Socket;
  readonly readyState = Socket.OPEN;
  readonly sent: string[] = [];
  closed = false;
  onopen?: () => void;
  onmessage?: (message: { data: string }) => void;
  onclose?: (closed: { code: number }) => void;
  constructor() {
    Socket.newest = this;
  }
  send(text: string): void {
    this.sent.push(text);
  }
  tell(frame: unknown): void {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
  welcome(seq: number, catchUp: "replay" | "reload", changes: string[] = []): void {
    this.tell({ t: "welcome", epoch: "epoch-1", seq, access: "full", catchUp, changes });
  }
  close(): void {
    this.closed = true;
  }
  dropped(): Promise<{ socket: Socket; cursor: unknown }> {
    this.onclose?.({ code: 1006 });
    return this.next();
  }
  /** The connection the page dials after this one, and the place its hello names. */
  async next(): Promise<{ socket: Socket; cursor: unknown }> {
    await vi.waitFor(() => expect(Socket.newest).not.toBe(this));
    const socket = Socket.newest;
    socket.onopen?.();
    return { socket, cursor: JSON.parse(socket.sent[0] ?? "{}").cursor };
  }
}

let opened: string[];
let blocks: boolean;
let pressed: boolean;

beforeEach(() => {
  opened = [];
  blocks = false;
  pressed = true;
  vi.stubGlobal("WebSocket", Socket);
  vi.stubGlobal("fetch", async () => Response.json({ nonce: "n".repeat(43) }));
  vi.stubGlobal("navigator", {
    userActivation: {
      get isActive() {
        return pressed;
      },
    },
  });
  vi.stubGlobal("window", {
    open: (url: string) => {
      if (blocks) return null;
      opened.push(url);
      return {};
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

async function connected(
  changes: string[] = ["message-picture-sets"],
  onPush: (channel: string, payload: unknown) => void = () => {},
) {
  const keys = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const blocked: string[] = [];
  const pages = new HomePages({ blocked: (url) => blocked.push(url), changed: () => {} });
  const before = Socket.newest;
  const link = new DoorLink({
    facts: {
      scripts: ["/assets/index.js"],
      styles: [],
      origin: "http://localhost:47113",
      protocolVersion: PROTOCOL_VERSION,
      appVersion: "0.8.21",
    },
    key: { browserId: "browser-4b7d1e2a-9c3f-4e6a-8d21-5f0c7b9a3e14", keys },
    onPush: (channel, payload, replayed) => {
      onPush(channel, payload);
      pages.heard(channel, payload, replayed);
    },
    onContact: () => {},
    onDropped: () => {},
    onEnding: () => {},
    onControlOff: () => {},
  });
  link.start();
  await vi.waitFor(() => expect(Socket.newest).not.toBe(before));
  const socket = Socket.newest;
  socket.welcome(7, "reload", changes);
  return { link, socket, pages, blocked };
}

describe("a page the first mate opens, in a paired browser", () => {
  it("opens a sign-in's page in the tab just pressed, and asks for its return until it ends", async () => {
    const { socket, pages } = await connected();
    socket.tell({ t: "push", seq: 8, channel: "inf:app:sign-in-page", payload: SIGN_IN });
    expect(opened).toEqual([SIGN_IN.url]);
    expect(pages.waiting()).toBe("return-1");
    socket.tell({ t: "push", seq: 9, channel: "inf:app:sign-in-ended", payload: { id: "other" } });
    expect(pages.waiting()).toBe("return-1");
    socket.tell({
      t: "push",
      seq: 10,
      channel: "inf:app:sign-in-ended",
      payload: { id: "return-1" },
    });
    expect(pages.waiting()).toBeNull();
  });

  it("opens none a welcome sent again, nor one another tab or computer asked for", async () => {
    const { socket: first, blocked } = await connected();
    const { socket } = await first.dropped();
    const page = { url: "https://example.com/consent" };
    socket.welcome(8, "replay");
    socket.tell({ t: "push", seq: 8, channel: "inf:app:open-page", payload: page });
    pressed = false;
    socket.tell({ t: "push", seq: 9, channel: "inf:app:open-page", payload: page });
    expect(opened).toEqual([]);
    expect(blocked).toEqual([]);
    pressed = true;
    socket.tell({ t: "push", seq: 10, channel: "inf:app:open-page", payload: page });
    expect(opened).toEqual([page.url]);
  });

  it("offers the address of one the browser blocked", async () => {
    const { socket, blocked } = await connected();
    blocks = true;
    socket.tell({ t: "push", seq: 8, channel: "inf:app:sign-in-page", payload: SIGN_IN });
    expect(blocked).toEqual([SIGN_IN.url]);
  });
});

// From the same review (its browser-replay-place-jumps-ahead finding) and docs/connection.md, "Catching up".
describe("a paired browser's place in the first mate's updates", () => {
  it("moves with each update sent again, so a second drop loses none", async () => {
    const { socket: first } = await connected();
    const second = await first.dropped();
    expect(second.cursor).toEqual({ epoch: "epoch-1", seq: 7 });
    second.socket.welcome(9, "replay");
    const third = await second.socket.dropped();
    expect(third.cursor).toEqual({ epoch: "epoch-1", seq: 7 });
    third.socket.welcome(9, "replay");
    third.socket.tell({ t: "push", seq: 8, channel: "inf:replaced", payload: null });
    const fourth = await third.socket.dropped();
    expect(fourth.cursor).toEqual({ epoch: "epoch-1", seq: 8 });
    fourth.socket.welcome(30, "reload");
    expect((await fourth.socket.dropped()).cursor).toEqual({ epoch: "epoch-1", seq: 30 });
  });

  // INF-8191: the captain chose to catch up after a skipped push (the review's browser-skipped-update-unnoticed finding).
  it("catches up from there when a live update skips a number, reading nothing past the gap", async () => {
    const { socket } = await connected();
    const page = { url: "https://example.com/consent" };
    socket.tell({ t: "push", seq: 8, channel: "inf:replaced", payload: null });
    socket.tell({ t: "push", seq: 10, channel: "inf:app:open-page", payload: page });
    expect(socket.closed).toBe(true);
    // The browser hands on what it had already received, then says the socket closed.
    socket.tell({ t: "push", seq: 9, channel: "inf:app:open-page", payload: page });
    socket.tell({ t: "push", seq: 11, channel: "inf:app:open-page", payload: page });
    const next = await socket.next();
    socket.onclose?.({ code: 1005 });
    expect(next.cursor).toEqual({ epoch: "epoch-1", seq: 8 });
    expect(opened).toEqual([]);
    next.socket.welcome(11, "replay");
    next.socket.tell({ t: "push", seq: 9, channel: "inf:replaced", payload: null });
    expect(next.socket.closed).toBe(false);
  });

  it("reads everything again when an update sent again skips a number", async () => {
    const { socket: first } = await connected();
    const { socket } = await first.dropped();
    socket.welcome(10, "replay");
    socket.tell({ t: "push", seq: 9, channel: "inf:replaced", payload: null });
    expect(socket.closed).toBe(true);
    expect((await socket.next()).cursor).toBeUndefined();
  });
});

describe("a request past half a frame, from a paired browser", () => {
  const picture = (bytes: number) => ({ mimeType: "image/png", data: "A".repeat(bytes) });

  it("leaves in parts the first mate puts back whole", async () => {
    const { link, socket } = await connected();
    const message = {
      text: "What does the tide table say?",
      images: [picture(20 * MIB), picture(13 * MIB)],
    };
    void link.invoke("inf:converse", [message]).catch(() => {});
    const [first, second, request, ...more] = socket.sent.map((text) => JSON.parse(text));
    expect(more).toEqual([]);
    expect([first.t, second.t, request.t]).toEqual(["stage", "stage", "invoke"]);
    const ahead = new StagedTexts();
    ahead.hold(first);
    ahead.hold(second);
    const read = readStaged(request, request.channel, ahead.take(request.id));
    // Compared as a boolean: a failed comparison would print 33 MB.
    expect(JSON.stringify(read) === JSON.stringify([message])).toBe(true);
  });

  it("is refused with nothing sent when it cannot be packed, and the next one goes", async () => {
    const { link, socket } = await connected([]);
    await expect(link.invoke("inf:converse", [picture(65 * MIB)])).rejects.toThrow(FRAME_REFUSAL);
    expect(socket.sent).toEqual([]);
    void link.invoke("inf:cards:list", []).catch(() => {});
    expect(socket.sent).toHaveLength(1);
  });
});

// INF-19703's ask: "Once the app answers a write as saved ... that write is on disk and survives a power cut".
describe("a change a paired browser made, whose save the disk did not confirm", () => {
  it("is answered as made, and the window is told", async () => {
    const heard: [string, unknown][] = [];
    const { link, socket } = await connected([], (channel, payload) =>
      heard.push([channel, payload]),
    );
    const change = async (answer: object) => {
      const asked = link.invoke("inf:converse", [{ text: "Move the launch to Friday." }]);
      socket.tell({ t: "result", id: JSON.parse(socket.sent.at(-1) ?? "{}").id, ...answer });
      return asked;
    };
    expect(await change({ ok: true, value: { ok: true } })).toEqual({ ok: true });
    expect(heard).toEqual([]);
    expect(await change({ ok: true, value: { ok: true }, unconfirmed: true })).toEqual({
      ok: true,
    });
    expect(heard).toEqual([["inf:save:unconfirmed", {}]]);
  });
});

// From the same review (its call-frame-breaks-a-long-list finding): the page tells the first mate it reads such a frame.
describe("a call's voice while a long list is on its way to a paired browser", () => {
  it("is heard at once, and the list comes whole", async () => {
    const heard: [string, unknown][] = [];
    const { socket } = await connected([], (channel, payload) => heard.push([channel, payload]));
    const voice = { kind: "audio", callId: "call-1", pcm: "AAAA" };
    const cards = [{ title: "Move the launch to Friday?", body: "The café opens at 9.\n" }];
    const list = JSON.stringify({ t: "push", seq: 8, channel: "inf:cards", payload: cards });
    const call = JSON.stringify({ t: "live", channel: "inf:call:live", payload: voice });
    const say = (data: string) => socket.onmessage?.({ data });
    say(JSON.stringify({ t: "parts", bytes: new TextEncoder().encode(list).length }));
    say(list.slice(0, 40));
    say(`\n${call}`);
    expect(heard).toEqual([["inf:call:live", voice]]);
    say(list.slice(40));
    expect(socket.closed).toBe(false);
    expect(heard).toEqual([
      ["inf:call:live", voice],
      ["inf:cards", cards],
    ]);
  });
});
