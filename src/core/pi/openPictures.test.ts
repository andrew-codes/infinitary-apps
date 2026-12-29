import { createHash } from "node:crypto";
import { dirname } from "node:path";
import { getHeapSpaceStatistics, getHeapStatistics, setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { afterEach, expect, it } from "vitest";
import { type CodexRequest, codexImageBackend } from "../../../tests/helpers/codexImageBackend";
import { customPicture } from "../../../tests/helpers/customPictures";
import { pictureCrewmate } from "../../../tests/helpers/pictureCrewmate";
import type { TaskRecord } from "../storage/taskRecords";
import { CrewTranscripts } from "../tasks/crewTranscript";
import { catalogRefreshesSettled } from "./modelRuntime";

/**
 * Outside report #3099: crewmates on a Codex account made many pictures, and
 * the background process, which held each one for the rest of the
 * conversation several times over, ran out of memory, then again on the
 * restart that opened the same conversations. Its goal: memory at rest no
 * longer grows by a picture's size, and every picture a request or a page
 * needs is still read from disk. A real crewmate session makes real pictures
 * with `generate_image` over a stand-in for the Codex socket.
 */

setFlagsFromString("--expose-gc");
const collect = runInNewContext("gc") as () => void;

const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0).reverse()) await close();
  await catalogRefreshesSettled();
});

/**
 * The bytes held by what is as large as a picture: a string that large has a space of its own on
 * the heap, or lies outside it, apart from the code a first use compiles.
 */
function largeBytes(): number {
  collect();
  const spaces = getHeapSpaceStatistics().filter((space) =>
    space.space_name.includes("large_object"),
  );
  return (
    getHeapStatistics().external_memory +
    spaces.reduce((sum, space) => sum + space.space_used_size, 0)
  );
}

/** What is held once the work before has let go: the reading five in a row agree on. */
async function settled(): Promise<number> {
  let held = largeBytes();
  for (let same = 0; same < 5; ) {
    await new Promise((resolve) => setTimeout(resolve, 20));
    const now = largeBytes();
    same = now === held ? same + 1 : 0;
    held = now;
  }
  return held;
}

/** Waits until less than `size` more than `before` is held: a turn's last steps let go after it answers. */
const expectNoneHeld = (before: number, size: number, when: string) =>
  expect.poll(() => largeBytes() - before, { timeout: 10_000, message: when }).toBeLessThan(size);

const nameOf = (url: string) => createHash("sha256").update(url).digest("hex");

/** The pictures a request carries, in order, by their bytes. */
function picturesIn(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  const { type, image_url } = value as { type?: string; image_url?: string };
  if (type === "input_image") return [nameOf(String(image_url))];
  return Object.values(value).flatMap(picturesIn);
}

/** The refs of the pictures a transcript's lines show, in order. */
function picturesShown(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  const { ref, mimeType } = value as { ref?: string; mimeType?: string };
  if (typeof ref === "string" && typeof mimeType === "string") return [ref];
  return Object.values(value).flatMap(picturesShown);
}

it("holds no made picture in memory, and sends and shows each from its file", async () => {
  const pictures = Array.from({ length: 10 }, (_, n) => customPicture(1200 + n, 1200));
  const names = pictures.map((data) => nameOf(`data:image/png;base64,${data}`));
  const size = pictures[0]?.length ?? 0;
  expect(size).toBeGreaterThan(1_500_000);
  const files = pictures.map((data) => Buffer.from(data, "base64"));
  pictures.length = 0;

  let made = 0;
  let wanted = 2;
  const sent: { continued: boolean; pictures: string[] }[] = [];
  const isPicture = (request: CodexRequest) =>
    (request.tools as { type?: string }[] | undefined)?.[0]?.type === "image_generation";
  const { requests, runtime } = await codexImageBackend(
    (request) => {
      // The stand-in shares this process, so it keeps what a request said, never the request.
      requests.length = 0;
      if (isPicture(request)) return { kind: "picture", png: files[made++] as Buffer };
      sent.push({
        continued: typeof request.previous_response_id === "string",
        pictures: picturesIn(request.input),
      });
      if (made >= wanted) return { kind: "done" };
      return { kind: "call", args: { prompt: `Picture ${made}`, path: `art/${made}.png` } };
    },
    (close) => closers.push(close),
  );

  const first = await pictureCrewmate(runtime);
  first.events.length = 0;
  const file = () => first.session.recordPath() as string;
  const pages = new CrewTranscripts({ recordDirOf: () => dirname(file()) });
  const task = { id: "task-1", worktreeDir: first.cwd } as TaskRecord;
  const read = () => pages.of(task, [], false).lines;

  await first.session.prompt("Make two pictures.");
  read();
  first.events.length = 0;
  requests.length = 0;
  const two = await settled();

  wanted = 10;
  await first.session.prompt("Make eight more.");
  read();
  first.events.length = 0;
  requests.length = 0;
  expect(made).toBe(10);
  await expectNoneHeld(two, size, "eight more pictures made");

  // Each request went on from the last, carrying only the picture made since.
  expect(sent.map((request) => request.continued)).toEqual(sent.map((_, at) => at > 0));
  expect(sent.flatMap((request) => request.pictures)).toEqual(names);
  // The task's page shows every one.
  const shown = picturesShown(read()).map((ref) => pages.picture(task, ref));
  expect(shown.map((one) => nameOf(`data:${one?.mimeType};base64,${one?.data}`))).toEqual(names);
  shown.length = 0;

  // Opened again after a restart, the conversation goes out whole, picture for picture.
  await first.close();
  const before = await settled();
  const again = await pictureCrewmate(runtime, { resume: file() });
  closers.push(again.close);
  await expectNoneHeld(before, size, "ten pictures opened again");
  sent.length = 0;
  await again.session.prompt("What did you make?");
  expect(sent).toEqual([{ continued: false, pictures: names }]);
  again.events.length = 0;
  requests.length = 0;
  await expectNoneHeld(before, size, "all ten sent again");
}, 120_000);
