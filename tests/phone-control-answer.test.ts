import { once } from "node:events";
import { createServer } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { setTimeout as pause } from "node:timers/promises";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { startDeviceControl } from "../scripts/android-device-control.ts";
import { controlBody, controlListener } from "./helpers/phoneControlBody";
import { startPhoneHome } from "./helpers/phoneHome";
import { scratchDir } from "./helpers/scratchDirs";

let home: Awaited<ReturnType<typeof startPhoneHome>>;
let device: Awaited<ReturnType<typeof startDeviceControl>>;

// A cold home boots the database and personal workspace; the tests' five seconds are for their own requests.
beforeAll(async () => {
  vi.stubEnv("PI_OFFLINE", "1");
  for (const name of ["INFINITARY_CONNECTION_LOOPBACK_PORT", "INFINITARY_DNS_SD"])
    vi.stubEnv(name, process.env[name]);
  device = await startDeviceControl();
  home = await startPhoneHome(scratchDir("infinitary-phone-control-answer-"));
}, 60_000);

afterAll(async () => {
  try {
    device?.server.close();
    await home?.close();
  } finally {
    vi.unstubAllEnvs();
  }
});

/** Asks for one of the home's controls with the head and then the body as writes of their own, the body held `heldMs`. */
async function askHeadFirst(url: string, heldMs: number) {
  const target = new URL(url);
  const socket = connect(Number(target.port), target.hostname);
  socket.setNoDelay(true);
  let answer = "";
  let failure: string | undefined;
  socket.on("data", (chunk) => {
    answer += chunk.toString();
  });
  socket.on("error", (error: NodeJS.ErrnoException) => {
    failure = error.code ?? error.message;
  });
  const closed = once(socket, "close").catch(() => {});
  await once(socket, "connect");
  socket.write(
    `POST ${target.pathname} HTTP/1.1\r\nHost: ${target.host}\r\nConnection: close\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n`,
  );
  await pause(heldMs);
  const beforeBody = answer;
  socket.write("{}");
  await closed;
  return { beforeBody, answer, failure };
}

// Node closes once it has answered, and a body that arrives after that resets the connection. The hold is how long a
// control that does not wait has to answer early and fail here; one that waits passes after any hold.
test.each([
  ["a control that reads no body", () => `${home.url}/scene-drift-card`, 200],
  ["a home asked with another home's token", () => new URL("/other/state", home.url).href, 404],
  ["the emulator's control", () => `http://127.0.0.1:${device.port}/rotate`, 404],
])("%s answers once the request's body is in, and ends without a reset", async (_, url, status) => {
  const { beforeBody, answer, failure } = await askHeadFirst(url(), 300);
  expect(beforeBody).toBe("");
  expect(answer).toMatch(new RegExp(`^HTTP/1\\.1 ${status} `));
  expect(failure).toBeUndefined();
});

/** Sends one of the home's controls as `name`, or only its head, and leaves the connection open and unread. */
async function sendAs(name: string, url: string, body: "whole" | "missing") {
  const target = new URL(url);
  const socket = connect(Number(target.port), target.hostname);
  socket.on("error", () => {});
  await once(socket, "connect");
  await new Promise((sent) =>
    socket.write(
      `POST ${target.pathname} HTTP/1.1\r\nHost: ${target.host}\r\nX-Ask: ${name}\r\nContent-Length: 2\r\n\r\n${body === "whole" ? "{}" : ""}`,
      sent,
    ),
  );
  return socket;
}

async function askAs(name: string, url: string): Promise<{ title: string }> {
  const response = await fetch(url, { method: "POST", headers: { "x-ask": name }, body: "{}" });
  expect(response.status).toBe(200);
  return (await response.json()) as { title: string };
}

/** Which of its cards scene-drift-card raised: each run raises the next, so the number counts its runs. */
const cardOf = ({ title }: { title: string }) => Number(title.split(" ").at(-1));

// INF-17321: three Android journeys lost a control's answer with its connection, and could not tell whether it had run.
test("an ask whose connection broke is asked again by its name and takes the first run's answer", async () => {
  const url = `${home.url}/scene-drift-card`;
  const before = cardOf(await askAs("before", url));
  (await sendAs("broken", url, "whole")).destroy();
  expect(cardOf(await askAs("broken", url))).toBe(before + 1);
  expect(cardOf(await askAs("broken", url))).toBe(before + 1);
  expect(cardOf(await askAs("after", url))).toBe(before + 2);
});

test("an ask whose connection ends before its body runs nothing", async () => {
  const url = `${home.url}/scene-drift-card`;
  const before = cardOf(await askAs("earlier", url));
  const cut = await sendAs("cut", url, "missing");
  await pause(300);
  cut.destroy();
  expect(cardOf(await askAs("later", url))).toBe(before + 1);
});

test("an ask is answered while its first connection still waits for a body", async () => {
  const server = createServer(
    controlListener(async (request) => ({
      status: 200,
      body: { title: await controlBody(request) },
    })),
  );
  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/token/echo`;
  try {
    const stuck = await sendAs("stuck", url, "missing");
    await pause(300);
    expect(await askAs("stuck", url)).toEqual({ title: "{}" });
    stuck.destroy();
  } finally {
    server.close();
  }
});
