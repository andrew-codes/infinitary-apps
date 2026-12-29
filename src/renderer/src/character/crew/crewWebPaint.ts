import { clamp01, TAU } from "../face";
import {
  CAPTAIN_LIGHT,
  type CrewColors,
  crewmateLight,
  drawCrewmate,
  mixRgb,
  type Rgb,
  rgba,
  WHITE_HOT,
} from "./crewmate";
import { PLANES_GLYPH_PX } from "./orbit";
import { MASSIVE_FLEET } from "./orbitalPlanes";
import type { CrewmateFrame, OrbitFrame, ProgramFrame } from "./orbitFrame";

// Painting the massive fleet's crew web (./crewWeb.ts; docs/crew-orbits.md,
// "The massive fleet"), as the captain's approved preview drew it: links in
// both ends' heat, each crewmate a point of light whose solid folds away as
// the web comes in and opens again under the pointer, and a finished
// request's flash running out along its links. On a dark stage the light
// adds up; on a light one it paints over and runs darker, so it still reads.

const smooth = (from: number, to: number, x: number) => {
  const t = clamp01((x - from) / (to - from));
  return t * t * (3 - 2 * t);
};

/** The ember a white-hot light runs on a light stage, where white would vanish. */
const LIGHT_STAGE_HOT: Rgb = [120, 70, 20];

/** Whether the stage behind the crew is light (its background is). */
function lightStage(colors: CrewColors): boolean {
  const bg = colors.bg;
  return bg !== undefined && (bg[0] + bg[1] + bg[2]) / 3 > 128;
}

const sprites = new Map<string, HTMLCanvasElement>();

/**
 * A soft round glow in `color`, drawn once and kept: a web's hundreds of glows
 * are copies of it. The color rounds to steps of 8 per channel, so a light
 * easing between idle and working reuses a few sprites instead of drawing a
 * new gradient each frame.
 */
function glowSprite(exact: Rgb): HTMLCanvasElement {
  const step = (c: number) => Math.min(255, Math.round(c / 8) * 8);
  const color: Rgb = [step(exact[0]), step(exact[1]), step(exact[2])];
  const key = color.join(",");
  const found = sprites.get(key);
  if (found) return found;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, rgba(color, 0.9));
    g.addColorStop(0.25, rgba(color, 0.35));
    g.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
  }
  // Theme changes bring new colors; the steps between a theme's few hues fit well inside the cap.
  if (sprites.size > 96) sprites.clear();
  sprites.set(key, canvas);
  return canvas;
}

function glow(
  ctx: CanvasRenderingContext2D,
  color: Rgb,
  x: number,
  y: number,
  r: number,
  alpha: number,
) {
  if (alpha <= 0.005 || r <= 0) return;
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.drawImage(glowSprite(color), x - r, y - r, r * 2, r * 2);
  ctx.globalAlpha = 1;
}

/** A light's size against the orbits' glyph: a half-size cluster's lights are smaller. */
const lightScale = (f: CrewmateFrame) => Math.max(0.5, Math.min(1.3, f.size / PLANES_GLYPH_PX));

/** How bright a crewmate's state makes its links: working brightest, idle least. */
function linkWeight(f: CrewmateFrame): number {
  const working = 0.5 + 0.5 * f.work;
  const waiting = working + (0.6 - working) * (f.wait ?? 0);
  return waiting + (0.85 - waiting) * (f.captain ?? 0);
}

/** The light a request's flash, a wire-up or a steer gives a crewmate now. */
const flashOf = (f: CrewmateFrame) => Math.max(f.flash, f.flicker, f.web?.flash ?? 0);

/**
 * The web's links, each on the layer its ends' depth puts it, batched by
 * color and a few steps of light so hundreds of links are a few strokes.
 * The inspected crewmate's own links are drawn brighter over the rest.
 */
