import { createRequire } from "node:module";
import { afterAll, expect, it, vi } from "vitest";
import { cache } from "./cache";

it("shares loaded code without changing process state", async () => {
  expect(++cache.visits).toBeGreaterThan(0);
  if (process.env.INFINITARY_FIXTURE_STATE_LEAK === "env")
    process.env.INFINITARY_LEAK_SENTINEL = "leak";
  // The Claude SDK's own import-time write.
  if (process.env.INFINITARY_FIXTURE_STATE_LEAK === "sdk-cwd")
    process.env.NoDefaultCurrentDirectoryInExePath = "1";
  if (process.env.INFINITARY_FIXTURE_STATE_LEAK === "clock") Date.now = () => 0;
  // electron-builder's builder-util installs source-map-support when it loads.
  if (process.env.INFINITARY_FIXTURE_STATE_LEAK === "stack") {
    const require = createRequire(import.meta.url);
    createRequire(require.resolve("electron-builder/package.json"))("builder-util");
  }
  if (process.env.INFINITARY_FIXTURE_STATE_LEAK === "fs-spy") {
    vi.doMock("node:fs", { spy: true });
    await import("node:fs");
  }
});
afterAll(() => {
  if (process.env.INFINITARY_FIXTURE_STATE_LEAK === "teardown")
    process.env.INFINITARY_LEAK_SENTINEL = "leak";
});
