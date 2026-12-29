import { createDecipheriv } from "node:crypto";

/**
 * A link's own preview as the share service reads it, by the service's own format (the infinitary-infra repository's
 * `docs/share-service.md`, "A link's own preview"): AES-128-GCM under the code in the link's address, the nonce first
 * and the tag last; inside, the words' length in two bytes, the words as JSON, then the JPEG.
 */
export function openedPreview(sealed: Buffer, url: string) {
  const code = Buffer.from(new URL(url).pathname.split("/")[3] ?? "", "base64url");
  const cipher = createDecipheriv("aes-128-gcm", code, sealed.subarray(0, 12));
  cipher.setAuthTag(sealed.subarray(-16));
  const plain = Buffer.concat([cipher.update(sealed.subarray(12, -16)), cipher.final()]);
  const length = plain.readUInt16BE(0);
  const words = plain.subarray(2, 2 + length).toString("utf8");
  return {
    words,
    said: JSON.parse(words) as { title: string; titleOnX: string; description: string },
    picture: plain.subarray(2 + length),
  };
}
