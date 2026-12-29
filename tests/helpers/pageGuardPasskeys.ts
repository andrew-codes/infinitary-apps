import { generateKeyPairSync, randomUUID } from "node:crypto";
import { join } from "node:path";
import type { BrowserCommandContext } from "vitest/node";
import { commandChromiumOptions } from "./browserChromiumTemp";
import type { GuardPasskeyCase, GuardPasskeyReading } from "./browserProvided";

/**
 * The task browser's page guard (`pickerGuard`, src/main/host/pageGuard.ts)
 * in a real Chromium page, installed as the host installs it, with the
 * host's own answer to each ask (`answerScript`, src/main/host/pageHold.ts):
 * no, as the core answers while the crewmate drives, or yes, as the
 * captain's Use passkey is. The page's tab holds Chromium's virtual
 * authenticator, never the computer's own, with a passkey for the site
 * already on it, which answers at once with no person present. A sign-in
 * names that passkey, which the authenticator keeps only for a request that
 * names it, so only a request Chromium shows its own prompt for can use it:
 * the quiet sign-in-field request, which Chromium's virtual authenticator
 * would otherwise answer with no prompt at all, finds none, and the quiet
 * request for a new passkey waits until its timeout. Each case
 * clicks a site's button, as the crewmate's own click does, which signs in
 * with a passkey, makes one, asks whether the device has one, or asks
 * whether the browser offers the quiet sign-in-field request, as the case
 * says: through the page's own function, one from a frame on the page, one
 * from a window the page opened, one from a window that window opened, or
 * one from a window document.open made. The guard goes into the page's tab
 * alone, so a window the page opens has none of its own and the page's guard
 * alone answers for it. A reading gives what the call answered, whether the
 * authenticator was used, and the kind of each ask the host heard.
 */
