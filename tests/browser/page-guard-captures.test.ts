import { expect, test } from "vitest";
import { commands } from "vitest/browser";
import type { GuardCaptureCase, GuardCaptureReading } from "../helpers/browserProvided";

/**
 * Allow once lasts while the captain holds the browser, so the crewmate never
 * drives a page with the camera on (docs/task-browser.md, "A site's asks").
 *
 * The rule, checked on every case below in a real Chromium page through
 * `pageGuardCaptures` (tests/helpers/pageGuardMedia.ts), whose own permission
 * stays granted so only the guard can end a track: once the captain gives
 * control back, no camera or microphone track the site got is live, however
 * it opened the device, copied the track or replaced its built-ins to be
 * handed the stream first. Until then the tracks work as in any browser, and
 * a track of no device is never ended.
 */

const WANTS: GuardCaptureCase["wants"][] = ["camera", "microphone", "both"];
const PATHS: GuardCaptureCase["path"][] = [
  "own",
  "frame's own",
  "borrowed from a frame",
  "webkitGetUserMedia",
  "getUserMedia",
];
const COPIES: GuardCaptureCase["copy"][] = [
  "none",
  "track clone",
  "copy of a copy",
  "stream clone",
  "element stream",
  "element stream made first",
  "element stream copied",
  "element moved to a frame",
  "borrowed from a frame",
  "borrowed from a window",
];
const TAMPERS: GuardCaptureCase["tamper"][] = [
  "stream then",
  "object then",
  "promise then",
  "promise constructor",
];
const TRACKS: Record<GuardCaptureCase["wants"], number> = { camera: 1, microphone: 1, both: 2 };

const plain = { copy: "none", tamper: "none", release: "after" } as const;

const copied: GuardCaptureCase[] = PATHS.flatMap((path) =>
  WANTS.flatMap((wants) => COPIES.map((copy) => ({ ...plain, path, wants, copy }))),
);
const tampered: GuardCaptureCase[] = PATHS.flatMap((path) =>
  TAMPERS.map((tamper) => ({ ...plain, path, wants: "both" as const, tamper })),
);
const opening: GuardCaptureCase[] = PATHS.map((path) => ({
  ...plain,
  path,
  wants: "both",
  release: "while opening",
}));

const all = (states: string[], state: string): boolean => states.every((each) => each === state);

const nothingLive = ({ after }: GuardCaptureReading): boolean =>
  all([...after.given, ...after.copies, ...after.taken], "ended") &&
  after.drawn.length === 2 &&
  all(after.drawn, "live");

/** What a site was given worked until the return, and heard it end as a device that went. */
const workedUntilThen = ({ case: { wants, copy }, error, before, after }: GuardCaptureReading) =>
  error === "" &&
  before.given.length === TRACKS[wants] &&
  all(before.given, "live") &&
  (copy === "none" || before.copies.length >= TRACKS[wants]) &&
  before.ended === 0 &&
  after.ended === TRACKS[wants];

const broken = (
  readings: GuardCaptureReading[],
  keeps: (reading: GuardCaptureReading) => boolean,
): string[] => readings.filter((reading) => !keeps(reading)).map((each) => JSON.stringify(each));

test("no camera or microphone track, nor any copy of one, is live after the captain gives control back", async () => {
  const readings = await commands.pageGuardCaptures(copied);
  expect(readings).toHaveLength(150);
  expect(broken(readings, (each) => nothingLive(each) && workedUntilThen(each))).toEqual([]);
  // A copy the page makes with its own document's functions works too.
  const own = readings.filter(
    ({ case: { path, copy } }) => path === "own" && !copy.startsWith("borrowed"),
  );
  expect(broken(own, ({ before }) => all(before.copies, "live"))).toEqual([]);
}, 120_000);

test("a page that replaced its built-ins to be handed the stream first keeps no live track", async () => {
  const readings = await commands.pageGuardCaptures(tampered);
  expect(readings).toHaveLength(20);
  // Both tracks reached the page, so a stream it took is one the return ends.
  expect(
    broken(readings, (each) => nothingLive(each) && each.before.taken.length >= TRACKS.both),
  ).toEqual([]);
}, 60_000);

test("a device still opening when the captain gives control back reaches the page as not allowed", async () => {
  const readings = await commands.pageGuardCaptures(opening);
  expect(readings).toHaveLength(5);
  expect(broken(readings, (each) => nothingLive(each) && each.error === "NotAllowedError")).toEqual(
    [],
  );
}, 60_000);
