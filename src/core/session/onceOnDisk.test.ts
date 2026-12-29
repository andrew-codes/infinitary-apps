import { expect, it } from "vitest";
import { deferred } from "../../../tests/helpers/deferred";
import { GITHUB_READ_TOOL, GITHUB_WRITE_TOOL } from "../pi/forgeTools";
import { onceOnDisk } from "./onceOnDisk";
import { bindTools } from "./tools";

// INF-19703's ask: "Once the app answers a write as saved ... that write is on disk and survives
// a power cut, without a freeze people would notice."

/** The real GitHub pair over `write`, each answering only once `disk` says so. */
function pair(disk: () => Promise<void>, write: () => Promise<string> = async () => "Written.") {
  const [read, change] = bindTools([GITHUB_READ_TOOL, GITHUB_WRITE_TOOL], {
    onGithubRead: async () => "Read.",
    onGithubWrite: write,
  }).map((tool) => onceOnDisk(tool, disk));
  if (!read || !change) throw new Error("Both tools are bound.");
  return { read, change };
}
const WRITE = { method: "POST", path: "/repos/acme/shop/issues", body: "{}" };

it("answers a change only once the disk holds it, and a read at once", async () => {
  const disk = deferred<void>();
  const { read, change } = pair(() => disk.promise);
  let answered = false;
  const writing = change.run(WRITE).then((output) => {
    answered = true;
    return output;
  });
  expect(JSON.stringify(await read.run({ path: "/repos/acme/shop" }))).toContain("Read.");
  await new Promise((resolve) => setImmediate(resolve));
  expect(answered).toBe(false);
  disk.resolve();
  expect(JSON.stringify(await writing)).toContain("Written.");
});

it("says so when the disk refuses, and passes the change's own refusal on without asking the disk", async () => {
  let asked = 0;
  const refusing = async () => {
    asked += 1;
    throw new Error("The disk did not confirm it.");
  };
  await expect(pair(refusing).change.run(WRITE)).rejects.toThrow("The disk did not confirm it.");
  expect(asked).toBe(1);
  const refused = pair(refusing, async () => {
    throw new Error("GitHub refused it.");
  });
  await expect(refused.change.run(WRITE)).rejects.toThrow("GitHub refused it.");
  expect(asked).toBe(1);
});
