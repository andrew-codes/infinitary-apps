import { clamp01, easeInOut, TAU } from "../face";
import { MASSIVE_FLEET, massiveFleet } from "./orbitalPlanes";

// The massive fleet's crew web on one formation (./orbitalPlanes.ts,
// MASSIVE_FLEET; docs/crew-orbits.md, "The massive fleet"). Like the galaxy
// (./largeFleet.ts) it moves only where the orbit (./orbit.ts) draws each
// seat: past the threshold every crewmate and program mark blends from its
// place in the galaxy to its own place in a slowly turning halo, placed by
// project and seeded by its id, so the web changes only as crew join, leave
// or change state. The painter (./crewmate.ts) folds the solids into lights.

/** A crewmate or program mark the web places: its key, its project, and whether it takes links. */
export type WebMember = {
  key: string;
  /** Its project's id; "" for one whose project the board does not name. */
  project: string;
  /** Crew circling another, program parts and marks take no links of their own. */
  linked: boolean;
  /** A working crewmate drifts faster. */
  working: boolean;
};

/** A place on the halo's own plane, scene px: x and y round the ring, h across it. */
export type WebPlace = { x: number; y: number; h: number };

/** A link between two members: within a project, or a faint bridge to the next project. */
export type WebEdge = { a: string; b: string; kind: "mesh" | "bridge" };

/** A link as this frame draws it: how much of its light it has before the ends' own. */
export type WebLinkFrame = { fromId: string; toId: string; kind: "mesh" | "bridge"; light: number };

/** A finished request's light running along one link, `t` of the way from its crewmate. */
export type WebPulse = { fromId: string; toId: string; t: number; strength: number };

/** A point the web hands the orbit: screen axes, z toward the camera, and depth. */
type ScenePoint = { x: number; y: number; z: number; depth: number };

