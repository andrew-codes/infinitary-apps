import { mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { handedSettings } from "./claudeSettingsFile";

/**
 * INF-19705: where the client's own configuration file names another gateway
 * address or other headers, the person's go in a settings file of mode 0600,
 * named by its path.
 * `claudeAccess.test.ts` says which starts get a file and when it goes, and
 * `claudeAccess.integration.test.ts` runs the client on one.
 */

const SETTINGS = {
  apiKeyHelper: "~/bin/gateway-token --profile work",
  env: {
    ANTHROPIC_BASE_URL: "https://llm-gateway.example.com/team",
    ANTHROPIC_CUSTOM_HEADERS: 'X-Route: {"tier": "gold"}\r\nX-Note: caf\u00e9',
  },
};

/** A temporary folder of the case's own, as the app finds it on every system. */
function temporaryFolder(): string {
  const dir = scratchDir("infinitary-claude-settings-test-");
  for (const name of ["TMPDIR", "TEMP", "TMP"]) vi.stubEnv(name, dir);
  return dir;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("a client start's settings file", () => {
  it("holds the settings, at mode 0600, until it is removed", async () => {
    const temporary = temporaryFolder();
    const { settings, remove } = await handedSettings(SETTINGS);
    const file = settings as string;
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(SETTINGS);
    if (process.platform !== "win32") {
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(statSync(dirname(file)).mode & 0o777).toBe(0o700);
    }
    await remove();
    expect(readdirSync(temporary)).toEqual([]);
  });

  it("leaves nothing behind when it cannot be written", async () => {
    const temporary = temporaryFolder();
    const env = {
      toJSON: () => {
        throw new Error("ENOSPC: no space left on device, write");
      },
    } as unknown as Record<string, string>;
    await expect(handedSettings({ env })).rejects.toThrow("ENOSPC");
    expect(readdirSync(temporary)).toEqual([]);
  });

  it("takes away the file of an app that stopped first, and no running app's", async () => {
    const temporary = temporaryFolder();
    // No system numbers a process this high.
    const stopped = `infinitary-claude-settings-${2 ** 30}-5f0c`;
    const running = `infinitary-claude-settings-${process.ppid}-5f0c`;
    const others = ["infinitary-claude-settings-notes", "infinitary-step-1"];
    for (const name of [stopped, running, ...others]) mkdirSync(join(temporary, name));
    await (await handedSettings(SETTINGS)).remove();
    expect(readdirSync(temporary).sort()).toEqual([running, ...others].sort());
  });

  it.skipIf(process.platform === "win32")(
    "leaves a stopped app's file of another user",
    async () => {
      const temporary = temporaryFolder();
      const stopped = `infinitary-claude-settings-${2 ** 30}-5f0c`;
      mkdirSync(join(temporary, stopped));
      const user = process.getuid?.() ?? 0;
      const asked = vi.spyOn(process, "getuid").mockReturnValue(user + 1);
      try {
        await (await handedSettings(SETTINGS)).remove();
      } finally {
        asked.mockRestore();
      }
      expect(readdirSync(temporary)).toEqual([stopped]);
    },
  );
});
