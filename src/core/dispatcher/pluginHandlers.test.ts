import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CoreServices } from "../coreServices";
import type { HostCapabilities } from "../host";
import { pluginHandlers } from "./pluginHandlers";

// The panel library is read once a run and read again after a read failed
// (the split of `src/core/dispatcher.ts` keeps this behavior).
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function libraryWith(bytes: string, pinnedBytes = bytes) {
  const dir = mkdtempSync(join(tmpdir(), "plugin-lib-"));
  dirs.push(dir);
  writeFileSync(join(dir, "react.mjs"), bytes);
  const pin = `sha256-${createHash("sha256").update(pinnedBytes).digest("base64")}`;
  return { dir, pins: { "react.mjs": pin } };
}

function handlersFor(lib: { dir: string; pins: Record<string, string> }) {
  const host = { app: { version: "1.2.3" }, frameLib: lib } as unknown as HostCapabilities;
  return pluginHandlers({} as CoreServices, host, () => {
    throw new Error("a library read never dispatches");
  });
}

describe("plugin library handler", () => {
  it("answers the pinned files for this build's version only", async () => {
    const handlers = handlersFor(libraryWith("export default 1;"));
    const answer = await handlers["inf:plugins:library"]({ version: "1.2.3" });
    expect(answer?.files.map((file) => file.path)).toEqual(["react.mjs"]);
    expect(Buffer.from(answer?.files[0]?.data ?? "", "base64").toString()).toBe(
      "export default 1;",
    );
    expect(await handlers["inf:plugins:library"]({ version: "9.9.9" })).toBeNull();
  });

  it("reads the library again after a read that failed", async () => {
    const lib = libraryWith("export default 1;", "export default 2;");
    const handlers = handlersFor(lib);
    await expect(handlers["inf:plugins:library"]({ version: "1.2.3" })).rejects.toThrow(
      "react.mjs",
    );
    writeFileSync(join(lib.dir, "react.mjs"), "export default 2;");
    const answer = await handlers["inf:plugins:library"]({ version: "1.2.3" });
    expect(answer?.files).toHaveLength(1);
  });
});