export function drawWebLinks(
  near: CanvasRenderingContext2D,
  far: CanvasRenderingContext2D,
  web: NonNullable<OrbitFrame["web"]>,
  byId: ReadonlyMap<string, CrewmateFrame>,
  cx: number,
  cy: number,
  colors: CrewColors,
  inspected: string | null,
): void {
  const light = lightStage(colors);
  const quiet = colors.quiet ?? colors.accent;
  const hues: Rgb[] = [
    colors.accent,
    mixRgb(colors.accent, colors.hot, 0.55),
    colors.hot,
    mixRgb(colors.accent, quiet, 0.4),
  ];
  const batches = new Map<
    string,
    { ctx: CanvasRenderingContext2D; hue: number; step: number; xy: number[] }
  >();
  const own: Array<{ ctx: CanvasRenderingContext2D; a: CrewmateFrame; b: CrewmateFrame }> = [];
  let width = 0.6;
  for (const link of web.links) {
    const a = byId.get(link.fromId);
    const b = byId.get(link.toId);
    if (!a || !b) continue;
    const ctx = (a.depth + b.depth) / 2 >= 0.5 ? near : far;
    if (inspected !== null && (a.id === inspected || b.id === inspected) && link.kind === "mesh") {
      own.push({ ctx, a, b });
      continue;
    }
    const alpha =
      (link.kind === "bridge" ? 0.26 : 0.5) *
      MASSIVE_FLEET.nodes.glow *
      ((linkWeight(a) + linkWeight(b)) / 2) *
      link.light *
      Math.min(a.alpha, b.alpha) *
      (light ? 1.35 : 1);
    if (alpha < 0.01) continue;
    const hue = link.kind === "bridge" ? 3 : Math.round(((a.work + b.work) / 2) * 2);
    const step = Math.min(10, Math.max(1, Math.round(alpha * 16)));
    const key = `${ctx === near ? "n" : "f"}${hue}:${step}`;
    let batch = batches.get(key);
    if (!batch) {
      batch = { ctx, hue, step, xy: [] };
      batches.set(key, batch);
    }
    batch.xy.push(cx + a.x, cy + a.y, cx + b.x, cy + b.y);
    width = Math.max(width, Math.min(1, lightScale(a)));
  }
  for (const batch of batches.values()) {
    const { ctx, xy } = batch;
    ctx.globalCompositeOperation = light ? "source-over" : "lighter";
    ctx.lineWidth = width;
    ctx.strokeStyle = rgba(hues[batch.hue] ?? colors.accent, (batch.step / 16) * colors.boost);
    ctx.beginPath();
    for (let i = 0; i < xy.length; i += 4) {
      ctx.moveTo(xy[i] as number, xy[i + 1] as number);
      ctx.lineTo(xy[i + 2] as number, xy[i + 3] as number);
    }
    ctx.stroke();
    ctx.globalCompositeOperation = "source-over";
  }
  for (const { ctx, a, b } of own) {
    const mine = a.id === inspected ? a : b;
    ctx.strokeStyle = rgba(
      mixRgb(
        mine.work > 0.5 ? colors.hot : colors.accent,
        light ? LIGHT_STAGE_HOT : WHITE_HOT,
        0.3,
      ),
      0.75,
    );
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(cx + a.x, cy + a.y);
    ctx.lineTo(cx + b.x, cy + b.y);
    ctx.stroke();
  }
}

/**
 * A finished request's light running along its crewmate's links, and the
 * little light it leaves on the neighbour it reaches.
 */
