import { drawMeteorSky, type MeteorFrame } from "../meteors";
import { drawSupernovaBlast, type SupernovaFrame } from "../supernova";
import { drawWarpBackdrop, type WarpFrame } from "../warp";
import { HOME_COMPUTER } from "./computers";
import {
  type CrewColors,
  drawConstellation,
  drawCrewmate,
  drawDependencyLink,
  drawGalaxyDust,
  drawPacket,
  drawStarJoin,
  type Rgb,
} from "./crewmate";
import { drawWebCrewmate, drawWebLinks, drawWebPulses, drawWebSpokes } from "./crewWebPaint";
import type { OrbitFrame } from "./orbit";
import { CREW_FIT } from "./sceneFrame";

// The two crew canvases (./CrewOrbit.tsx): their size and their backing
// pixels, the colors the stage's tokens give them, and one orbit frame
// painted across both, so a crewmate on the far leg passes behind the
// Firstmate and one on the near leg in front.

export type Layer = { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D };
/** A crew canvas's size, CSS px, centered on the Firstmate. */
export type CanvasBox = { width: number; height: number };

export function layerOf(canvas: HTMLCanvasElement | null, box: CanvasBox): Layer | null {
  if (!canvas) return null;
  const dpr = window.devicePixelRatio || 1;
  const w = Math.round(box.width * dpr);
  const h = Math.round(box.height * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { canvas, ctx };
}

/**
 * The crew canvases' size: the window - under the rails and the input - and
 * never less than the formation's square or, with several computers, than
 * the scene itself reaches, so a wing is never clipped. One computer's crew
 * get the same room: no box holds a crewmate in, so one circling or a moon
 * past the formation's square is still drawn whole.
 */
export function sceneBox(
  need: { halfWidth: number; halfHeight: number } | undefined,
  viewport: { width: number; height: number },
  extent: number,
): CanvasBox {
  const round = (value: number) => Math.ceil(value / 32) * 32;
  return {
    width: round(Math.max(viewport.width, 2 * (need?.halfWidth ?? 0), extent)),
    height: round(
      Math.max(viewport.height - CREW_FIT.reservePx, 2 * (need?.halfHeight ?? 0), extent),
    ),
  };
}

function parseRgb(color: string, fallback: Rgb): Rgb {
  const c = color.trim();
  if (c[0] === "#" && c.length >= 7) {
    const n = Number.parseInt(c.slice(1, 7), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const m = c.match(/[\d.]+/g);
  return m && m.length >= 3 ? [Number(m[0]), Number(m[1]), Number(m[2])] : fallback;
}

/** The crew's colors as the canvas's tokens stand, each kept from `last` where one cannot be read. */
export function readCrewColors(canvas: HTMLCanvasElement, last: CrewColors): CrewColors {
  // Live theme switches re-paint: the wire tokens follow data-theme and the color theme.
  const cs = getComputedStyle(canvas);
  const accent = cs.getPropertyValue("--wire-accent") || cs.getPropertyValue("--accent");
  const hot = cs.getPropertyValue("--wire-hot") || cs.getPropertyValue("--hot");
  return {
    accent: parseRgb(accent, last.accent),
    hot: parseRgb(hot, last.hot),
    quiet: parseRgb(cs.getPropertyValue("--fg-3"), last.quiet ?? [148, 156, 168]),
    bg: parseRgb(cs.getPropertyValue("--bg-0"), last.bg ?? [5, 7, 13]),
    boost: Number.parseFloat(cs.getPropertyValue("--wire-boost")) || 1,
  };
}

/** Clear both layers and paint a frame's crew and packets on them. */
export function paintFrame(
  near: Layer,
  far: Layer,
  box: CanvasBox,
  frame: OrbitFrame,
  colors: CrewColors,
  now: number,
  inspected: string | null,
  warp: WarpFrame | null,
  supernova: SupernovaFrame | null,
  meteors: MeteorFrame | null,
): void {
  near.ctx.clearRect(0, 0, box.width, box.height);
  far.ctx.clearRect(0, 0, box.width, box.height);
  const cx = box.width / 2;
  const cy = box.height / 2;
  // A warp's wormhole and stars lie behind every crewmate and the character.
  if (warp) {
    const seated = new Set(frame.programs.flatMap((p) => p.nodes.map((n) => n.id)));
    const riders = frame.crew.filter(
      (cm) =>
        cm.phase === "orbiting" &&
        (cm.computerId ?? HOME_COMPUTER) === HOME_COMPUTER &&
        !seated.has(cm.id) &&
        (cm.star ?? 0) < 0.5,
    ).length;
    drawWarpBackdrop(
      far.ctx,
      warp,
      cx,
      cy,
      { acc: colors.accent, hot: colors.hot, boost: colors.boost },
      riders,
    );
  }
  // So do a supernova's blast and a meteor fidget's sky, which reach through the crew's orbits.
  const lightOf = (heat: number) => ({
    wire: [0, 1, 2].map(
      (i) =>
        (colors.accent[i] as number) +
        ((colors.hot[i] as number) - (colors.accent[i] as number)) * heat,
    ) as [number, number, number],
    bg: colors.bg ?? [5, 7, 13],
    boost: colors.boost,
  });
  if (supernova) drawSupernovaBlast(far.ctx, supernova, cx, cy, lightOf(supernova.heat));
  if (meteors) drawMeteorSky(far.ctx, meteors, cx, cy, lightOf(meteors.heat), false);
  // The large fleet's star dust lies along the galaxy's arms, behind every crewmate.
  if (frame.galaxy) drawGalaxyDust(far.ctx, frame.galaxy.dust, cx, cy, colors);
  const byId = new Map(frame.crew.map((cm) => [cm.id, cm]));
  // A constellation lies flat at its mark's depth, under the crew it seats.
  for (const program of frame.programs) {
    const ctx = program.depth >= 0.5 ? near.ctx : far.ctx;
    drawConstellation(ctx, program, cx, cy, colors);
    if (frame.web) drawWebSpokes(ctx, program, frame.web.blend, cx, cy, colors);
  }
  // The crew web's links lie under its lights (./crewWebPaint.ts).
  if (frame.web) drawWebLinks(near.ctx, far.ctx, frame.web, byId, cx, cy, colors, inspected);
  // The hairline joining the fixed stars lies under them (INF-3634).
  for (const join of frame.starJoins ?? []) {
    const from = byId.get(join.fromId);
    const to = byId.get(join.toId);
    if (from && to) drawStarJoin(near.ctx, from, to, cx, cy, colors);
  }
  for (const link of frame.links) {
    const from = byId.get(link.fromId);
    const to = byId.get(link.toId);
    if (!from || !to) continue;
    drawDependencyLink(
      near.ctx,
      from,
      to,
      cx,
      cy,
      colors,
      inspected === from.id || inspected === to.id,
      link.kind,
    );
  }
  for (const cm of frame.crew) {
    // The far leg goes behind the character; a spark still inside the
    // core (early travel) stays in front, where the eyes' light lives.
    const inFront = cm.depth >= 0.5 || cm.spark > 0.7;
    const ctx = inFront ? near.ctx : far.ctx;
    if (cm.web) drawWebCrewmate(ctx, cm, cx, cy, colors, now, inspected === cm.id);
    else drawCrewmate(ctx, cm, cx, cy, colors, now);
  }
  if (frame.web) drawWebPulses(near.ctx, frame.web, byId, cx, cy, colors);
  for (const p of frame.packets) drawPacket(near.ctx, p, cx, cy, colors);
  // The storm's nearest streaks fall in front of the crew and the first mate.
  if (meteors) drawMeteorSky(near.ctx, meteors, cx, cy, lightOf(meteors.heat), true);
}
