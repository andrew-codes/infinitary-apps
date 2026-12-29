import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { AdbAnswer, AdbLink } from "../scripts/android-adb-link.ts";
import { finishBoot, readPictures } from "../scripts/android-play-capture.ts";

// The ask (INF-16913's answer, "fix six flakes nobody owns"): the Play listing capture failed twice in run 51301919616
// at a moment the hosted emulator's adb link closed. The foldable_1_1 job's Android CLI gave up its boot wait at
// "'closed' error on device serial #emulator-5554 executing service 'shell,v2:getprop sys.boot_completed'", and the
// medium_phone job's capture passed but its pictures arrived cut short ("tar: Unexpected EOF in archive").

const answer = (stdout: string | Buffer, status: number | null = 0): AdbAnswer => {
  const bytes = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
  return {
    status,
    stdout: bytes.toString("utf8"),
    stderr: status === 0 ? "" : "error: closed",
    bytes,
  };
};

/** An emulator whose answers come in turn for each command, and a watch that saw a drop or not. */
function emulator(answers: Record<string, AdbAnswer[]>, dropped: boolean) {
  const asked: string[] = [];
  let clock = 0;
  const link: AdbLink = {
    run: async (args) => {
      const command = args.join(" ");
      asked.push(command);
      const key = Object.keys(answers).find((start) => command.startsWith(start));
      const queue = key === undefined ? undefined : answers[key];
      if (queue === undefined || queue.length === 0)
        throw new Error(`No answer for adb ${command}`);
      const next = queue.length > 1 ? queue.shift() : queue[0];
      if (next === undefined) throw new Error(`No answer for adb ${command}`);
      return next;
    },
    droppedSince: () => dropped,
    now: () => (clock += 1000),
  };
  return { link, asked };
}

// One language's pictures as `PlayListingCapture` leaves them, a PNG and its caption (tests/fixtures/android-play-capture).
const archive = readFileSync(
  new URL("./fixtures/android-play-capture/pictures.tar", import.meta.url),
);
const digest = `${createHash("sha256").update(archive).digest("hex")}  -\n`;
const cutShort = archive.subarray(0, 2048);

const listed = {
  "shell run-as com.getinfinitary.app sh -c 'if [ -d": [answer("yes\n")],
  "shell run-as com.getinfinitary.app sh -c 'tar": [answer(digest)],
};

describe("the Play capture's pictures through the adb link", () => {
  it("reads them again once the emulator is back when they arrived cut short during a drop", async () => {
    const { link, asked } = emulator(
      {
        ...listed,
        "exec-out": [answer(cutShort), answer(archive)],
        "wait-for-device": [answer("")],
      },
      true,
    );
    expect(await readPictures(link)).toEqual(archive);
    expect(asked.filter((command) => command.startsWith("exec-out"))).toHaveLength(2);
    expect(asked).toContain("wait-for-device");
  });

  it("fails, naming what arrived, when they arrived cut short while the link held", async () => {
    const { link, asked } = emulator(
      { ...listed, "exec-out": [answer(cutShort), answer(archive)] },
      false,
    );
    await expect(readPictures(link)).rejects.toThrow(
      `The pictures arrived as 2048 bytes with digest ${createHash("sha256").update(cutShort).digest("hex")}`,
    );
    expect(asked.filter((command) => command.startsWith("exec-out"))).toHaveLength(1);
  });

  it("reads them only once when they arrive whole", async () => {
    const { link, asked } = emulator({ ...listed, "exec-out": [answer(archive)] }, false);
    expect(await readPictures(link)).toEqual(archive);
    expect(asked.filter((command) => command.startsWith("exec-out"))).toHaveLength(1);
  });

  it("answers none when the capture left no pictures", async () => {
    const { link, asked } = emulator(
      { "shell run-as com.getinfinitary.app sh -c 'if [ -d": [answer("no\n")] },
      false,
    );
    expect(await readPictures(link)).toBeUndefined();
    expect(asked).toHaveLength(1);
  });
});

describe("the emulator's boot after the Android CLI gave up its wait", () => {
  it("finishes once the emulator says it booted, through a closed link", async () => {
    const { link, asked } = emulator(
      { "shell getprop sys.boot_completed": [answer("", 1), answer("\n"), answer("1\n")] },
      false,
    );
    await finishBoot(link, async () => {});
    expect(asked).toEqual(Array(3).fill("shell getprop sys.boot_completed"));
  });

  it("fails when the emulator never says it booted within the CLI's own wait", async () => {
    const { link } = emulator({ "shell getprop sys.boot_completed": [answer("", 1)] }, false);
    await expect(finishBoot(link, async () => {}, 240_000)).rejects.toThrow(
      "The emulator did not finish booting within 240 s",
    );
  });
});
