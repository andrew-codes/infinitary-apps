import type { MeteorFrame } from "../meteors";
import type { SupernovaFrame } from "../supernova";
import type { WarpFrame } from "../warp";
import { HOME_COMPUTER } from "./computers";
import { publishWebHooks } from "./crewWebPaint";
import type { OrbitFrame } from "./orbit";
import { CROWDED_PLANES } from "./orbitalPlanes";

// What the painted stage says of itself, as data attributes on the near crew
// canvas, so a journey reads what was drawn instead of its pixels
// (docs/crew-orbits.md).

/** The stage's pace, and the fidget playing through the crew. */
export function publishStagePlay(
  canvas: HTMLCanvasElement,
  stageRate: number,
  crewTravel: number,
  warp: WarpFrame | null,
  supernova: SupernovaFrame | null,
  meteors: MeteorFrame | null,
): void {
  const rate = String(Math.round(stageRate * 1000) / 1000);
  if (canvas.dataset.stageRate !== rate) canvas.dataset.stageRate = rate;
  const travel = String(Math.round(crewTravel * 100) / 100);
  if (canvas.dataset.crewTravel !== travel) canvas.dataset.crewTravel = travel;
  const warpName = warp?.variant ?? "";
  if ((canvas.dataset.crewWarp ?? "") !== warpName) {
    if (warpName) canvas.dataset.crewWarp = warpName;
    else delete canvas.dataset.crewWarp;
  }
  const blast = supernova ? "playing" : "";
  if ((canvas.dataset.crewSupernova ?? "") !== blast) {
    if (blast) canvas.dataset.crewSupernova = blast;
    else delete canvas.dataset.crewSupernova;
  }
  const sky = meteors?.variant ?? "";
  if ((canvas.dataset.crewMeteors ?? "") !== sky) {
    if (sky) canvas.dataset.crewMeteors = sky;
    else delete canvas.dataset.crewMeteors;
  }
}

/** The formations the frame placed: who orbits where, the programs, the arrows and the fixed stars. */
export function publishFormation(canvas: HTMLCanvasElement, frame: OrbitFrame): void {
  // An identical dataset write still queues a MutationObserver record, so
  // every per-frame DOM write compares first: a resting frame touches no DOM.
  if (canvas.dataset.formation !== frame.formation) {
    canvas.dataset.formation = frame.formation;
  }
  const blend = String(frame.planeBlend);
  if (canvas.dataset.planeBlend !== blend) canvas.dataset.planeBlend = blend;
  // A formation no longer in the full galaxy can still be gliding back to its orbits.
  const whole = new Set<string>(),
    gliding = new Set<string>();
  for (const c of frame.crew) {
    if (!c.galaxy) continue;
    (c.galaxy.blend >= 1 ? whole : gliding).add(c.computerId ?? HOME_COMPUTER);
  }
  const galaxies = [...whole].sort().join(" "),
    moving = [...gliding].sort().join(" ");
  if (canvas.dataset.largeFleet !== galaxies) canvas.dataset.largeFleet = galaxies;
  if (canvas.dataset.glidingFleets !== moving) canvas.dataset.glidingFleets = moving;
  // The same for the crew web, each computer's formation by its own count.
  publishWebHooks(canvas, frame.crew, HOME_COMPUTER);
  // Every crewmate on the stage counts on its plane; one names it only once
  // it has arrived and orbits there.
  const planeCounts = CROWDED_PLANES.map(() => 0);
  const planeCrew: string[][] = CROWDED_PLANES.map(() => []);
  for (const c of frame.crew) {
    if (c.phase === "leaving" || c.plane === undefined) continue;
    planeCounts[c.plane] = (planeCounts[c.plane] ?? 0) + 1;
    // A fixed star keeps its plane but hangs off it (INF-3634).
    if (c.phase === "orbiting" && (c.star ?? 0) < 0.5) planeCrew[c.plane]?.push(c.id);
  }
  const counts = planeCounts.join(",");
  if (canvas.dataset.planeCounts !== counts) canvas.dataset.planeCounts = counts;
  const orbiting = planeCrew.map((ids) => ids.join(" ")).join("|");
  if (canvas.dataset.planeCrew !== orbiting) canvas.dataset.planeCrew = orbiting;
  // Each task with parts by the rings its parts circle on and its gem's
  // share finished, and the parts whose crewmate circles its mark, so a
  // journey reads the programs it painted.
  const constellation = frame.programs
    // i18n-exempt: a journey's reading, never shown.
    .map((p) => `${p.id}=rings:${p.rings.length} gem:${p.gem.toFixed(2)}`)
    .join("|");
  if (canvas.dataset.constellation !== constellation) canvas.dataset.constellation = constellation;
  const seated = frame.programs.flatMap((p) => p.nodes.map((n) => n.id)).join(" ");
  if (canvas.dataset.constellationCrew !== seated) canvas.dataset.constellationCrew = seated;
  // Each wait and review arrow drawn, both ends on the stage as `paintFrame`
  // requires, so a journey reads the arrows it painted.
  const arrows = frame.links
    .filter(
      (link) =>
        frame.crew.some((c) => c.id === link.fromId) && frame.crew.some((c) => c.id === link.toId),
    )
    .map((link) => `${link.kind}:${link.fromId}>${link.toId}`)
    .join(" ");
  if (canvas.dataset.crewArrows !== arrows) canvas.dataset.crewArrows = arrows;
  // The fixed stars that have reached their places (INF-3634), so a journey reads the pin off the stage.
  const stars = frame.crew
    .filter((c) => (c.star ?? 0) > 0.99)
    .map((c) => c.id)
    .sort()
    .join(" ");
  if (canvas.dataset.crewStars !== stars) canvas.dataset.crewStars = stars;
}
