import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { sha256Hex, sha256Pin } from "../ios/Infinitary/CardRuntime/sha256";

// INF-17658's plan, section 3: a card's library "pins its hash as for inline scripts" on the phones too,
// where the page hashes a long library itself; a wrong hash would keep the library from ever running.
it("hashes as the platform does, at every length around a block and for a long library's text", () => {
  for (let length = 0; length <= 130; length += 1) {
    const bytes = Uint8Array.from({ length }, (_, at) => (at * 37 + length) & 255);
    expect(sha256Hex(bytes), `${length} bytes`).toBe(
      createHash("sha256").update(bytes).digest("hex"),
    );
  }
  const text = 'var words = "潮汐 😀 </script>";\r\n'.repeat(40_000);
  expect(sha256Pin(text)).toBe(
    `sha256-${createHash("sha256").update(text, "utf8").digest("base64")}`,
  );
});
