import {
  BROWSER_PUSH_SHOWN_PATH,
  type BrowserPushShown,
  browserPushShownSchema,
} from "@shared/browserPush";

/**
 * This browser's key for the first mate's computer (docs/browser-door.md,
 * "Pairing"): a P-256 key WebCrypto made non-extractable, kept in this
 * origin's IndexedDB, so no script can read its private half out, only sign
 * with it. Its public half went to the computer once, with a link's code.
 */

const DATABASE = "infinitary-browser";
const STORE = "keys";
const KEY = "door";

export type KeptKey = { browserId: string; keys: CryptoKeyPair };

function opened(): Promise<IDBDatabase> {
  return new Promise((done, fail) => {
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => done(request.result);
    request.onerror = () => fail(request.error);
  });
}

async function inStore<T>(
  mode: IDBTransactionMode,
  use: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const database = await opened();
  try {
    return await new Promise<T>((done, fail) => {
      const request = use(database.transaction(STORE, mode).objectStore(STORE));
      request.onsuccess = () => done(request.result);
      request.onerror = () => fail(request.error);
    });
  } finally {
    database.close();
  }
}

export async function keptKey(): Promise<KeptKey | null> {
  const kept = (await inStore("readonly", (store) => store.get(KEY))) as KeptKey | undefined;
  return kept?.browserId && kept.keys?.privateKey ? kept : null;
}

export async function keepKey(kept: KeptKey): Promise<void> {
  await inStore("readwrite", (store) => store.put(kept, KEY));
}

export async function forgetKey(): Promise<void> {
  await inStore("readwrite", (store) => store.delete(KEY));
}

/** A new key pair whose private half never leaves WebCrypto. */
export function newKeys(): Promise<CryptoKeyPair> {
  return crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ]);
}

export function base64url(bytes: ArrayBuffer): string {
  let text = "";
  for (const byte of new Uint8Array(bytes)) text += String.fromCharCode(byte);
  return btoa(text).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export async function publicKeyText(keys: CryptoKeyPair): Promise<string> {
  return base64url(await crypto.subtle.exportKey("spki", keys.publicKey));
}

/** A signature over `text`, as the door reads it: the 64-byte r and s WebCrypto writes. */
export async function signed(keys: CryptoKeyPair, text: string): Promise<string> {
  return base64url(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      keys.privateKey,
      new TextEncoder().encode(text),
    ),
  );
}

const SHOWN = "shown";

/** The newest shown notification the computer was not reached with, kept beside the key for the page to say. */
export async function keepShown(said: BrowserPushShown): Promise<void> {
  await inStore("readwrite", (store) => store.put(said, SHOWN));
}

export async function keptShown(): Promise<BrowserPushShown | null> {
  const kept = browserPushShownSchema.safeParse(
    await inStore("readonly", (store) => store.get(SHOWN) as IDBRequest<unknown>),
  );
  return kept.success ? kept.data : null;
}

export async function forgetShown(): Promise<void> {
  await inStore("readwrite", (store) => store.delete(SHOWN));
}

/** Tells the computer a notification was shown; whether it answered at all, taken or not. */
export async function sayShown(said: BrowserPushShown): Promise<boolean> {
  const answer = await fetch(BROWSER_PUSH_SHOWN_PATH, {
    method: "POST",
    cache: "no-store",
    credentials: "omit",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(said),
  }).catch(() => null);
  return answer !== null && answer.status < 500;
}