/** A stable 32-bit seed for a crewmate or mark's key (FNV-1a). */
export function seedOf(key: string): number {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** A uniform 0..1 draw for `seed`, one per `salt`, fixed for that pair. */
export function unit(seed: number, salt: number): number {
  let e = Math.imul(seed + 1, 374761393) ^ Math.imul(salt + 7, 668265263);
  e = Math.imul(e ^ (e >>> 13), 1274126177);
  e ^= e >>> 16;
  e = Math.imul(e ^ (e >>> 15), 2246822519);
  e ^= e >>> 13;
  return (e >>> 0) / 4294967296;
}

/** A normal draw for `seed`, cut at 2.4 deviations so no light strays far. */
export function gauss(seed: number, salt: number): number {
  const a = Math.max(1e-7, unit(seed, salt));
  const b = unit(seed, salt + 101);
  const g = Math.sqrt(-2 * Math.log(a)) * Math.cos(TAU * b);
  return Math.max(-2.4, Math.min(2.4, g));
}

const smooth = (from: number, to: number, x: number) => {
  const t = clamp01((x - from) / (to - from));
  return t * t * (3 - 2 * t);
};

/** The projects in the order their arcs run round the ring: by id, an unnamed project last. */
export function projectOrder(members: readonly Pick<WebMember, "project">[]): string[] {
  const ids = [...new Set(members.map((m) => m.project))];
  return ids.sort((a, b) => (a === "" ? 1 : b === "" ? -1 : a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Every member's place on the halo's plane. Each project takes an arc of the
 * ring by its share of the members, a small gap between arcs; half of its
 * members gather in knots (one for every `knotCrew`), the rest scatter along
 * the arc. The halo opens from `smallShare` of its radius at the threshold to
 * its whole radius by `fullCrew`, and no light comes nearer the first mate on
 * screen than `clearPx`.
 */
export function webPlaces(members: readonly WebMember[]): Map<string, WebPlace> {
  const w = MASSIVE_FLEET.web;
  const places = new Map<string, WebPlace>();
  const n = members.length;
  if (n === 0) return places;
  const projects = projectOrder(members);
  const gap = projects.length > 1 ? w.gapRad : 0;
  const grow =
    w.smallShare +
    (1 - w.smallShare) *
      clamp01((n - MASSIVE_FLEET.threshold) / Math.max(1, w.fullCrew - MASSIVE_FLEET.threshold));
  const span = TAU - projects.length * gap;
  const ring = w.ringPx * grow;
  const tilt = w.tiltDeg * (Math.PI / 180);
  let start = w.startRad;
  for (const project of projects) {
    const group = members
      .filter((m) => m.project === project)
      .map((m) => ({ key: m.key, seed: seedOf(m.key) }))
      .sort((a, b) => a.seed - b.seed || (a.key < b.key ? -1 : 1));
    const arc = (span * group.length) / n;
    const knots = Math.max(1, Math.round(group.length / w.knotCrew));
    const projectSeed = seedOf(`project:${project}`);
    const scattered = group
      .filter((m) => unit(m.seed, 15) >= w.knotShare)
      .sort((a, b) => unit(a.seed, 11) - unit(b.seed, 11));
    for (const m of group) {
      const rank = scattered.indexOf(m);
      let along: number;
      let spread = 1;
      let depth = 1;
      if (rank >= 0) along = (rank + 0.5 + 0.8 * (unit(m.seed, 12) - 0.5)) / scattered.length;
      else {
        const knot = Math.floor(unit(m.seed, 16) * knots);
        along =
          (knot + 0.5 + 0.5 * (unit(projectSeed, 40 + knot) - 0.5)) / knots +
          (gauss(m.seed, 17) * 9) / Math.max(40, arc * ring);
        spread = w.knotSpread;
        depth = w.knotDepth;
      }
      const angle = start + clamp01(along) * arc;
      const h = gauss(m.seed, 14) * w.depthPx * depth;
      // On the tilted plane a light at r and h is never nearer the first mate
      // on screen than r·cos(tilt) − |h|·sin(tilt), its distance as it turns
      // across the tilt's axis, and a warp only opens the tilt; so this radius
      // keeps every place `clearPx` out at every turn.
      const inner = (w.clearPx + Math.abs(h) * Math.sin(tilt)) / Math.cos(tilt);
      const r = Math.max(
        inner,
        Math.min(w.outerPx, ring + gauss(m.seed, 13) * w.spreadPx * grow * spread),
      );
      places.set(m.key, { x: r * Math.cos(angle), y: r * Math.sin(angle), h });
    }
    start += arc + gap;
  }
  return places;
}

const distance = (a: WebPlace, b: WebPlace) => Math.hypot(a.x - b.x, a.y - b.y, a.h - b.h);

/**
 * The web's links among `places`: each linked member to its up to
 * `perCrewmate` nearest same-project neighbours within the reach, a link
 * counted once whichever end chose it, and up to `bridges` faint links
 * between each project and the next round the ring, the nearest pairs within
 * `bridgeReach` reaches.
 */
export function webLinks(
  members: readonly WebMember[],
  places: ReadonlyMap<string, WebPlace>,
): WebEdge[] {
  const l = MASSIVE_FLEET.links;
  const edges: WebEdge[] = [];
  const seen = new Set<string>();
  const projects = projectOrder(members);
  // A project with no linked member has no lights to bridge from: the next one round the ring takes its place.
  const groups = projects
    .map((project) => members.filter((m) => m.project === project && m.linked && places.has(m.key)))
    .filter((group) => group.length > 0);
  for (const group of groups) {
    for (const m of group) {
      const at = places.get(m.key) as WebPlace;
      const near: Array<{ d: number; key: string }> = [];
      for (const other of group) {
        if (other === m) continue;
        const d = distance(at, places.get(other.key) as WebPlace);
        if (d <= l.reachPx) near.push({ d, key: other.key });
      }
      near.sort((a, b) => a.d - b.d || (a.key < b.key ? -1 : 1));
      for (const { key } of near.slice(0, l.perCrewmate)) {
        const id = m.key < key ? `${m.key}\n${key}` : `${key}\n${m.key}`;
        if (seen.has(id)) continue;
        seen.add(id);
        edges.push({ a: m.key, b: key, kind: "mesh" });
      }
    }
  }
  if (!l.betweenProjects || groups.length < 2) return edges;
  // Round the ring the last project's arc meets the first's; two projects meet once.
  const pairs = groups.length === 2 ? 1 : groups.length;
  for (let i = 0; i < pairs; i++) {
    const from = groups[i] ?? [];
    const to = groups[(i + 1) % groups.length] ?? [];
    const near: Array<{ d: number; a: string; b: string }> = [];
    for (const a of from)
      for (const b of to) {
        const d = distance(places.get(a.key) as WebPlace, places.get(b.key) as WebPlace);
        if (d <= l.reachPx * l.bridgeReach) near.push({ d, a: a.key, b: b.key });
      }
    near.sort((x, y) => x.d - y.d);
    for (const { a, b } of near.slice(0, l.bridges)) edges.push({ a, b, kind: "bridge" });
  }
  return edges;
}

/** A place on the halo's plane turned `turn` rad round the first mate and seen on the tilted plane. */
export function projectWeb(
  p: WebPlace,
  turn: number,
  flatten = 0,
): { x: number; y: number; z: number } {
  const w = MASSIVE_FLEET.web;
  // The tunnel warp opens the halo toward face-on, as it does the galaxy.
  const tilt = w.tiltDeg * (Math.PI / 180) * (1 - flatten);
  const n = p.x * Math.cos(turn) - p.y * Math.sin(turn);
  const o = p.x * Math.sin(turn) + p.y * Math.cos(turn);
  const s = o * Math.cos(tilt) - p.h * Math.sin(tilt);
  const g = o * Math.sin(tilt) + p.h * Math.cos(tilt);
  return {
    x: n * Math.cos(w.node) - s * Math.sin(w.node),
    y: n * Math.sin(w.node) + s * Math.cos(w.node),
    z: g,
  };
}

/** How far the web has turned at `time` (ms of the orbit's clock), rad; the galaxy's way, slower. */
export function webPhase(time: number): number {
  return -(time / 1000) * (Math.PI / 180) * MASSIVE_FLEET.web.degPerSec;
}

/** What one frame of the orbit hands the web. */
export type WebTick = {
  now: number;
  settled: boolean;
  dt: number;
  /** The orbit's clock, ms, the rush's and warps' lead included: what turns the halo. */
  time: number;
  /** How far a warp opens the formation toward face-on, 0..1. */
  flatten: number;
};

type Live = { place: WebPlace; seed: number; working: boolean; mark: boolean };

/** Whether two member lists name the same crew, projects and linked flags in the same order. */
function sameLayout(a: readonly WebMember[], b: readonly WebMember[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (!x || !y || x.key !== y.key || x.project !== y.project || x.linked !== y.linked)
      return false;
  }
  return true;
}

export class CrewWeb {
  /** How far the formation has come into the web, 0..1. */
  blend = 0;
  private on = false;
  private from = 0;
  private at = Number.NEGATIVE_INFINITY;
  private style: "wire" | "glide" = "glide";
  /** The crewmate over the threshold, whom the wire-up starts from. */
  private origin: string | null = null;
  private progress = 1;
  private settled = true;
  private time = 0;
  private flatten = 0;
  private live = new Map<string, Live>();
  private targets = new Map<string, WebPlace>();
  private edges: WebEdge[] = [];
  private layoutKey = "";
  /** The members as the last frame listed them: an unchanged roster skips building and sorting the layout key. */
  private lastMembers: readonly WebMember[] = [];
  /** The light a link's wire-up leaves on its ends, easing out. */
  private flashes = new Map<string, number>();
  /** Each linked member's neighbours along links drawn this frame, for a request's pulses. */
  private neighbours = new Map<string, string[]>();

  /**
   * Advance the switch and the places: `members` are the formation's crew
   * not leaving and its program marks, `count` its crew not leaving,
   * `landed` how many of those have landed, `newest` the crewmate who
   * arrived last. The moment waits for the crewmate over the threshold to
   * land; a settled frame shows the web as it will be.
   */
  advance(
    members: readonly WebMember[],
    count: number,
    landed: number,
    newest: string | null,
    tick: WebTick,
  ): void {
    this.settled = tick.settled;
    this.time = tick.time;
    this.flatten = tick.flatten;
    this.step(count, landed, newest, tick.now, tick.settled);
    if (!this.on && this.blend <= 0) {
      if (this.live.size > 0) {
        this.live.clear();
        this.targets.clear();
        this.edges = [];
        this.layoutKey = "";
        this.lastMembers = [];
        this.flashes.clear();
        this.neighbours.clear();
      }
      return;
    }
    if (!sameLayout(members, this.lastMembers)) {
      this.lastMembers = members.map((m) => ({ ...m }));
      // The layout follows who is in which project, never the order they are listed in.
      const key = members
        .map((m) => `${m.key}\t${m.project}\t${m.linked ? 1 : 0}`)
        .sort()
        .join("\n");
      if (key !== this.layoutKey) {
        this.layoutKey = key;
        this.targets = webPlaces(members);
        this.edges = webLinks(members, this.targets);
      }
    }
    const ease = tick.settled ? 1 : 1 - Math.exp(-tick.dt / (MASSIVE_FLEET.web.settleMs / 1000));
    for (const m of members) {
      const target = this.targets.get(m.key);
      if (!target) continue;
      const live = this.live.get(m.key);
      if (!live) {
        this.live.set(m.key, {
          place: { ...target },
          seed: seedOf(m.key),
          working: m.working,
          mark: m.key.startsWith("mark:"),
        });
        continue;
      }
      live.working = m.working;
      live.place.x += (target.x - live.place.x) * ease;
      live.place.y += (target.y - live.place.y) * ease;
      live.place.h += (target.h - live.place.h) * ease;
    }
    // Falling back plays no light, so a wire-up's last flashes go with it.
    const fade = tick.settled || !this.on ? 0 : Math.exp(-tick.dt / 0.35);
    for (const [k, v] of this.flashes) {
      const next = v * fade;
      if (next < 0.01) this.flashes.delete(k);
      else this.flashes.set(k, next);
    }
  }

  /** Advance the switch alone (./crewWeb.test.ts drives it directly). */
  step(count: number, landed: number, newest: string | null, now: number, settled: boolean): void {
    const want = massiveFleet(count);
    const m = MASSIVE_FLEET.moment;
    if (settled) {
      this.on = want;
      this.blend = this.from = want ? 1 : 0;
      this.at = Number.NEGATIVE_INFINITY;
      this.progress = 1;
      this.origin = null;
      return;
    }
    const awaitingLanding = want && !this.on && !massiveFleet(landed);
    if (want !== this.on && !awaitingLanding) {
      this.on = want;
      this.from = this.blend;
      this.at = now;
      this.style = want ? m.style : "glide";
      this.origin = want ? newest : null;
    }
    const duration = this.on ? m.durationMs : m.backMs;
    this.progress = clamp01((now - this.at) / duration);
    const to = this.on ? 1 : 0;
    const share =
      this.on && this.style === "wire" ? clamp01(this.progress / m.foldShare) : this.progress;
    this.blend = this.from + (to - this.from) * share;
  }

  /** Whether the links are wiring up from the newcomer this frame. */
  private get wiring(): boolean {
    return this.on && this.style === "wire" && this.progress < 1;
  }

  /** Forget a crewmate or mark that has gone. */
  forget(key: string): void {
    this.live.delete(key);
    this.flashes.delete(key);
  }

  /** Where `key` sits in the web on screen axes, turned and drifting, at `scale` of its distance out. */
  scene(key: string, scale = 1): ScenePoint | null {
    const live = this.live.get(key);
    if (!live) return null;
    const drift = this.settled ? 0 : MASSIVE_FLEET.motion.driftPx * (live.mark ? 0.5 : 1);
    const pace = live.working || live.mark ? 0.32 : 0.14;
    const t = this.time / 1000;
    const wobble = (axis: number) =>
      drift *
      Math.sin(
        t * pace * (0.6 + unit(live.seed, 23 + axis) * 0.8) + unit(live.seed, 20 + axis) * TAU,
      );
    const p = projectWeb(
      {
        x: (live.place.x + wobble(0)) * scale,
        y: (live.place.y + wobble(1)) * scale,
        h: (live.place.h + wobble(2)) * scale,
      },
      this.settled ? webPhase(0) : webPhase(this.time),
      this.flatten,
    );
    return { ...p, depth: 0.5 + p.z / 512 };
  }

  /** How far `key` has come into the web: the members leave the galaxy a little apart. */
  private share(key: string): number {
    const live = this.live.get(key);
    if (!live || this.blend <= 0) return 0;
    if (this.blend >= 1) return 1;
    return clamp01((this.blend - 0.25 * unit(live.seed, 31)) / 0.75);
  }

  /**
   * `today`, the galaxy's (or the orbits') scene point for `key`, blended
   * toward its place in the web as far as it has come; the glide turns round
   * the first mate rather than cutting across, so the crew sweep into place.
   */
  blendScene(today: ScenePoint, key: string, scale: number): ScenePoint {
    const k = easeInOut(this.share(key));
    if (k <= 0) return today;
    const to = this.scene(key, scale);
    if (!to) return today;
    if (k >= 1) return to;
    const a0 = Math.atan2(today.y, today.x);
    let turn = Math.atan2(to.y, to.x) - a0;
    while (turn > Math.PI) turn -= TAU;
    while (turn < -Math.PI) turn += TAU;
    const r0 = Math.hypot(today.x, today.y);
    const r = r0 + (Math.hypot(to.x, to.y) - r0) * k;
    const a = a0 + turn * k;
    return {
      x: r * Math.cos(a),
      y: r * Math.sin(a),
      z: today.z + (to.z - today.z) * k,
      depth: today.depth + (to.depth - today.depth) * k,
    };
  }

  /** What a crewmate's frame carries of the web: nothing outside it. */
  crewFrame(key: string): { web?: { blend: number; flash: number } } {
    if (this.blend <= 0) return {};
    return { web: { blend: this.blend, flash: this.flashes.get(key) ?? 0 } };
  }

  /**
   * The links as this frame draws them: each fades as the drift stretches it
   * past its reach, comes in with the web, and while the moment wires up,
   * lights as the front running out from the newcomer reaches it, flashing
   * its ends.
   */
  links(): WebLinkFrame[] {
    this.neighbours.clear();
    if (this.blend <= 0.02) return [];
    const l = MASSIVE_FLEET.links;
    const m = MASSIVE_FLEET.moment;
    const wiring = this.wiring;
    const origin = wiring && this.origin ? this.scene(this.origin) : null;
    const front = smooth(m.wireFrom, 1, this.progress) * m.wireReachPx;
    const arriving = this.on && this.progress < 1;
    const comeIn = smooth(0.8, 1, this.blend);
    const out: WebLinkFrame[] = [];
    // Each light is projected once a frame, however many links it ends.
    const projected = new Map<string, ScenePoint | null>();
    const at = (key: string) => {
      let p = projected.get(key);
      if (p === undefined) {
        p = this.scene(key);
        projected.set(key, p);
      }
      return p;
    };
    for (const edge of this.edges) {
      const a = at(edge.a);
      const b = at(edge.b);
      if (!a || !b) continue;
      const reach = edge.kind === "bridge" ? l.reachPx * l.bridgeReach : l.reachPx;
      const stretch =
        1 -
        smooth(reach * l.fadeFrom, reach * l.fadeTo, Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z));
      if (stretch <= 0.01) continue;
      let light = stretch * comeIn;
      if (origin) {
        const mid = Math.hypot(
          (a.x + b.x) / 2 - origin.x,
          (a.y + b.y) / 2 - origin.y,
          (a.z + b.z) / 2 - origin.z,
        );
        light *= smooth(mid - 24, mid + 24, front);
        if (Math.abs(front - mid) < 20) {
          this.flashes.set(edge.a, Math.max(this.flashes.get(edge.a) ?? 0, 0.75));
          this.flashes.set(edge.b, Math.max(this.flashes.get(edge.b) ?? 0, 0.75));
        }
      } else light *= arriving ? smooth(0.6, 1, this.progress) : this.blend;
      if (light < 0.01) continue;
      if (edge.kind === "mesh" && stretch > 0.5) {
        this.neighbours.set(edge.a, [...(this.neighbours.get(edge.a) ?? []), edge.b]);
        this.neighbours.set(edge.b, [...(this.neighbours.get(edge.b) ?? []), edge.a]);
      }
      out.push({ fromId: edge.a, toId: edge.b, kind: edge.kind, light });
    }
    return out;
  }

  /**
   * A finished request's light running out along `key`'s links, `since` ms
   * after it finished, at `strength`: none once it has run its course, while
   * the web is still coming in, or on a settled frame.
   */
  pulses(key: string, since: number, strength: number): WebPulse[] {
    const motion = MASSIVE_FLEET.motion;
    if (!motion.signals || this.settled || this.blend < 0.9) return [];
    if (since < 0 || since >= motion.pulseMs || strength <= 0) return [];
    const t = since / motion.pulseMs;
    return (this.neighbours.get(key) ?? []).map((toId) => ({ fromId: key, toId, t, strength }));
  }

  /** Every link the web keeps now, for the tests. */
  edgeList(): readonly WebEdge[] {
    return this.edges;
  }
}
