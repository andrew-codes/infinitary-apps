import { generateKeyPairSync, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { join } from "node:path";
import type { BrowserPushShown } from "@shared/browserPush";
import { BROWSER_CHALLENGE_PATH, BROWSER_PAIR_PATH, BROWSER_UPGRADE_QUERY } from "@shared/browsers";
import { afterEach, describe, expect, it } from "vitest";
import { claimedPort } from "../../../tests/helpers/claimedPort";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { BrowserPairing } from "../browsers/browserPairing";
import { HomeBrowserDoor } from "../browsers/homeBrowserDoor";
import { createKeyIdentity } from "../devices/identity";
import { type BrowserDoor, startBrowserDoor } from "./browserDoor";

/**
 * The browser door over real loopback sockets, from the approved plan for
 * opening the first mate in a browser: it listens only while a browser is
 * paired or a link is open, answers only its own Host and Origin, pairs one
 * browser per link, and serves the window's build and nothing beside it.
 */

type Answer = {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
};

function ask(
  port: number,
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: string } = {},
): Promise<Answer> {
  return new Promise((done, fail) => {
    const made = request(
      {
        host: "127.0.0.1",
        port,
        path,
        method: options.method ?? "GET",
        headers: { host: `localhost:${port}`, ...options.headers },
      },
      (response) => {
        let body = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          body += chunk;
        });
        response.on("end", () =>
          done({ status: response.statusCode ?? 0, headers: response.headers, body }),
        );
      },
    );
    made.on("error", fail);
    made.end(options.body);
  });
}

function publicKey(): string {
  return generateKeyPairSync("ec", { namedCurve: "prime256v1" })
    .publicKey.export({ format: "der", type: "spki" })
    .toString("base64url");
}

let door: BrowserDoor | undefined;
let pairing: BrowserPairing | undefined;
afterEach(async () => {
  await door?.close();
  pairing?.close();
  door = undefined;
  pairing = undefined;
});

async function opened(
  allows: () => boolean = () => true,
  frames?: NonNullable<Parameters<typeof startBrowserDoor>[0]["frames"]>,
  shown?: NonNullable<Parameters<typeof startBrowserDoor>[0]["shown"]>,
) {
  const port = await claimedPort();
  const root = scratchDir("browser-door-");
  const renderer = join(root, "renderer");
  mkdirSync(join(renderer, "assets"), { recursive: true });
  // The shape electron-vite writes for the window's page.
  writeFileSync(
    join(renderer, "index.html"),
    '<!doctype html><html><head><script type="module" crossorigin src="./assets/index-Bx1.js"></script><link rel="stylesheet" crossorigin href="./assets/index-Cq2.css"></head><body><div id="root"></div></body></html>',
  );
  writeFileSync(join(renderer, "assets", "index-Bx1.js"), "export {};\n");
  writeFileSync(join(root, "outside.txt"), "not the build\n");
  mkdirSync(join(root, "web"));
  writeFileSync(join(root, "web", "bridge.js"), "export {};\n");
  writeFileSync(join(root, "web", "notifications.js"), "/* the page's worker */\n");
  pairing = new BrowserPairing({ dir: join(root, "browsers") });
  door = startBrowserDoor({
    browsers: pairing,
    files: () => ({ renderer, web: join(root, "web") }),
    accept: (_request, socket) => socket.destroy(),
    allows,
    tailscale: () => null,
    facts: () => ({ protocolVersion: "1.0.0", appVersion: "0.8.20" }),
    port,
    onProblem: () => {},
    ...(frames ? { frames } : {}),
    ...(shown ? { shown } : {}),
  });
  await door.reconcile();
  return { port, door, pairing };
}

const own = (port: number) => ({ origin: `http://localhost:${port}` });

