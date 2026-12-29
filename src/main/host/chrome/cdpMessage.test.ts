import { describe, expect, it } from "vitest";
import { CdpMessage } from "./cdpMessage";

// Intent: while a page in a task's Chrome uploads a large file, nothing Chrome
// sends about it may freeze the app or stop that browser (INF-17844's ask).
// The rule: whatever pieces an event of Chrome's arrives in, the app reads it
// exactly as Chrome wrote it, except that each request's and WebSocket
// message's body is null.

const SESSION = "40EC08026D9FAE7A17E2B042229B0D7F";
/** A request as Chrome 159 told of it for a page's upload, its headers cut to two. */
const request = (text: string) => ({
  url: "http://127.0.0.1:52583/up",
  method: "PUT",
  headers: { "sec-ch-ua": '"Google Chrome";v="159", "Not/A)Brand";v="8"', postData: text },
  postData: text,
  hasPostData: true,
  postDataEntries: [{ bytes: Buffer.from(text).toString("base64") }, {}],
  initialPriority: "High",
  referrerPolicy: "strict-origin-when-cross-origin",
});
const bodiless = (text: string) => ({ ...request(text), postData: null, postDataEntries: null });

/** What Chrome writes: JSON with no spaces, in the order given. */
const written = (message: object): Buffer => Buffer.from(JSON.stringify(message));

/** The message read from two pieces, cut before the byte at `cut`. */
function readCut(message: CdpMessage, bytes: Buffer, cut: number): string {
  message.add(bytes.subarray(0, cut));
  message.add(bytes.subarray(cut));
  return message.take().toString("utf8");
}

/** Every text of up to `most` of the characters JSON's own marks are made of, an ordinary one and a two-byte one. */
function texts(most: number): string[] {
  const all = [""];
  let longest = [""];
  for (let length = 1; length <= most; length += 1) {
    longest = longest.flatMap((text) => ['"', "\\", ",", "}", "a", "é"].map((next) => text + next));
    all.push(...longest);
  }
  return all;
}

describe("One message of Chrome's", () => {
  it("is read exactly but for its body, for every text of up to three marks after a short or a long run, cut at every byte", () => {
    const message = new CdpMessage();
    let cases = 0;
    // The runs end just short of, at and past where a long text is searched natively (64 bytes).
    for (const run of [0, 62, 63, 64, 65]) {
      for (const marks of texts(3)) {
        const text = "a".repeat(run) + marks;
        const event = (told: object) => ({
          method: "Fetch.requestPaused",
          params: { requestId: "interception-job-2.0", request: told, resourceType: "XHR" },
          sessionId: SESSION,
        });
        const bytes = written(event(request(text)));
        const expected = JSON.stringify(event(bodiless(text)));
        for (let cut = 0; cut <= bytes.length; cut += 1) {
          cases += 1;
          const read = readCut(message, bytes, cut);
          // Compared first: an assertion for each of these cases takes most of a minute.
          if (read !== expected) expect(read, `cut at ${cut} of ${bytes}`).toBe(expected);
        }
      }
    }
    // Five runs of 1 + 6 + 36 + 216 texts, each cut at more than 400 places.
    expect(cases).toBeGreaterThan(5 * 259 * 400);
  });

  // Each event Chrome 159 put a body in, for a page's upload, a form it sent,
  // a sign-in the site asked for and a WebSocket message.
  const answered = { responseStatusCode: 200, responseHeaders: [{ name: "Date", value: "Fri" }] };
  const challenge = { source: "Server", origin: "http://127.0.0.1:52583", scheme: "basic" };
  const frame = { requestId: "33245.13", timestamp: 1743950.035495 };
  const body = 'q="AA\\"&r=é';
  it.each([
    {
      event: "Network.requestWillBeSent",
      params: { requestId: "33245.2", request: request(body), type: "Fetch" },
      read: { requestId: "33245.2", request: bodiless(body), type: "Fetch" },
    },
    {
      event: "Fetch.requestPaused",
      params: { request: request(body), resourceType: "Document", ...answered },
      read: { request: bodiless(body), resourceType: "Document", ...answered },
    },
    {
      event: "Fetch.authRequired",
      params: { request: request(body), authChallenge: challenge },
      read: { request: bodiless(body), authChallenge: challenge },
    },
    {
      event: "Network.webSocketFrameSent",
      params: { ...frame, response: { opcode: 1, mask: true, payloadData: body } },
      read: { ...frame, response: { opcode: 1, mask: true, payloadData: null } },
    },
  ])("leaves the body out of $event, cut at every byte", ({ event, params, read }) => {
    const message = new CdpMessage();
    const bytes = written({ method: event, params, sessionId: SESSION });
    const expected = JSON.stringify({ method: event, params: read, sessionId: SESSION });
    for (let cut = 0; cut <= bytes.length; cut += 1) {
      expect(readCut(message, bytes, cut), `cut at ${cut}`).toBe(expected);
    }
  });

  it("keeps a field named as a body anywhere else, in a command's answer too, cut at every byte", () => {
    const message = new CdpMessage();
    const kept = [
      { id: 7, result: { request: request("q"), response: { payloadData: "q" } } },
      // JSON promises no order, so an answer may name its command last.
      { result: { request: request("q") }, id: 8 },
      { method: "Runtime.consoleAPICalled", params: { args: [{ request: request("q") }] } },
      { method: "Page.loadEventFired", params: { postData: "q", request: { payloadData: "q" } } },
    ];
    for (const each of kept) {
      const bytes = written(each);
      for (let cut = 0; cut <= bytes.length; cut += 1) {
        expect(readCut(message, bytes, cut), `cut at ${cut}`).toBe(JSON.stringify(each));
      }
    }
  });
});
