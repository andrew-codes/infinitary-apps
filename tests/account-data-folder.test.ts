import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { accountDataFolder } from "../scripts/dispatch-corpus/userData.ts";
import { RELEASE_USER_DATA_FOLDER } from "../src/shared/userDataFolders.ts";
import { scratchDir } from "./helpers/scratchDirs";
import { withScratchHome } from "./helpers/scratchHome";

function keepAccounts(folder: string, ids: string[]): void {
  mkdirSync(join(folder, "accounts"), { recursive: true });
  writeFileSync(
    join(folder, "accounts", "registry.json"),
    JSON.stringify({
      version: 1,
      accounts: ids.map((id) => ({ id, providerId: "anthropic-claude" })),
    }),
  );
}

afterEach(() => vi.unstubAllEnvs());

describe("the app data folder an account evaluation opens", () => {
  it("finds an account kept only in the work folder of a computer that runs work", () => {
    vi.stubEnv("INFINITARY_USER_DATA_DIR", "");
    withScratchHome((appData) => {
      const home = join(appData, RELEASE_USER_DATA_FOLDER);
      keepAccounts(home, ["acct_window"]);
      keepAccounts(join(home, "work"), ["acct_crew", "acct_other"]);
      expect(accountDataFolder(["acct_crew", "acct_other"])).toBe(join(home, "work"));
      expect(accountDataFolder(["acct_window"])).toBe(home);
    });
  });

  it("refuses an account no folder holds, naming each folder read and how to name another", () => {
    vi.stubEnv("INFINITARY_USER_DATA_DIR", "");
    withScratchHome((appData) => {
      const home = join(appData, RELEASE_USER_DATA_FOLDER);
      keepAccounts(join(home, "work"), ["acct_crew"]);
      let message = "";
      try {
        accountDataFolder(["acct_crew", "acct_gone"]);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toContain("acct_gone");
      expect(message).toContain(`read ${home} and ${join(home, "work")}`);
      expect(message).toContain("--user-data DIR or INFINITARY_USER_DATA_DIR");
    });
  });

  it("reads only the folder INFINITARY_USER_DATA_DIR names", () => {
    const named = scratchDir("infinitary-named-data-");
    keepAccounts(join(named, "work"), ["acct_crew"]);
    vi.stubEnv("INFINITARY_USER_DATA_DIR", named);
    expect(() => accountDataFolder(["acct_crew"])).toThrow(`read ${named}.`);
    keepAccounts(named, ["acct_crew"]);
    expect(accountDataFolder(["acct_crew"])).toBe(named);
  });
});
