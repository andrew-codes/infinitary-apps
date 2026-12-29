import { describe, expect, it } from "vitest";
import { CaptureIds, openingConstraints } from "./captureConstraints";

/**
 * The approved plan for a card's camera and microphone: 640 by 480 at 30 a
 * second unless the card asks for more, up to 1280 by 720, and the web's own
 * width, height, frameRate and facingMode honored.
 */
describe("openingConstraints", () => {
  it("opens 640 by 480 at 30 a second when a card names no size", () => {
    expect(openingConstraints("camera", { facingMode: "user" })).toEqual({
      facingMode: "user",
      width: { ideal: 640, max: 1280 },
      height: { ideal: 480, max: 720 },
      frameRate: { ideal: 30, max: 30 },
    });
  });

  it("keeps the card's own size, and never past 1280 by 720 at 30", () => {
    expect(
      openingConstraints("camera", {
        width: { exact: 960 },
        height: 720,
        frameRate: { max: 60 },
      }),
    ).toEqual({
      width: { min: 960, max: 960 },
      height: { ideal: 720, max: 720 },
      frameRate: { max: 30 },
    });
  });

  // INF-17695's real camera gave a card 1552 by 1552 pictures: Chromium follows
  // an exact size past a max, and refuses a range that holds none.
  it("asks for no exact size past the most a card gets", () => {
    expect(
      openingConstraints("camera", { width: { exact: 1552 }, height: { exact: 1552, max: 1600 } }),
    ).toEqual({
      width: { min: 1552, max: 1280 },
      height: { min: 1552, max: 720 },
      frameRate: { ideal: 30, max: 30 },
    });
  });

  it("leaves a microphone's constraints as the card wrote them", () => {
    expect(openingConstraints("microphone", { echoCancellation: false })).toEqual({
      echoCancellation: false,
    });
  });
});

describe("CaptureIds", () => {
  it("names a device to one card alone, and reads its own names back", () => {
    const [one, other] = [new CaptureIds(), new CaptureIds()];
    const given = one.give("built-in-camera");
    expect(given).not.toBe("built-in-camera");
    expect(one.give("built-in-camera")).toBe(given);
    expect(other.give("built-in-camera")).not.toBe(given);
    expect(one.read({ deviceId: { exact: given }, advanced: [{ deviceId: [given] }] })).toEqual({
      deviceId: { exact: "built-in-camera" },
      advanced: [{ deviceId: ["built-in-camera"] }],
    });
    expect(other.read({ deviceId: given })).toEqual({ deviceId: given });
  });
});