export function drawWebPulses(
  ctx: CanvasRenderingContext2D,
  web: NonNullable<OrbitFrame["web"]>,
  byId: ReadonlyMap<string, CrewmateFrame>,
  cx: number,
  cy: number,
  colors: CrewColors,
): void {
  const white = lightStage(colors) ? colors.hot : WHITE_HOT;
  for (const pulse of web.pulses) {
    const a = byId.get(pulse.fromId);
    const b = byId.get(pulse.toId);
    if (!a || !b) continue;
    const x = cx + a.x + (b.x - a.x) * pulse.t;
    const y = cy + a.y + (b.y - a.y) * pulse.t;
    const alpha = 0.9 * pulse.strength * Math.sin(Math.PI * Math.min(1, pulse.t * 1.2)) * a.alpha;
    glow(ctx, white, x, y, 4, alpha);
    ctx.fillStyle = rgba(white, alpha);
    ctx.beginPath();
    ctx.arc(x, y, 1.2, 0, TAU);
    ctx.fill();
    // The neighbour lights a little as the pulse arrives.
    const arrive = smooth(0.8, 1, pulse.t) * 0.35 * pulse.strength * b.alpha;
    glow(ctx, white, cx + b.x, cy + b.y, 7 * lightScale(b), arrive);
  }
}

/**
 * A program's spokes in the web: from its mark to each running part riding
 * its ring, so the parts read as one task's among the lights.
 */
export function drawWebSpokes(
  ctx: CanvasRenderingContext2D,
  program: ProgramFrame,
  web: number,
  cx: number,
  cy: number,
  colors: CrewColors,
): void {
  const k = smooth(0.8, 1, web) * program.alpha;
  if (k <= 0.02) return;
  ctx.lineWidth = 0.8;
  ctx.strokeStyle = rgba(colors.hot, 0.45 * k * MASSIVE_FLEET.nodes.glow * colors.boost);
  ctx.beginPath();
  for (const node of program.nodes) {
    ctx.moveTo(cx + program.x, cy + program.y);
    ctx.lineTo(cx + node.x, cy + node.y);
  }
  ctx.stroke();
}

/**
 * A crewmate in the web: its solid folding into a point of light as the web
 * comes in (and the spark of one arriving), or, under the pointer, its solid
 * opened whole over a dark disc so it reads among the lights. Working is an
 * ember with a white-hot core; idle a dim ice-cyan point; a background wait a
 * turning hollow ring, cyan for checks and ember for local work; waiting on
 * the captain a breathing ring round its light.
 */
