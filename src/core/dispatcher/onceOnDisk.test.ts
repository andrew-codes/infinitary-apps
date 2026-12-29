import { setCurrentLanguage } from "@shared/i18n/current";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import type { CoreInvokeChannel } from "@shared/ipc";
import { expect, it } from "vitest";
import { deferred } from "../../../tests/helpers/deferred";
import type { CoreDispatch } from "../dispatcher";
import { onceOnDisk, SaveUnconfirmed } from "./onceOnDisk";

// INF-19703's ask: "Once the app answers a write as saved ... that write is on disk and survives
// a power cut, without a freeze people would notice."

/** What `channel` is answered with, while the disk still syncs. */
async function whileSyncing(channel: CoreInvokeChannel): Promise<"answered" | "waits"> {
  const disk = deferred<void>();
  let state: "answered" | "waits" = "waits";
  const dispatch = onceOnDisk((async () => ({})) as unknown as CoreDispatch, () => disk.promise);
  const answer = dispatch(channel, []).then(() => {
    state = "answered";
  });
  await new Promise((resolve) => setImmediate(resolve));
  const seen = state;
  disk.resolve();
  await answer;
  return seen;
}

it("answers a change only once the disk holds it, and a read and a running turn's events at once", async () => {
  expect(await whileSyncing("inf:cards:act")).toBe("waits");
  expect(await whileSyncing("inf:work:progress")).toBe("waits");
  expect(await whileSyncing("inf:app:healthcheck")).toBe("answered");
  // What these say is kept waits in `PlacedRequests` (placedKeptOnDisk.bounded.test.ts).
  expect(await whileSyncing("inf:work:events")).toBe("answered");
});

it("says the change is made but not confirmed when the disk refuses, and passes the change's own refusal on", async () => {
  setCurrentLanguage(SOURCE_LANGUAGE);
  const refusing = async () => {
    throw new Error("EIO: i/o error, fsync");
  };
  const made = onceOnDisk(
    (async () => ({ closed: "c-chart" })) as unknown as CoreDispatch,
    refusing,
  );
  const said = await made("inf:cards:act", []).catch((error: unknown) => error);
  expect(said).toBeInstanceOf(SaveUnconfirmed);
  expect(said).toMatchObject({
    message:
      "This change is made, but the disk did not confirm it was saved. A power cut could undo it.",
    // What the change answered, which a window shows as made.
    value: { closed: "c-chart" },
  });
  const refused = onceOnDisk(
    (async () => {
      throw new Error("That card is closed.");
    }) as unknown as CoreDispatch,
    refusing,
  );
  await expect(refused("inf:cards:act", [])).rejects.toThrow("That card is closed.");
});
