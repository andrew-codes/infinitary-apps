import type { CaptureKind } from "@shared/plugins/capture";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CaptureStage, captured, OPEN_BOTH, settled } from "./captureTestKit";

/**
 * The approved plan for a card's camera and microphone: the web's own answers
 * to a card's code, and what a call does to its microphone. What may never
 * happen, in any order, is ./captureDesk.bounded.test.ts's.
 */

let stage: CaptureStage;
beforeEach(() => {
  stage = new CaptureStage();
});
afterEach(() => vi.unstubAllGlobals());

const doorOf = (cardId = "card") => {
  const told: string[] = [];
  const door = stage.desk.door(cardId, ({ camera }) => void told.push(camera));
  door.show(true);
  return { door, told };
};
const nameOf = (answer: { ok: boolean; name?: string }) => (answer.ok ? "ok" : answer.name);

describe("a card's ask", () => {
  it("opens both devices after Allow, and says so to the card and the row", async () => {
    const { door, told } = doorOf();
    const answer = await captured(stage, door);
    if (!answer.ok || !("tracks" in answer)) throw new Error("no tracks");
    expect(answer.tracks.map(({ kind, muted }) => [kind, muted])).toEqual([
      ["camera", false],
      ["microphone", false],
    ]);
    expect(told).toEqual(["granted"]);
    expect(stage.view.on).toMatchObject({ camera: true, microphone: true, opening: false });
    // A card gets a name of its own for a device, and no more than a card's size.
    const [camera] = answer.tracks;
    expect(camera?.settings.deviceId).not.toBe("camera-1");
    expect(camera?.capabilities.width).toEqual({ min: 1, max: 1280 });
  });

  it("is refused after Not now until the card is opened again", async () => {
    const { door, told } = doorOf();
    const first = door.ask(OPEN_BOTH);
    await settled();
    stage.desk.notNow();
    expect(nameOf(await first)).toBe("NotAllowedError");
    expect(nameOf(await door.ask(OPEN_BOTH))).toBe("NotAllowedError");
    expect(stage.view.asking).toBeNull();
    door.show(false);
    door.show(true);
    expect(told).toEqual(["denied", "prompt"]);
    void door.ask(OPEN_BOTH);
    await settled();
    expect(stage.view.asking).toEqual({ cardId: "card", camera: true, microphone: true });
  });

  it("takes no Allow from a press already under way as the row arrives", async () => {
    const { door } = doorOf();
    void door.ask(OPEN_BOTH);
    await settled();
    stage.press(() => void stage.desk.allow());
    expect(stage.view.asking).not.toBeNull();
    stage.allow();
    expect(stage.view.asking).toBeNull();
  });

  it.each([
    ["NotReadableError", "NotReadableError"],
    ["NotFoundError", "NotFoundError"],
    ["OverconstrainedError", "OverconstrainedError"],
    ["SomethingNew", "NotReadableError"],
  ])(
    "answers a device that says %s with %s, and closes what had opened",
    async (says, answered) => {
      const { door } = doorOf();
      const answer = door.ask(OPEN_BOTH);
      await settled();
      stage.allow();
      stage.answer();
      await settled();
      stage.opening.shift()?.open();
      await settled();
      stage.opening.shift()?.refuse(says);
      expect(nameOf(await answer)).toBe(answered);
      await settled();
      expect(stage.live("camera")).toBe(0);
      expect(stage.view.on).toBeNull();
      expect(stage.running).toBeNull();
    },
  );

  it("counts the time from the first device that comes on, never from Allow", async () => {
    const { door } = doorOf();
    void door.ask(OPEN_BOTH);
    await settled();
    stage.allow();
    stage.answer();
    await settled();
    // The computer's own question can stand for a while.
    expect(stage.view.on?.since).toBeNull();
    stage.now = 9_000;
    stage.opening.shift()?.open();
    await settled();
    expect(stage.view.on?.since).toBe(9_000);
    stage.now = 12_000;
    stage.opening.shift()?.open();
    await settled();
    expect(stage.view.on?.since).toBe(9_000);
  });

  it("lists devices without names until they are allowed, as a browser does", async () => {
    const { door } = doorOf();
    const names = async () => {
      const listed = await door.ask({ op: "devices" });
      if (!listed.ok || !("devices" in listed)) throw new Error("no list");
      return listed.devices.map(({ kind, label }) => [kind, label]);
    };
    expect(await names()).toEqual([
      ["audioinput", ""],
      ["videoinput", ""],
    ]);
    await captured(stage, door);
    expect(await names()).toEqual([
      ["audioinput", "Built-in"],
      ["videoinput", "Built-in"],
    ]);
  });
});