export function drawWebCrewmate(
  ctx: CanvasRenderingContext2D,
  f: CrewmateFrame,
  cx: number,
  cy: number,
  colors: CrewColors,
  now: number,
  inspected: boolean,
): void {
  const n = MASSIVE_FLEET.nodes;
  const web = f.web?.blend ?? 0;
  const px = cx + f.x;
  const py = cy + f.y;
  const light = lightStage(colors);
  // A fixed star keeps its solid and glint at its sky place, as in the galaxy
  // (INF-16390's plan keeps fixed stars as they are).
  if ((f.star ?? 0) > 0.5) {
    drawCrewmate(ctx, { ...f, web: undefined }, cx, cy, colors, now);
    return;
  }
  if (inspected && web > 0.5 && f.unfold > 0.5) {
    ctx.fillStyle = rgba(colors.bg ?? [5, 7, 13], 0.55);
    ctx.beginPath();
    ctx.arc(px, py, f.size * 0.62, 0, TAU);
    ctx.fill();
    drawCrewmate(
      ctx,
      { ...f, web: undefined, size: f.size * (n.solidUnderPointerPx / PLANES_GLYPH_PX) },
      cx,
      cy,
      colors,
      now,
    );
    return;
  }
  // The solid folds into the light over the first half of the moment.
  const fold = 1 - smooth(0, MASSIVE_FLEET.moment.foldShare, web);
  if (fold > 0.01 || f.spark > 0.01)
    drawCrewmate(
      ctx,
      { ...f, web: undefined, size: f.size * (0.6 + 0.4 * fold), unfold: f.unfold * fold },
      cx,
      cy,
      colors,
      now,
    );
  const shown = smooth(0.15, 0.7, web) * f.alpha * f.unfold;
  if (shown <= 0.01) return;
  const k = lightScale(f);
  const hue = crewmateLight(colors, f.work, f.wait, 0, f.job).color;
  const white = light ? LIGHT_STAGE_HOT : WHITE_HOT;
  const glowShare = n.glow * (light ? 0.6 : 1);
  const wait = f.wait ?? 0;
  const captain = f.captain ?? 0;
  ctx.globalCompositeOperation = light ? "source-over" : "lighter";
  if (wait > 0.5) {
    const ring = f.job && f.job > 0.5 ? colors.hot : colors.accent;
    glow(ctx, ring, px, py, 7 * k, 0.5 * shown);
    ctx.strokeStyle = rgba(ring, 0.85 * shown * colors.boost);
    ctx.lineWidth = Math.max(0.8, 1.1 * k);
    const start = f.waitArc ?? 0;
    ctx.beginPath();
    ctx.arc(px, py, n.waitRingPx * k, start, start + TAU * 0.78);
    ctx.stroke();
  } else {
    const radius =
      (n.idleGlowPx + (n.workingGlowPx - n.idleGlowPx) * f.work) * (1 - captain) +
      n.captainGlowPx * captain;
    const glowAlpha = (0.36 + 0.14 * Math.max(f.work, captain)) * glowShare;
    glow(ctx, hue, px, py, radius * k * (0.85 + 0.3 * glowShare), glowAlpha * shown);
    const working = mixRgb(colors.hot, white, light ? 0 : 0.35);
    const waiting = mixRgb(colors.accent, white, light ? 0 : 0.55);
    const core = mixRgb(mixRgb(hue, working, f.work), waiting, captain);
    const coreR =
      (n.idleCorePx + (n.workingCorePx - n.idleCorePx) * f.work) * (1 - captain) +
      n.captainCorePx * captain;
    ctx.fillStyle = rgba(
      core,
      (0.8 + 0.15 * Math.max(f.work, captain)) * shown * (light ? 1.2 : 1),
    );
    ctx.beginPath();
    ctx.arc(px, py, Math.max(0.7, coreR * k), 0, TAU);
    ctx.fill();
  }
  if (captain > 0.01) {
    const breath = f.captainBreath ?? 0.5;
    const alpha = CAPTAIN_LIGHT.lo + (CAPTAIN_LIGHT.hi - CAPTAIN_LIGHT.lo) * breath;
    ctx.strokeStyle = rgba(colors.accent, alpha * captain * shown * colors.boost);
    ctx.lineWidth = Math.max(0.8, 1.1 * k);
    ctx.beginPath();
    ctx.arc(px, py, n.captainRingPx * k * (1 + 0.06 * (breath - 0.5)), 0, TAU);
    ctx.stroke();
  }
  const flash = flashOf(f);
  if (flash > 0.02) glow(ctx, white, px, py, (6 + 10 * flash) * k, flash * 0.9 * shown);
  ctx.globalCompositeOperation = "source-over";
}

/**
 * The near canvas's crew web hooks, as the galaxy's beside them: `data-crew-web`
 * names the formations settled in the web, `data-gliding-webs` those on their
 * way in or out, each by its computer (docs/crew-orbits.md, "The massive fleet").
 */
export function publishWebHooks(
  canvas: HTMLCanvasElement,
  crew: readonly CrewmateFrame[],
  home: string,
): void {
  const settled = new Set<string>();
  const gliding = new Set<string>();
  for (const c of crew) {
    if (c.web) (c.web.blend >= 1 ? settled : gliding).add(c.computerId ?? home);
  }
  const inWeb = [...settled].sort().join(" ");
  const intoWeb = [...gliding].sort().join(" ");
  if (canvas.dataset.crewWeb !== inWeb) canvas.dataset.crewWeb = inWeb;
  if (canvas.dataset.glidingWebs !== intoWeb) canvas.dataset.glidingWebs = intoWeb;
}