describe("the browser door", () => {
  it("listens only while a link is open or a browser is paired", async () => {
    const { port, door, pairing } = await opened();
    expect(door.listening()).toEqual([]);
    const link = pairing.invite();
    await door.reconcile();
    expect(door.listening()).toContain(`127.0.0.1:${port}`);
    pairing.stop(link.handle);
    await door.reconcile();
    expect(door.listening()).toEqual([]);
  });

  // A paired browser is another computer's window under the organization's
  // computer-windows policy, on this computer or over Tailscale alike.
  it("listens nowhere while the policy allows no other computer's window", async () => {
    let allowed = false;
    const { port, door, pairing } = await opened(() => allowed);
    pairing.invite();
    await door.reconcile();
    expect(door.listening()).toEqual([]);
    allowed = true;
    await door.reconcile();
    expect(door.listening()).toContain(`127.0.0.1:${port}`);
  });

  it("pairs one browser per link, from its own origin only", async () => {
    const { port, pairing } = await opened();
    const { code } = pairing.invite();
    await door?.reconcile();
    const body = (key: string) => JSON.stringify({ code, publicKey: key, name: "Chrome on a Mac" });
    const json = { "content-type": "application/json" };

    const foreign = await ask(port, BROWSER_PAIR_PATH, {
      method: "POST",
      headers: { ...json, origin: "https://example.com" },
      body: body(publicKey()),
    });
    expect(foreign.status).toBe(403);
    const noOrigin = await ask(port, BROWSER_PAIR_PATH, {
      method: "POST",
      headers: json,
      body: body(publicKey()),
    });
    expect(noOrigin.status).toBe(403);

    const first = await ask(port, BROWSER_PAIR_PATH, {
      method: "POST",
      headers: { ...json, ...own(port) },
      body: body(publicKey()),
    });
    expect(first.status).toBe(201);
    expect(pairing.list()).toHaveLength(1);

    const again = await ask(port, BROWSER_PAIR_PATH, {
      method: "POST",
      headers: { ...json, ...own(port) },
      body: body(publicKey()),
    });
    expect({ status: again.status, body: JSON.parse(again.body) }).toEqual({
      status: 410,
      body: { refused: "used" },
    });
    expect(pairing.list()).toHaveLength(1);

    const unknown = await ask(port, BROWSER_PAIR_PATH, {
      method: "POST",
      headers: { ...json, ...own(port) },
      body: JSON.stringify({
        code: randomBytes(32).toString("base64url"),
        publicKey: publicKey(),
        name: "Safari on an iPad",
      }),
    });
    expect(unknown.status).toBe(401);
  });

  it("answers no Host but its own, so a name pointed at this computer opens nothing", async () => {
    const { port, pairing } = await opened();
    pairing.invite();
    await door?.reconcile();
    const rebound = await ask(port, "/", { headers: { host: `attacker.example:${port}` } });
    expect(rebound.status).toBe(421);
    const challenge = await ask(port, BROWSER_CHALLENGE_PATH, {
      method: "POST",
      headers: { host: `attacker.example:${port}`, origin: `http://attacker.example:${port}` },
    });
    expect(challenge.status).toBe(421);
  });

  it("gives a challenge only to its own origin", async () => {
    const { port, pairing } = await opened();
    pairing.invite();
    await door?.reconcile();
    const foreign = await ask(port, BROWSER_CHALLENGE_PATH, {
      method: "POST",
      headers: { origin: "http://localhost:3000" },
    });
    expect(foreign.status).toBe(403);
    const mine = await ask(port, BROWSER_CHALLENGE_PATH, { method: "POST", headers: own(port) });
    expect(mine.status).toBe(200);
    expect(JSON.parse(mine.body).nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  // A browser removed while its tab was closed hears it is not paired, rather than retrying forever.
  it("tells a page that names a browser it does not hold that it is not paired", async () => {
    const { port, pairing } = await opened();
    pairing.invite();
    await door?.reconcile();
    const gone = await ask(
      port,
      `${BROWSER_CHALLENGE_PATH}?${BROWSER_UPGRADE_QUERY.browser}=removed-browser`,
      { method: "POST", headers: own(port) },
    );
    expect(gone.status).toBe(404);
    expect(JSON.parse(gone.body)).toEqual({ refused: "not-paired" });
  });

  it("serves the page no other page may frame, and only the build's own files", async () => {
    const { port, pairing } = await opened();
    pairing.invite();
    await door?.reconcile();
    const page = await ask(port, "/pair");
    expect(page.status).toBe(200);
    expect(page.headers["x-frame-options"]).toBe("DENY");
    expect(String(page.headers["content-security-policy"])).toContain("frame-ancestors 'none'");
    expect(String(page.headers["content-security-policy"])).toContain(`ws://localhost:${port}`);
    expect(page.body).toContain("/assets/index-Bx1.js");

    expect((await ask(port, "/assets/index-Bx1.js")).status).toBe(200);
    expect((await ask(port, "/web/bridge.js")).status).toBe(200);
    expect((await ask(port, "/../outside.txt")).status).toBe(404);
    expect((await ask(port, "/%2e%2e/outside.txt")).status).toBe(404);
    expect((await ask(port, "/web/../../outside.txt")).status).toBe(404);
    expect((await ask(port, "/%")).status).toBe(404);
  });

  // The captain's choice on the review (2026-12-22): cards, pictures and panels draw in a paired
  // browser, from frames that have no origin of its own and that no other page reads.
  it("serves a key's frames to the frames' own null origin and the page, and to no other page", async () => {
    const key = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    const asked: string[] = [];
    const { port, pairing } = await opened(
      () => true,
      async (path, origin) => {
        asked.push(`${origin} ${path}`);
        return path === `/frame/${key}/images/a.png`
          ? new Response(new Uint8Array([1, 2]), { headers: { "content-type": "image/png" } })
          : null;
      },
    );
    pairing.invite();
    await door?.reconcile();
    const picture = `/frame/${key}/images/a.png`;
    const fromFrame = await ask(port, picture, { headers: { origin: "null" } });
    expect(fromFrame.status).toBe(200);
    expect(fromFrame.headers["content-type"]).toBe("image/png");
    expect(fromFrame.headers["cross-origin-resource-policy"]).toBe("cross-origin");
    expect(fromFrame.headers["x-content-type-options"]).toBe("nosniff");
    expect((await ask(port, picture)).status).toBe(200);
    expect((await ask(port, picture, { headers: own(port) })).status).toBe(200);
    expect(asked).toContain(`http://localhost:${port} ${picture}`);

    expect(
      (await ask(port, picture, { headers: { origin: "https://elsewhere.example" } })).status,
    ).toBe(403);
    expect((await ask(port, picture, { method: "POST", headers: { origin: "null" } })).status).toBe(
      405,
    );
    expect((await ask(port, `/frame/${"B".repeat(32)}/images/a.png`)).status).toBe(404);

    const page = await ask(port, "/pair");
    expect(String(page.headers["content-security-policy"])).toContain(
      `img-src 'self' data: http://localhost:${port}/frame/;`,
    );
    expect(String(page.headers["content-security-policy"])).not.toContain("app-frame:");
  });

  // From the approved plan for notifications in a paired browser: the worker sits at the door's
  // root, whose files alone decide how much of the page it serves, and only the door's own page
  // says a notification was shown.
  it("serves the page's worker at its root and hears what it showed from its own origin alone", async () => {
    const heard: BrowserPushShown[] = [];
    const { port, pairing } = await opened(undefined, undefined, (said) => {
      heard.push(said);
      return said.sentAt === 1_797_811_200_000;
    });
    pairing.invite();
    await door?.reconcile();
    const worker = await ask(port, "/browser-notifications.js");
    expect(worker.status).toBe(200);
    expect(String(worker.headers["content-type"])).toContain("text/javascript");
    expect(worker.body).toContain("the page's worker");

    const said = {
      browserId: "browser-00000000-0000-4000-8000-000000000000",
      sentAt: 1_797_811_200_000,
      receipt: "R".repeat(43),
      shownAt: 1_797_811_201_000,
    };
    const says = async (body: unknown, headers: Record<string, string>, method = "POST") =>
      (
        await ask(port, "/browser/shown", {
          method,
          headers: { "content-type": "application/json", ...headers },
          ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
        })
      ).status;
    expect(await says(said, { origin: "https://example.com" })).toBe(403);
    expect(await says(said, {})).toBe(403);
    expect(await says({ ...said, extra: true }, own(port))).toBe(400);
    expect(await says(said, { ...own(port), "content-type": "text/plain" })).toBe(415);
    expect(await says(said, own(port), "GET")).toBe(405);
    expect(heard).toEqual([]);
    expect(await says(said, own(port))).toBe(204);
    expect(await says({ ...said, sentAt: 5 }, own(port))).toBe(404);
    expect(heard).toHaveLength(2);
  });

  // The careful review of the browser door: another program, such as another account on this
  // computer, holding the door's port would read a link's code from the page it serves.
  it("hands out no link on this computer while another program holds the port", async () => {
    const port = await claimedPort();
    const squatter = createServer((_asked, answer) => answer.end("someone else"));
    await new Promise<void>((done) => squatter.listen(port, "127.0.0.1", done));
    const root = scratchDir("browser-door-held-");
    const home = new HomeBrowserDoor({
      dir: join(root, "browsers"),
      computer: "harbour",
      tailscaleCommand: Promise.resolve(null),
      allows: () => true,
      emit: () => {},
      port,
      onProblem: () => {},
    });
    const held = startBrowserDoor({
      browsers: home.pairing,
      files: () => ({ renderer: join(root, "renderer"), web: join(root, "web") }),
      accept: (_request, socket) => socket.destroy(),
      allows: () => true,
      tailscale: () => null,
      facts: () => ({ protocolVersion: "1.0.0", appVersion: "0.8.20" }),
      port,
      onProblem: () => {},
    });
    home.attachDoor(held);
    try {
      const refused = await home.invite();
      expect(refused.here).toBeUndefined();
      expect(home.pairing.linkOpen()).toBe(false);
      // Nor does it listen at ::1 alone, where that program could pass it challenges to sign.
      expect(held.listening()).toEqual([]);

      await new Promise<void>((done) => squatter.close(() => done()));
      const made = await home.invite();
      expect(made.here).toMatch(new RegExp(`^http://localhost:${port}/pair#`));
    } finally {
      await held.close();
      home.close();
      squatter.close();
    }
  });

  // The plan's built-in address keeps working while its device runs: a listen the device refused,
  // or ended later, is asked for again, with nothing else changing that would make the door look.
  it("listens at the built-in device again after a refused and an ended listen", async () => {
    const root = scratchDir("browser-door-again-");
    const name = "infinitary-studio.tail4f2a9c.ts.net";
    const certificate = {
      name,
      ...createKeyIdentity(name),
      validTo: Date.now() + 90 * 24 * 60 * 60_000,
    };
    const problems: string[] = [];
    let taken = true;
    let held = 0;
    let end = () => {};
    const browsers = new BrowserPairing({ dir: join(root, "browsers") });
    pairing = browsers;
    const made = startBrowserDoor({
      browsers,
      files: () => ({ renderer: join(root, "renderer"), web: join(root, "web") }),
      accept: (_request, socket) => socket.destroy(),
      allows: () => true,
      tailscale: () => null,
      tailnet: () => ({
        certificate,
        listen: async () => {
          if (taken) throw new Error("the port is taken");
          held += 1;
          const ended = new Promise<void>((done) => {
            end = done;
          });
          return { close: () => {}, ended };
        },
      }),
      facts: () => ({ protocolVersion: "1.0.0", appVersion: "0.8.23" }),
      port: await claimedPort(),
      tailnetRetryMs: 20,
      onProblem: (text) => problems.push(text),
    });
    door = made;
    browsers.invite();
    // The link and this follow both ask while the port is taken, so only the retry can find it free.
    await made.reconcile();
    expect(made.servesName(name)).toBe(false);
    taken = false;
    await expect.poll(() => made.servesName(name)).toBe(true);
    expect(problems).toEqual([
      "could not listen at the built-in Tailscale device: the port is taken",
    ]);

    end();
    await expect.poll(() => held).toBe(2);
    await expect.poll(() => made.servesName(name)).toBe(true);
  });
});