describe("a capture that runs", () => {
  const toldTo = (kind: CaptureKind) => stage.told.get(kind === "camera" ? 1 : 2);

  it("loses only its microphone to a call, and gets it back on a press", async () => {
    const { door } = doorOf();
    await captured(stage, door);
    const hangUp = stage.microphone.claim("call");
    expect([stage.live("camera"), stage.live("microphone")]).toEqual([1, 0]);
    expect(toldTo("microphone")).toEqual(["mute"]);
    expect(stage.view.on?.microphoneState).toBe("call");
    hangUp?.();
    expect(stage.view.on?.microphoneState).toBe("offered");
    stage.press(() => void stage.desk.resumeMicrophone());
    await settled();
    stage.opening.shift()?.open();
    await settled();
    expect(stage.live("microphone")).toBe(1);
    expect(toldTo("microphone")).toEqual(["mute", "unmute"]);
  });

  it("hands a microphone a call took muted, however often the card asks again", async () => {
    const { door } = doorOf();
    await captured(stage, door);
    stage.microphone.claim("call")?.();
    const again = door.ask({ op: "open", microphone: {} });
    await settled();
    const answer = await again;
    expect(answer.ok && "tracks" in answer && answer.tracks.map(({ muted }) => muted)).toEqual([
      true,
    ]);
    expect([stage.opening.length, stage.live("microphone")]).toEqual([0, 0]);
    expect(stage.view.on?.microphoneState).toBe("offered");
  });

  it("goes on when the computer keeps off a camera asked for later", async () => {
    const { door } = doorOf();
    const sound = door.ask({ op: "open", microphone: {} });
    await settled();
    stage.allow();
    stage.answer();
    await settled();
    stage.opening.shift()?.open();
    await settled();
    expect((await sound).ok).toBe(true);
    const picture = door.ask({ op: "open", camera: {} });
    await settled();
    stage.allow();
    stage.keepOff();
    expect(nameOf(await picture)).toBe("NotAllowedError");
    await settled();
    expect(stage.live("microphone")).toBe(1);
    expect(stage.view.on).toMatchObject({ camera: false, microphone: true });
    expect(stage.view.shut).toEqual({ cardId: "card", why: "off" });
    // The microphone it was allowed still opens again without a new question.
    const again = door.ask({ op: "open", microphone: {} });
    await settled();
    stage.opening.shift()?.open();
    expect((await again).ok).toBe(true);
    // The camera was never allowed, so it asks again.
    void door.ask({ op: "open", camera: {} });
    await settled();
    expect(stage.view.asking).toMatchObject({ camera: true });
  });

  // INF-17695: macOS asks a person about the camera and may wait minutes for the answer.
  it("keeps the camera macOS still asks about when the microphone is allowed meanwhile", async () => {
    const { door } = doorOf();
    const picture = door.ask({ op: "open", camera: {} });
    await settled();
    stage.allow();
    const sound = door.ask({ op: "open", microphone: {} });
    await settled();
    stage.allow();
    await settled();
    stage.answer();
    await settled();
    stage.opening.shift()?.open();
    await settled();
    stage.answer();
    await settled();
    stage.opening.shift()?.open();
    expect([(await picture).ok, (await sound).ok]).toEqual([true, true]);
    expect([stage.live("camera"), stage.live("microphone")]).toEqual([1, 1]);
  });

  it("ends every track on Stop, and an unplugged device's own alone", async () => {
    const { door } = doorOf();
    await captured(stage, door);
    stage.tracks.find(({ kind }) => kind === "microphone")?.unplug();
    expect(toldTo("microphone")).toEqual(["end"]);
    expect(stage.live("camera")).toBe(1);
    stage.desk.end();
    expect(stage.microphone.user).toBeNull();
    expect(toldTo("camera")).toEqual(["end"]);
    expect(stage.live("camera")).toBe(0);
    expect(stage.view.on).toBeNull();
  });
});
