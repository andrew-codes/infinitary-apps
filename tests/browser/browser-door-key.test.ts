import { browserProofText } from "@shared/browsers";
import { expect, test } from "vitest";
import {
  forgetKey,
  keepKey,
  keptKey,
  newKeys,
  publicKeyText,
  signed,
} from "../../src/web/browserKey";

/**
 * A paired browser's key, from the approved plan for opening the first mate
 * in a browser (docs/browser-door.md, "Pairing"): a P-256 key WebCrypto makes
 * non-extractable, kept in IndexedDB, whose public half goes to the computer
 * and whose private half only signs.
 */

test("the private half signs but no script can read it out, even after it is kept", async () => {
  const keys = await newKeys();
  await expect(crypto.subtle.exportKey("pkcs8", keys.privateKey)).rejects.toThrow();
  await keepKey({ browserId: "browser-4b7d1e2a-9c3f-4e6a-8d21-5f0c7b9a3e14", keys });
  const kept = await keptKey();
  expect(kept?.browserId).toBe("browser-4b7d1e2a-9c3f-4e6a-8d21-5f0c7b9a3e14");
  if (!kept) throw new Error("no key kept");
  expect(kept.keys.privateKey.extractable).toBe(false);
  await expect(crypto.subtle.exportKey("jwk", kept.keys.privateKey)).rejects.toThrow();

  const text = browserProofText(
    "http://localhost:47624",
    "Zq4m8V0nLr2Kx7Tb1Yc9Wd3Fa6Hs5Jg0Pe8Uo4Ii2Qw",
  );
  const signature = await signed(kept.keys, text);
  // The door reads the 64-byte r and s, base64url: 86 characters.
  expect(signature).toMatch(/^[A-Za-z0-9_-]{86}$/);
  const bytes = Uint8Array.from(atob(signature.replaceAll("-", "+").replaceAll("_", "/")), (each) =>
    each.charCodeAt(0),
  );
  const publicKey = await crypto.subtle.importKey(
    "spki",
    Uint8Array.from(
      atob((await publicKeyText(keys)).replaceAll("-", "+").replaceAll("_", "/")),
      (each) => each.charCodeAt(0),
    ),
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["verify"],
  );
  expect(
    await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      publicKey,
      bytes,
      new TextEncoder().encode(text),
    ),
  ).toBe(true);

  await forgetKey();
  expect(await keptKey()).toBeNull();
});
