import { setCurrentLanguage } from "@shared/i18n/current";
import { SOURCE_LANGUAGE } from "@shared/i18n/languages";
import { expect, it, onTestFinished } from "vitest";
import { connectClient } from "../../../tests/helpers/connectionClient";
import { home } from "../../../tests/helpers/connectionHome";
import { HomeLink } from "../devices/homeLink";
import type { CoreDispatch } from "../dispatcher";
import { onceOnDisk } from "../dispatcher/onceOnDisk";

/**
 * INF-19703's ask, "Once the app answers a write as saved, or tells a work computer its events are
 * kept, that write is on disk", and its review: a change that is made while the disk refuses crossed
 * as a refusal, so a window put a sent message back in the box. Over the real link and the real
 * home connection; the disk's refusal is the real one a dispatch meets (`onceOnDisk`).
 */

const NOT_CONFIRMED =
  "This change is made, but the disk did not confirm it was saved. A power cut could undo it.";

const refusingHome = () => {
  setCurrentLanguage(SOURCE_LANGUAGE);
  return home({
    dispatch: onceOnDisk(
      (async (channel) => {
        if (channel === "inf:converse") return { text: "" };
        if (channel === "inf:work:progress") return { text: "Noted." };
        throw new Error("That card is closed.");
      }) as CoreDispatch,
      async () => {
        throw new Error("EIO: i/o error, fsync");
      },
    ),
  });
};

it("answers a view with the change made, and tells its window the disk did not confirm the save", async () => {
  const at = await refusingHome();
  const heard: string[] = [];
  const link = new HomeLink({
    grant: await at.join(),
    onPush: () => {},
    onSaveUnconfirmed: () => heard.push("not on disk"),
    retryMs: [20],
    pingMs: 60_000,
  });
  onTestFinished(() => link.close());
  link.start();
  await expect.poll(() => link.state().contact, { timeout: 4_000, interval: 10 }).toBe("in-reach");

  await expect(
    link.invoke("inf:converse", ["Keep Friday free for the launch review"]),
  ).resolves.toEqual({ text: "" });
  expect(heard).toEqual(["not on disk"]);

  // A refusal is no change, so it stays a refusal and says nothing of the disk.
  await expect(link.invoke("inf:cards:close", ["c-chart"])).rejects.toThrow("That card is closed.");
  expect(heard).toEqual(["not on disk"]);
});

it("refuses a computer that runs work, so it keeps what it told and tells it again", async () => {
  const at = await refusingHome();
  const work = await connectClient(await at.join("work", "Mini"));
  await expect(
    work.invoke("inf:work:progress", [{ task: "t1", callId: "c1", text: "Started." }]),
  ).rejects.toThrow(NOT_CONFIRMED);
});
