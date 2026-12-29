import { describe, expect, it } from "vitest";
import {
  base64url,
  fromBase64url,
  newShareKey,
  seal,
  sealJson,
  shareKeys,
  unseal,
  unsealJson,
  voteDigest,
} from "./sealing";
import { readShareLink, voteDigests } from "./sharedCard";

// The captain's answer "sealed=all" on INF-14427: the share service can read nothing, so everything is sealed with
// keys from the link's own key, which travels only after #.

describe("sealing a shared card", () => {
  it("opens with the link's key and with nothing else", async () => {
    const keys = await shareKeys(newShareKey());
    const sealed = await seal(keys.card, new TextEncoder().encode("Approve and build"));
    expect(new TextDecoder().decode(await unseal(keys.card, sealed))).toBe("Approve and build");
    // Another link's key, the same link's note key, and one changed byte all fail.
    expect(await unseal((await shareKeys(newShareKey())).card, sealed)).toBeUndefined();
    expect(await unseal(keys.note, sealed)).toBeUndefined();
    const changed = sealed.slice();
    changed[20] = (changed[20] ?? 0) ^ 1;
    expect(await unseal(keys.card, changed)).toBeUndefined();
  });

  it("seals the same words differently each time", async () => {
    const keys = await shareKeys(newShareKey());
    const note = { text: "Sealed is the point.", version: 1 };
    const first = await sealJson(keys.note, note);
    expect(await sealJson(keys.note, note)).not.toBe(first);
    expect(await unsealJson(keys.note, first)).toEqual(note);
    expect(first).not.toContain("Sealed");
  });

  it("digests a vote the same way in every browser of a link, and apart in another link", async () => {
    const key = newShareKey();
    const one = await shareKeys(key);
    const again = await shareKeys(Uint8Array.from(key));
    const other = await shareKeys(newShareKey());
    const subject = { kind: "one", name: "sealed", value: "all" } as const;
    expect(await voteDigests(one, subject)).toEqual(await voteDigests(again, subject));
    expect((await voteDigests(other, subject)).q).not.toBe((await voteDigests(one, subject)).q);
    // A tick of a several-answer question is its own question, so ticks on two options count apart.
    const tickA = await voteDigests(one, { kind: "tick", name: "sealed", value: "all" });
    const tickB = await voteDigests(one, { kind: "tick", name: "sealed", value: "title" });
    expect(tickA.q).not.toBe(tickB.q);
    expect(tickA.o).toBe(tickB.o);
    // Every digest is the 43 characters the service takes.
    expect(await voteDigest(one.vote, "buttons")).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("reads base64url both ways and refuses anything else", () => {
    const bytes = Uint8Array.from([0, 251, 255, 62, 63]);
    expect(base64url(bytes)).toBe("APv_Pj8");
    expect(fromBase64url("APv_Pj8")).toEqual(bytes);
    expect(fromBase64url("AP+/Pj8")).toBeUndefined();
  });
});

describe("reading a shared link", () => {
  const id = "Q2FyZC1saW5rLWlkLTAwMQ";
  const key = "A".repeat(43);
  it("takes the id from the path and the key from after #", () => {
    expect(readShareLink(`/c/${id}`, `#${key}`)).toEqual({ id, key });
  });
  it("is incomplete without its key or with a cut one", () => {
    // A link with a preview of its own carries that preview's code after its id; the page opens the same card.
    const code = "Mdsu3ivMZ7Y8ByRGfEFT5A";
    expect(readShareLink(`/c/${id}/${code}`, `#${key}`)).toEqual({ id, key });
    expect(readShareLink(`/c/${id}/${code}x`, `#${key}`)).toEqual({ incomplete: true });
    expect(readShareLink(`/c/${id}`, "")).toEqual({ incomplete: true });
    expect(readShareLink(`/c/${id}`, `#${key.slice(1)}`)).toEqual({ incomplete: true });
    expect(readShareLink(`/c/${id.slice(2)}`, `#${key}`)).toEqual({ incomplete: true });
  });
});
