import { generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { BROWSER_UPGRADE_QUERY, browserProofText } from "@shared/browsers";
import { CONNECTION_PATH } from "@shared/connection";
import { describe, expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { BrowserPairing } from "../browsers/browserPairing";
import { admitBrowser, CHALLENGE_MS, Challenges, type DoorOrigin } from "./browserAdmission";

/**
 * The browser door's admission rule, from the approved plan for opening the
 * first mate in a browser: a browser gets in exactly when it signs with a key
 * the computer holds as a paired browser and its Origin is the door's own.
 * The door's own Origin is the one of the Host the request names, and what it
 * signs is a challenge the door gave that origin, unspent and not expired.
 *
 * A bounded check: every combination below runs through the real
 * `admitBrowser`, the real `Challenges` and the real `BrowserPairing`, with
 * real P-256 signatures. The expected answer is worked out from the case's
 * own flags, never from the code under check.
 */

const LOOPBACK: DoorOrigin = { origin: "http://localhost:47624", host: "localhost:47624" };
const TAILNET: DoorOrigin = {
  origin: "https://mini.example-tailnet.ts.net:47624",
  host: "mini.example-tailnet.ts.net:47624",
};
const ORIGINS = [LOOPBACK, TAILNET];

type Keys = { publicKey: string; privateKey: KeyObject };
function keys(): Keys {
  const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  return {
    publicKey: pair.publicKey.export({ format: "der", type: "spki" }).toString("base64url"),
    privateKey: pair.privateKey,
  };
}
function proof(key: KeyObject, text: string): string {
  return sign("sha256", Buffer.from(text, "utf8"), { key, dsaEncoding: "ieee-p1363" }).toString(
    "base64url",
  );
}

// Who asks: which Host it names.
const HOSTS = ["loopback", "tailnet", "foreign", "missing", "two"] as const;
// Which Origin it carries.
const ORIGIN_CASES = ["own", "other-door", "foreign", "null", "missing"] as const;
const PATHS = ["connection", "other"] as const;
// The challenge it names.
const NONCES = ["fresh", "other-origin", "spent", "expired", "unknown", "malformed"] as const;
// The browser it names.
const IDS = ["paired", "removed", "never", "malformed"] as const;
// What signed the proof.
const SIGNERS = [
  "own-key",
  "other-paired-key",
  "other-origin-text",
  "other-nonce-text",
  "garbage",
] as const;

describe("the browser door's admission rule, every case up to the bound", () => {
  it("lets a browser in exactly when its key is paired now, its Origin is the door's own and it signs that origin's fresh challenge", async () => {
    const dir = scratchDir("browser-admission-");
    let now = 1_800_000_000_000;
    const pairing = new BrowserPairing({ dir, now: () => now });
    const pair = (name: string, k: Keys) => {
      const { code } = pairing.invite();
      const claim = pairing.claim({ code, publicKey: k.publicKey, name });
      if (!claim.ok) throw new Error(`pairing ${name} refused: ${claim.refused}`);
      return claim.browserId;
    };
    const mine = keys();
    const other = keys();
    const removedKeys = keys();
    const pairedId = pair("Chrome on a Mac", mine);
    pair("Safari on an iPad", other);
    const removedId = pair("Firefox on a PC", removedKeys);
    expect(pairing.remove(removedId)).toBe(true);
    const neverId = "browser-00000000-0000-4000-8000-000000000000";

    let cases = 0;
    let admitted = 0;
    for (const host of HOSTS)
      for (const originCase of ORIGIN_CASES)
        for (const path of PATHS)
          for (const nonceCase of NONCES)
            for (const idCase of IDS)
              for (const signer of SIGNERS) {
                cases += 1;
                const door = host === "loopback" ? LOOPBACK : host === "tailnet" ? TAILNET : null;
                const askedDoor = door ?? LOOPBACK;
                const otherDoor = askedDoor === LOOPBACK ? TAILNET : LOOPBACK;
                const challenges = new Challenges(() => now);
                const fresh = challenges.give(askedDoor.origin);
                const nonce =
                  nonceCase === "fresh"
                    ? fresh
                    : nonceCase === "other-origin"
                      ? challenges.give(otherDoor.origin)
                      : nonceCase === "spent"
                        ? (() => {
                            const spent = challenges.give(askedDoor.origin);
                            challenges.spend(spent, askedDoor.origin);
                            return spent;
                          })()
                        : nonceCase === "expired"
                          ? (() => {
                              const at = now;
                              now -= CHALLENGE_MS;
                              const old = challenges.give(askedDoor.origin);
                              now = at;
                              return old;
                            })()
                          : nonceCase === "unknown"
                            ? "A".repeat(43)
                            : "not-a-nonce";
                const id =
                  idCase === "paired"
                    ? pairedId
                    : idCase === "removed"
                      ? removedId
                      : idCase === "never"
                        ? neverId
                        : "chrome";
                const signingKey = idCase === "removed" ? removedKeys.privateKey : mine.privateKey;
                const signature =
                  signer === "own-key"
                    ? proof(signingKey, browserProofText(askedDoor.origin, nonce))
                    : signer === "other-paired-key"
                      ? proof(other.privateKey, browserProofText(askedDoor.origin, nonce))
                      : signer === "other-origin-text"
                        ? proof(signingKey, browserProofText(otherDoor.origin, nonce))
                        : signer === "other-nonce-text"
                          ? proof(
                              signingKey,
                              browserProofText(
                                askedDoor.origin,
                                fresh === nonce ? "B".repeat(43) : fresh,
                              ),
                            )
                          : "Zm9yZ2Vk";
                const query = new URLSearchParams({
                  [BROWSER_UPGRADE_QUERY.browser]: id,
                  [BROWSER_UPGRADE_QUERY.nonce]: nonce,
                  [BROWSER_UPGRADE_QUERY.proof]: signature,
                });
                const answer = admitBrowser(
                  {
                    url: `${path === "connection" ? CONNECTION_PATH : "/web/bridge.js"}?${query}`,
                    host:
                      host === "foreign"
                        ? "evil.example:47624"
                        : host === "missing"
                          ? undefined
                          : host === "two"
                            ? [LOOPBACK.host, LOOPBACK.host]
                            : askedDoor.host,
                    origin:
                      originCase === "own"
                        ? askedDoor.origin
                        : originCase === "other-door"
                          ? otherDoor.origin
                          : originCase === "foreign"
                            ? "https://evil.example"
                            : originCase === "null"
                              ? "null"
                              : undefined,
                  },
                  { origins: ORIGINS, challenges, keyOf: (each) => pairing.keyOf(each) },
                );
                const shouldAdmit =
                  door !== null &&
                  originCase === "own" &&
                  path === "connection" &&
                  nonceCase === "fresh" &&
                  idCase === "paired" &&
                  signer === "own-key";
                const label = `${host} ${originCase} ${path} ${nonceCase} ${idCase} ${signer}`;
                expect(answer.ok, label).toBe(shouldAdmit);
                if (answer.ok) {
                  admitted += 1;
                  expect(answer, label).toEqual({
                    ok: true,
                    browserId: pairedId,
                    origin: askedDoor.origin,
                  });
                }
                // A challenge opens one upgrade at most: the same request again is refused.
                if (answer.ok)
                  expect(
                    admitBrowser(
                      {
                        url: `${CONNECTION_PATH}?${query}`,
                        host: askedDoor.host,
                        origin: askedDoor.origin,
                      },
                      { origins: ORIGINS, challenges, keyOf: (each) => pairing.keyOf(each) },
                    ).ok,
                    `${label} again`,
                  ).toBe(false);
              }
    expect(cases).toBe(5 * 5 * 2 * 6 * 4 * 5);
    // Each door's own origin, with everything else right: the loopback and the tailnet name.
    expect(admitted).toBe(2);
    await pairing.saved();
    pairing.close();
  });
});
