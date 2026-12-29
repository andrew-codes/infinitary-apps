import { decode } from "@toon-format/toon";
import { expect, it, vi } from "vitest";
import { channelFixture, shell } from "../../../tests/helpers/axiChannelFixture";
import { bundleAxiProcess } from "../../../tests/helpers/axiProcessBundle";
import { deferred } from "../../../tests/helpers/deferred";
import type { ShareAnswer, TaskShare } from "../listings/shareCommand";
import { SHELL_CAP_ENV } from "./channel";

/**
 * A bug the share journey showed on a slow runner: an answer past the
 * shell's limit is kept for the task's next command, and the share command
 * dropped it there and said to run the same command again, so a draft that
 * is always slow could never be read. Through the real launcher, channel and
 * command process; the share behind them answers when the test says.
 */
const { openChannel } = channelFixture(bundleAxiProcess);
const LIMIT = { [SHELL_CAP_ENV]: "1500" };

it("hands a slow draft's answer to the next share command once, and says that command was not run", async () => {
  const kept = deferred<ShareAnswer>();
  const draft = vi
    .fn<TaskShare["draft"]>()
    .mockReturnValueOnce(kept.promise)
    .mockResolvedValue({ data: { ask: "wa6b5a4c3d2e1f" } });
  const share = { draft } as unknown as TaskShare;
  const granted = (await openChannel()).grant("task-a", { share });
  const run = (...args: string[]) => shell(granted, args, LIMIT, "infinitary-share-axi");
  const drafting = ["draft", "--folder", "/x/clock", "--name", "Tokyo", "--license", "MIT"];
  const again = () => run(...drafting, "--description", "Shows the time in Tokyo.");

  const slow = await again();
  expect(slow.exitCode).toBe(0);
  expect(decode(slow.stdout)).toMatchObject({ running: "draft" });

  const early = await run("status");
  expect(early.exitCode).toBe(1);
  expect(decode(early.stdout)).toMatchObject({ code: "BUSY" });

  // The copy was edited meanwhile: this second draft reads the first one's answer.
  kept.resolve({ data: { ask: "wa1f2e3d4c5b6a" } });
  const read = await again();
  expect(read.exitCode).toBe(0);
  expect(read.stdout).toContain("Your earlier draft finished, so this command was not run");
  expect(read.stdout).toContain("ask: wa1f2e3d4c5b6a");
  expect(draft).toHaveBeenCalledTimes(1);

  expect(decode((await again()).stdout)).toMatchObject({ ask: "wa6b5a4c3d2e1f" });
  expect(draft).toHaveBeenCalledTimes(2);
});

it("tells a task whose status is slow to run status, and never not to", async () => {
  const kept = deferred<ShareAnswer>();
  const share = { status: () => kept.promise } as unknown as TaskShare;
  const granted = (await openChannel()).grant("task-a", { share });
  const status = () => shell(granted, ["status"], LIMIT, "infinitary-share-axi");

  expect(decode((await status()).stdout)).toMatchObject({
    running: "status",
    help: ["Run `infinitary-share-axi status` to read its answer once it finishes"],
  });
  kept.resolve({ data: { state: "listed" } });
  expect(decode((await status()).stdout)).toMatchObject({ state: "listed" });
});
