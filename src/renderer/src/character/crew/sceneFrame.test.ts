import type { DeviceView } from "@shared/devices";
import { describe, expect, it } from "vitest";
import { CLUSTER_LAYOUT, ComputerOrbits } from "./computers";
import { frameScene, sceneHeightFit, sceneReach } from "./sceneFrame";

/**
 * INF-8767's approved plan, part 1 (the captain chose "Fit to the open
 * panels" and "Slide the scene into the room"): the desktop's crew scene
 * fits the room the expanded side panels leave, and the first mate slides
 * the least distance that keeps it there.
 */
describe("framing the crew scene to the open panels", () => {
  // Measured at 960 by 640 on the unchanged app (INF-8767): 12 crew here and
  // 8 on a second computer, the first mate at 480 px, the scene from 325 to
  // 812 px at the 74% height fit; a rail holding a panel is 300 px.
  const height = (640 - 224) / 560;
  const reach = { left: (480 - 325) / height, right: (812 - 480) / height };
  const at960 = (rails: { left: number; right: number }, firstMate: "slide" | "keep") =>
    frameScene({ width: 960, rails, reach, heightFit: height, firstMate });

  it("slides the first mate 65 px left at 55% with both panels open", () => {
    const frame = at960({ left: 300, right: 300 }, "slide");
    expect(frame.scale).toBeCloseTo(0.55, 2);
    expect(frame.offset).toBeCloseTo(-65, 0);
  });

  it("keeps the height fit and slides 152 px left with only the Tasks panel open", () => {
    const frame = at960({ left: 0, right: 300 }, "slide");
    expect(frame.scale).toBeCloseTo(0.74, 2);
    expect(frame.offset).toBeCloseTo(-152, 0);
  });

  it("shrinks to 40% with the first mate kept at the window's center", () => {
    for (const rails of [
      { left: 300, right: 300 },
      { left: 0, right: 300 },
    ]) {
      const frame = at960(rails, "keep");
      expect(frame.scale).toBeCloseTo(0.4, 2);
      expect(frame.offset).toBe(0);
    }
  });

  it("leaves the first mate at the window's center when no panel is open", () => {
    expect(at960({ left: 0, right: 0 }, "slide")).toEqual({ scale: height, offset: 0 });
  });
});

/** A seeded generator (mulberry32), so every run tries the same cases. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const device = (id: string, pairedAt: number): DeviceView => ({
  id,
  kind: "work",
  name: `Computer ${id}`,
  pairedAt,
  inReach: true,
});

/**
 * The rule, checked across seeded cases: at rest, every crewmate lies inside
 * the room the expanded panels leave, unless the scale sits at its 30% floor.
 * Each case varies the window (960 to 2560 px wide, 640 to 1440 tall), each
 * rail open (max(300 px, 20% of the window), as the stylesheet's
 * --rail-width) or folded, 1 to 6 computers on the page, and 0 to 48 crew on
 * each, working or idle; it reads the still frame and frames while the crew
 * circle.
 */
describe("the framed scene's rule", () => {
  const CASES = Number(process.env.SCENE_FRAME_CASES ?? 60);
  const SEED = 8775;

  it(`keeps every crewmate inside the room at rest over ${CASES} seeded cases`, () => {
    const random = seeded(SEED);
    const int = (lo: number, hi: number) => lo + Math.floor(random() * (hi - lo + 1));
    const misses: string[] = [];
    let checked = 0;
    for (let n = 0; n < CASES; n++) {
      const width = int(960, 2560);
      const windowHeight = int(640, 1440);
      const rail = Math.max(300, 0.2 * width);
      const rails = { left: random() < 0.5 ? rail : 0, right: random() < 0.5 ? rail : 0 };
      const computers = int(1, 6);
      const counts = Array.from({ length: computers }, () => int(0, 48));
      const model = new ComputerOrbits(0, seeded(SEED + n));
      model.configure(Array.from({ length: computers - 1 }, (_, i) => device(`c${i}`, i + 1)));
      counts.forEach((count, computer) => {
        for (let i = 0; i < count; i++) {
          const id = `t${computer}-${i}`;
          model.setPlacement(id, computer === 0 ? null : `c${computer - 1}`);
          model.spawn(id, random() < 0.5 ? "working" : "idle", 0, true, "high");
        }
      });
      model.settleBootRoster(0);
      const frames = [model.update(0, true)];
      for (let now = 16; now <= 2400; now += 16) {
        const frame = model.update(now);
        if (now % 800 === 0) frames.push(frame);
      }
      for (const frame of frames) {
        const { scale, offset } = frameScene({
          width,
          rails,
          reach: sceneReach(frame),
          heightFit: sceneHeightFit(frame, windowHeight),
        });
        if (scale <= CLUSTER_LAYOUT.minFit + 1e-9) continue;
        const center = width / 2 + offset;
        for (const c of frame.crew) {
          if (c.phase === "leaving" || c.unfold < 1) continue;
          checked++;
          const half = (c.size / 2) * scale;
          const left = center + c.x * scale - half;
          const right = center + c.x * scale + half;
          if (left < rails.left - 0.5 || right > width - rails.right + 0.5)
            misses.push(
              `case ${n}: ${width}px, rails ${rails.left}/${rails.right}, crew ${counts.join(",")}: ${c.id} spans ${left.toFixed(1)}..${right.toFixed(1)}`,
            );
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
    expect(misses.slice(0, 5)).toEqual([]);
  });
});