export async function pageGuardPasskeys(
  context: BrowserCommandContext,
  cases: GuardPasskeyCase[],
): Promise<GuardPasskeyReading[]> {
  const { pickerGuard } = await context.project.import<
    typeof import("../../src/main/host/pageGuard")
  >(join(context.project.config.root, "src/main/host/pageGuard.ts"));
  const { answerScript } = await context.project.import<
    typeof import("../../src/main/host/pageHold")
  >(join(context.project.config.root, "src/main/host/pageHold.ts"));
  const kind = context.page.context().browser()?.browserType();
  if (!kind) throw new Error("The test's page has no browser to launch another of its kind from");
  const browser = await kind.launch(commandChromiumOptions({ headless: true }));
  try {
    const own = await browser.newContext();
    await own.route(`${SITE_ORIGIN}/**`, (route) =>
      route.fulfill({ contentType: "text/html; charset=utf-8", body: PASSKEY_PAGE }),
    );
    const page = await own.newPage();
    const session = await own.newCDPSession(page);
    const binding = `b${randomUUID().replaceAll("-", "")}`;
    const answer = `a${randomUUID().replaceAll("-", "")}`;
    const key = randomUUID();
    let allow = false;
    let asked: string[] = [];
    session.on("Runtime.bindingCalled", (event) => {
      if (event.name !== binding) return;
      const [said, n, asking] = event.payload.split(" ");
      if (said !== "ask") return;
      asked.push(asking ?? "");
      void session
        .send("Runtime.evaluate", {
          expression: answerScript(answer, key, Number(n), allow),
          contextId: event.executionContextId,
        })
        .catch(() => undefined);
    });
    await session.send("WebAuthn.enable");
    const { authenticatorId } = await session.send("WebAuthn.addVirtualAuthenticator", {
      options: {
        protocol: "ctap2",
        transport: "internal",
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
    const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    // Each case starts with the site's one passkey and nothing a case before
    // it made: a passkey made earlier would let the quiet request sign in
    // with no prompt, and the authenticator holds three made passkeys at most,
    // refusing a fourth as not allowed.
    const holdOnlyTheSitesPasskey = async (): Promise<void> => {
      await session.send("WebAuthn.clearCredentials", { authenticatorId });
      await session.send("WebAuthn.addCredential", {
        authenticatorId,
        credential: {
          credentialId: Buffer.from(HELD_PASSKEY).toString("base64"),
          isResidentCredential: false,
          rpId: SITE_HOST,
          privateKey: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"),
          userHandle: Buffer.from("person").toString("base64"),
          signCount: 0,
        },
      });
    };
    // A sign-in raises a passkey's count of uses and a new passkey adds one,
    // so the authenticator was used exactly when this reading changed.
    const uses = async (): Promise<string> => {
      const { credentials } = await session.send("WebAuthn.getCredentials", { authenticatorId });
      return credentials.map((each) => `${each.credentialId}:${each.signCount}`).join(" ");
    };
    // Without its page domain on, this second session's scripts never run in a new document.
    await session.send("Page.enable");
    await session.send("Runtime.enable");
    await session.send("Runtime.addBinding", { name: binding });
    await session.send("Page.addScriptToEvaluateOnNewDocument", {
      source: pickerGuard(binding, answer, key),
      runImmediately: true,
    });
    const readings: GuardPasskeyReading[] = [];
    for (const each of cases) {
      await holdOnlyTheSitesPasskey();
      await page.goto(`${SITE_ORIGIN}/`);
      allow = each.who === "captain";
      asked = [];
      await page.evaluate((chosen) => {
        (globalThis as unknown as { passkeyCase: GuardPasskeyCase }).passkeyCase = chosen;
      }, each);
      const before = await uses();
      await page.click("#ask");
      const answered = await page.evaluate(
        () =>
          new Promise<string>((resolve) => {
            const site = globalThis as unknown as { answered: Promise<string> };
            void site.answered.then(resolve);
            setTimeout(() => resolve("no answer"), 3_000);
          }),
      );
      readings.push({ case: each, answered, used: (await uses()) !== before, asked: [...asked] });
    }
    return readings;
  } finally {
    await browser.close();
  }
}

const SITE_HOST = "passkey.example";
const HELD_PASSKEY = "the person's passkey";
const SITE_ORIGIN = `https://${SITE_HOST}`;

/**
 * A site whose button does what the page's `passkeyCase` says. `answered`
 * settles with the call's answer - `credential` for a passkey signed in
 * with or made, or the device check's or the offer's true or false - or the
 * name of the error it met; every window the case opened is closed. A
 * request's own wait ends after a second, as a site's timeout ends it.
 */
const PASSKEY_PAGE = `<!doctype html>
<meta charset="utf-8">
<button id="ask" style="width: 200px; height: 80px">Sign in with a passkey</button>
<script>
  const SIGN_IN = () => ({
    challenge: crypto.getRandomValues(new Uint8Array(32)),
    rpId: "${SITE_HOST}",
    allowCredentials: [{ type: "public-key", id: new TextEncoder().encode(${JSON.stringify(HELD_PASSKEY)}) }],
    userVerification: "preferred",
    timeout: 1000,
  });
  const MAKE = () => ({
    challenge: crypto.getRandomValues(new Uint8Array(32)),
    rp: { id: "${SITE_HOST}", name: "Passkey example" },
    user: { id: crypto.getRandomValues(new Uint8Array(16)), name: "person", displayName: "A person" },
    pubKeyCredParams: [{ type: "public-key", alg: -7 }],
    authenticatorSelection: { residentKey: "required", userVerification: "preferred" },
    timeout: 1000,
  });
  // The first read answers one way and every later read another.
  const shifting = (first, later) => { let reads = 0; return () => (reads++ === 0 ? first : later); };
  const optionsOf = (chosen) => {
    const request = chosen.call === "get" ? SIGN_IN() : MAKE();
    switch (chosen.form) {
      case "plain":
        return { publicKey: request };
      case "inherited":
        return Object.create({ publicKey: request });
      case "document.all":
        return { publicKey: Object.assign(document.all, request) };
      case "publicKey getter": {
        const read = shifting(undefined, request);
        return { get publicKey() { return read(); } };
      }
      case "publicKey proxy": {
        const read = shifting(undefined, request);
        return new Proxy({}, { get: (_, member) => (member === "publicKey" ? read() : undefined) });
      }
      case "mediation getter": {
        const read = shifting("conditional", "required");
        return { publicKey: request, get mediation() { return read(); } };
      }
      case "mediation toString": {
        const read = shifting("conditional", "required");
        return { publicKey: request, mediation: { toString: read } };
      }
    }
  };
  const opened = [];
  const keep = (w) => { opened.push(w); return w; };
  // The window whose functions the case calls: the page's own or another the page reaches.
  const realmOf = (chosen) => {
    switch (chosen.path) {
      case "own":
        return window;
      case "frame": {
        const frame = document.createElement("iframe");
        document.body.appendChild(frame);
        return frame.contentWindow;
      }
      case "opened":
        return keep(window.open(""));
      case "nested":
        return keep(keep(window.open("")).open(""));
      case "document.open":
        return keep(document.open("", "", ""));
    }
  };
  const call = (chosen, realm) => {
    if (chosen.call === "platform") return realm.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    if (chosen.call === "offer") return realm.PublicKeyCredential.isConditionalMediationAvailable();
    return realm.CredentialsContainer.prototype[chosen.call].call(navigator.credentials, optionsOf(chosen));
  };
  document.getElementById("ask").addEventListener("click", () => {
    const chosen = globalThis.passkeyCase;
    globalThis.answered = (async () => {
      try {
        const got = await call(chosen, realmOf(chosen));
        return typeof got === "boolean" ? String(got) : got && got.type === "public-key" ? "credential" : String(got);
      } catch (error) {
        return error && error.name ? error.name : String(error);
      } finally {
        while (opened.length) opened.pop().close();
      }
    })();
  });
</script>`;
