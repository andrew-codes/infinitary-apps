import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { scratchDir } from "../../../tests/helpers/scratchDirs";
import { JOINING_FILE } from "../homeMove/joinHere";
import { dropLeftCopy } from "./leftCopy";
import { TAKE_OVER_ANSWER, TAKE_OVER_ASK } from "./takeOver";

/**
 * INF-18873 (outside report #2384), formal verification, bounded check. Rule:
 * the copy goes exactly when this computer holds no grant, no join is
 * unsettled and no run works from the folder, and nothing else beside it is
 * ever touched; so a copy kept for another home, or one a takeover may still
 * start from, always stays.
 */

const GRANTS = {
  none: null,
  "another home's": JSON.stringify({ version: 1, grant: { deviceId: "d1" } }),
  "one that cannot be read": "{",
};
const RUNS = ["none", "ended", "live"] as const;
const ASK = "1d7c3a8e-2f4b-4c6d-8e9f-0a1b2c3d4e5f";

it("deletes the copy only with no grant, no unsettled join and no run on the folder", async () => {
  const gone: string[] = [];
  for (const [grant, text] of Object.entries(GRANTS))
    for (const joining of [false, true])
      for (const run of RUNS)
        for (const takeover of ["none", "running", "started"]) {
          const homeData = scratchDir("infinitary-left-copy-");
          const workDir = join(homeData, "work");
          const key = join(workDir, "standby", "copy", "devices", "home-key.pem");
          mkdirSync(join(key, ".."), { recursive: true });
          writeFileSync(key, "a key");
          const beside = {
            [join(homeData, "firstmate.db")]: "the live record",
            [join(workDir, "installed.json")]: "{}",
            ...(text === null ? {} : { [join(workDir, "home.json")]: text }),
            ...(joining ? { [join(homeData, JOINING_FILE)]: "{}" } : {}),
            ...(takeover === "none"
              ? {}
              : {
                  [join(workDir, TAKE_OVER_ASK)]: JSON.stringify({ version: 1, id: ASK, at: 1 }),
                  [join(workDir, TAKE_OVER_ANSWER)]: JSON.stringify({
                    version: 1,
                    id: ASK,
                    state: takeover,
                    text: "",
                  }),
                }),
            ...(run === "live" ? { [join(workDir, "running.lock")]: `${process.ppid}\n` } : {}),
          };
          for (const [file, body] of Object.entries(beside)) writeFileSync(file, body);
          // A run that crashed leaves its lock, naming a process that is gone.
          if (run === "ended") writeFileSync(join(workDir, "running.lock"), "2147483646\n");

          await dropLeftCopy(homeData, () => {});

          const state = `grant ${grant}, joining ${joining}, run ${run}, takeover ${takeover}`;
          for (const [file, body] of Object.entries(beside))
            expect([state, file, readFileSync(file, "utf8")]).toEqual([state, file, body]);
          if (!existsSync(join(workDir, "standby"))) gone.push(state);
          else expect([state, readFileSync(key, "utf8")]).toEqual([state, "a key"]);
        }
  // With the grant gone a takeover has arrived, whatever its last answer says (`finishHandOver`).
  expect(gone).toEqual(
    ["none", "ended"].flatMap((run) =>
      ["none", "running", "started"].map(
        (takeover) => `grant none, joining false, run ${run}, takeover ${takeover}`,
      ),
    ),
  );
});
