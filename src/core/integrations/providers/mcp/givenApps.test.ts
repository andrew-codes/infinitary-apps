import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { scratchDir } from "../../../../../tests/helpers/scratchDirs";
import type { IntegrationKeys } from "../../secrets";
import { givenSignIn, type McpGivenApp, McpGivenApps } from "./givenApps";

// Intent: INF-17634, "an MCP server's own app secret": a kept secret waits
// for the sign-in that uses it, and no copy of it outlives its use
// (docs/secrets.md, "The other places a key goes"). The files are real; the
// Secrets that forgets a copy is a stand-in that notes which.
const DAY = 24 * 60 * 60 * 1000;
const GIVEN_AT = 1_798_000_000_000;

function app(clientKey: string, server?: string): McpGivenApp {
  return {
    ...(server ? { server } : {}),
    address: `https://${server ?? "new"}.example.com/mcp`,
    issuer: "https://sign-in.example.com",
    token: "https://sign-in.example.com/token",
    clientId: "1234567890.0987654321",
    clientAuth: "client_secret_basic",
    clientKey,
    givenAt: GIVEN_AT,
  };
}

function bench(root = scratchDir("mcp-given-apps-")) {
  const forgotten: string[] = [];
  const forgetHidden = vi.fn(async (ref: string) => {
    forgotten.push(ref);
    return true;
  });
  const open = () => new McpGivenApps(root, () => ({ forgetHidden }) as never as IntegrationKeys);
  return { forgotten, open, file: join(root, "mcp-given-apps.json") };
}

describe("an app's secret given before its sign-in", () => {
  it("is found again after a restart, and a later one for that server replaces it", async () => {
    const h = bench();
    await h.open().take(app("first", "notes"));
    await h.open().take(app("beside"));
    const again = h.open();
    expect(again.of("notes", "https://anything.example.com")?.clientKey).toBe("first");
    expect(again.of(undefined, "https://new.example.com/mcp")?.clientKey).toBe("beside");
    await again.take(app("second", "notes"));
    expect(h.forgotten).toEqual(["first"]);
    expect(
      h
        .open()
        .all()
        .map((one) => one.clientKey),
    ).toEqual(["beside", "second"]);
  });

  it("belongs to the sign-in that used it, which keeps the copy", async () => {
    const h = bench();
    const apps = h.open();
    const used = app("used", "notes");
    await apps.take(used);
    await apps.take(app("waiting", "mail"));
    apps.signedIn([givenSignIn("notes", used)]);
    expect(h.open().names("used")).toBe(false);
    expect(h.open().names("waiting")).toBe(true);
    expect(h.forgotten).toEqual([]);
  });

  it("is forgotten once its server is gone, or after 30 days with no sign-in", async () => {
    const h = bench();
    const apps = h.open();
    await apps.take(app("removed", "mail"));
    await apps.take(app("kept", "notes"));
    await apps.sweep([{ id: "notes" }], GIVEN_AT + 30 * DAY);
    expect(h.forgotten).toEqual(["removed"]);
    await apps.sweep([{ id: "notes" }], GIVEN_AT + 30 * DAY + 1);
    expect(h.forgotten).toEqual(["removed", "kept"]);
    expect(h.open().all()).toEqual([]);
  });

  it("takes none while its file cannot be read whole, and leaves the file as it is", async () => {
    const h = bench();
    writeFileSync(h.file, '{"apps":[{"newer":true}]}');
    const apps = h.open();
    expect(apps.readWhole).toBe(false);
    await expect(apps.take(app("late", "notes"))).rejects.toThrow();
    expect(readFileSync(h.file, "utf8")).toBe('{"apps":[{"newer":true}]}');
  });
});
