import { describe, expect, it } from "vitest";
import staged from "../../../../../tests/fixtures/crew-orbits/massive-fleet-settings.json";
import { ComputerOrbits, HOME_COMPUTER } from "./computers";
import type { CrewColors } from "./crewmate";
import {
  CrewWeb,
  projectOrder,
  projectWeb,
  type WebMember,
  type WebPlace,
  webLinks,
  webPlaces,
} from "./crewWeb";
import { drawWebCrewmate } from "./crewWebPaint";
import { crewHit } from "./hover";
import { CrewOrbit, DEFAULT_ORBIT, type OrbitFrame } from "./orbit";
import { MASSIVE_FLEET } from "./orbitalPlanes";

// The captain's picks on INF-16390's plan: past 96 crew each formation takes
// the crew web, a halo of points of light placed by project, each linked to
// its up to 4 nearest same-project neighbours within 46 px, with up to 3
// faint bridges between neighbouring projects; crossing upward wires the web
// up from the newcomer every time, and falling back glides in 0.6 s with no light.
const fleet = staged.massive_fleet;

const adaptive = () => new CrewOrbit(0, { ...DEFAULT_ORBIT }, () => 0.37, "adaptive");

/** A deterministic stream of 0..1 draws (mulberry32) for a seed. */
function draws(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A task id as the record writes them: a random version-4 uuid. */
function taskId(next: () => number): string {
  const hex = (n: number) =>
    Array.from({ length: n }, () => Math.floor(next() * 16).toString(16)).join("");
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${"89ab"[Math.floor(next() * 4)]}${hex(3)}-${hex(12)}`;
}

/** Real fleets lean on one or two projects; the rest are small. */
const PROJECT_NAMES = ["infinitary", "website", "docs-site", "phone", "android", "billing", "lab"];

/**
 * A roster as a massive fleet's board names it: one to seven projects of
 * uneven size, a few crewmates whose project the board does not name yet,
 * and a share circling another, riding a program or marking one, which take
 * no links of their own.
 */
function roster(next: () => number, size: number): WebMember[] {
  const projects = PROJECT_NAMES.slice(0, 1 + Math.floor(next() * PROJECT_NAMES.length));
  const weights = projects.map((_, i) => 1 / (i + 1) ** 1.3);
  const total = weights.reduce((s, w) => s + w, 0);
  const members: WebMember[] = [];
  for (let i = 0; i < size; i++) {
    let pick = next() * total;
    let project = projects[projects.length - 1] ?? "";
    for (const [j, w] of weights.entries()) {
      pick -= w;
      if (pick <= 0) {
        project = projects[j] ?? "";
        break;
      }
    }
    if (next() < 0.03) project = "";
    const mark = next() < 0.02;
    members.push({
      key: mark ? `mark:${taskId(next)}` : taskId(next),
      project,
      linked: !mark && next() > 0.1,
      working: next() < 0.3,
    });
  }
  return members;
}

const distance = (a: WebPlace, b: WebPlace) => Math.hypot(a.x - b.x, a.y - b.y, a.h - b.h);
const pairKey = (a: string, b: string) => (a < b ? `${a}\n${b}` : `${b}\n${a}`);

describe("the crew web's link rule", () => {
  // Formal verification: a property test, since the places are continuous and no finite set of cases covers them.
  const SEED = "crew-web-links-2026-12-22";
  const CASES = 120;

  it(`links each crewmate to its up to ${fleet.links.perCrewmate} nearest same-project neighbours within ${fleet.links.reachPx} px, and bridges only neighbouring projects (seed ${SEED}, ${CASES} rosters)`, () => {
    const next = draws(
      [...SEED].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261),
    );
    for (let n = 0; n < CASES; n++) {
      const members = roster(next, 97 + Math.floor(next() * 404));
      const places = webPlaces(members);
      const edges = webLinks(members, places);
      const byKey = new Map(members.map((m) => [m.key, m]));
      const at = (key: string) => places.get(key) as WebPlace;

      // The mesh: each linked crewmate's nearest same-project linked neighbours within the reach, at most four.
      const want = new Set<string>();
      for (const m of members) {
        if (!m.linked) continue;
        const near = members
          .filter((o) => o !== m && o.linked && o.project === m.project)
          .map((o) => ({ key: o.key, d: distance(at(m.key), at(o.key)) }))
          .filter((o) => o.d <= fleet.links.reachPx)
          .sort((a, b) => a.d - b.d)
          .slice(0, fleet.links.perCrewmate);
        for (const o of near) want.add(pairKey(m.key, o.key));
      }
      const mesh = edges.filter((e) => e.kind === "mesh").map((e) => pairKey(e.a, e.b));
      expect(new Set(mesh).size).toBe(mesh.length);
      expect(new Set(mesh)).toEqual(want);

      // The bridges: only between projects next to each other round the ring, at most three a pair, within three reaches.
      const order = projectOrder(members).filter((p) =>
        members.some((m) => m.project === p && m.linked),
      );
      const neighbours = new Set<string>();
      if (order.length > 1)
        for (const [i, p] of order.entries())
          neighbours.add(pairKey(p, order[(i + 1) % order.length] ?? ""));
      const perPair = new Map<string, number>();
      for (const e of edges.filter((e) => e.kind === "bridge")) {
        const a = byKey.get(e.a);
        const b = byKey.get(e.b);
        expect(a?.linked && b?.linked).toBe(true);
        expect(a?.project).not.toBe(b?.project);
        const pair = pairKey(a?.project ?? "", b?.project ?? "");
        expect(neighbours.has(pair)).toBe(true);
        expect(distance(at(e.a), at(e.b))).toBeLessThanOrEqual(fleet.links.reachPx * 3);
        perPair.set(pair, (perPair.get(pair) ?? 0) + 1);
      }
      for (const count of perPair.values()) expect(count).toBeLessThanOrEqual(3);
      if (!fleet.links.betweenProjects) expect(perPair.size).toBe(0);
    }
  });

  it("places every member of the fleet on the halo, no two at one point", () => {
    const next = draws(97);
    const members = roster(next, 400);
    const places = webPlaces(members);
    expect(places.size).toBe(members.length);
    const seen = new Set([...places.values()].map((p) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`));
    expect(seen.size).toBe(members.length);
    // A light held at the rim measures a rounding error past it, as cos and sin rebuild it.
    for (const p of places.values())
      expect(Math.hypot(p.x, p.y)).toBeLessThanOrEqual(MASSIVE_FLEET.web.outerPx + 1e-9);
  });
});

// The captain's ask on the crew web: "its radius seems a bit too small so it's
// tightly overlapping with the first mate character.. can we increase the
// radius by a bit to avoid the overlap?" The first mate's 300 px stage canvas
// (HomeMate.tsx) draws its body at 0.27 of that, 81 px; its tesseract's
// corners reach 1.167 of it as it turns (firstmatePainter.ts's projection),
// and its celebration draws it 1.1 times as big.
const FIRST_MATE_REACH_PX = 104;

describe("the crew web clears the first mate", () => {
  // Formal verification: a property test, since the places and turns are continuous and no finite set of cases covers them.
  const SEED = "crew-web-clear-2026-12-23";
  const CASES = 120;

  it(`keeps every light's glow off the first mate's body at every turn of the halo and every warp (seed ${SEED}, ${CASES} rosters)`, () => {
    const clear = FIRST_MATE_REACH_PX + MASSIVE_FLEET.nodes.workingGlowPx;
    const next = draws(
      [...SEED].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261),
    );
    let nearest = { out: Number.POSITIVE_INFINITY, at: "" };
    for (let n = 0; n < CASES; n++) {
      const members = roster(next, 97 + Math.floor(next() * 404));
      for (const [key, p] of webPlaces(members)) {
        // A light comes nearest the first mate as the halo turns it across the tilt's axis.
        const across = Math.PI / 2 - Math.atan2(p.y, p.x);
        for (const turn of [across, across + Math.PI, next() * 2 * Math.PI])
          for (const flatten of [0, next(), 1]) {
            const seen = projectWeb(p, turn, flatten);
            const out = Math.hypot(seen.x, seen.y);
            if (out < nearest.out)
              nearest = {
                out,
                at: `${key} of ${members.length}, turn ${turn}, flatten ${flatten}`,
              };
          }
      }
    }
    expect(nearest.out, nearest.at).toBeGreaterThanOrEqual(clear - 1e-9);
  });
});

function seed(m: CrewOrbit, count: number, from = 0) {
  for (let i = from; i < from + count; i++)
    m.spawn(`c${i}`, i % 3 === 0 ? "working" : "idle", 0, true);
  m.settleBootRoster(0);
}
function run(m: CrewOrbit, from: number, until: number, look: (f: OrbitFrame, t: number) => void) {
  for (let t = from; t <= until; t += 16) look(m.update(t), t);
}

describe("the crew web on the stage", () => {
  it(`keeps the galaxy at ${fleet.threshold} crew and takes the web at ${fleet.threshold + 1}`, () => {
    const at96 = adaptive();
    seed(at96, fleet.threshold);
    const today = at96.update(0, true);
    expect(today.web).toBeUndefined();
    expect(today.galaxy?.blend).toBe(1);
    expect(today.crew.every((c) => c.web === undefined)).toBe(true);

    const at97 = adaptive();
    seed(at97, fleet.threshold + 1);
    const frame = at97.update(0, true);
    expect(frame.web?.blend).toBe(1);
    expect(frame.web?.links.length).toBeGreaterThan(0);
    expect(frame.crew.every((c) => c.web?.blend === 1)).toBe(true);
    // The galaxy's dust is gone with it.
    expect(frame.galaxy).toBeUndefined();
  });

  it("switches each formation on its own count", () => {
    const model = new ComputerOrbits(0, () => 0.37);
    model.configure([{ id: "peer", kind: "work", name: "Peer", pairedAt: 1, inReach: true }]);
    const place = (id: string, computer: string | null) => {
      model.setPlacement(id, computer);
      model.spawn(id, "working", 0, true);
    };
    for (let i = 0; i < fleet.threshold; i++) place(`h${i}`, null);
    for (let i = 0; i <= fleet.threshold; i++) place(`r${i}`, "peer");
    model.settleBootRoster(0);
    const frame = model.update(0, true);
    const home = frame.crew.filter((c) => c.computerId === HOME_COMPUTER);
    const peer = frame.crew.filter((c) => c.computerId === "peer");
    expect(home.every((c) => c.web === undefined && c.galaxy?.blend === 1)).toBe(true);
    expect(peer.every((c) => c.web?.blend === 1)).toBe(true);
    // The peer's links join only its own crew.
    const ids = new Set(peer.map((c) => c.id));
    for (const link of frame.web?.links ?? []) {
      expect(ids.has(link.fromId)).toBe(true);
      expect(ids.has(link.toId)).toBe(true);
    }
  });

  it("places the crew by project: each project's lights share one arc of the halo", () => {
    const m = adaptive();
    seed(m, 160);
    const projects = new Map(
      m.present().map((id, i) => [id, ["atlas", "beacon", "comet"][i % 3] ?? ""]),
    );
    m.setProjectOf(projects);
    const frame = m.update(0, true);
    const links = frame.web?.links ?? [];
    expect(links.length).toBeGreaterThan(0);
    for (const link of links.filter((l) => l.kind === "mesh"))
      expect(projects.get(link.fromId)).toBe(projects.get(link.toId));
    const bridges = links.filter((l) => l.kind === "bridge");
    expect(bridges.length).toBeGreaterThan(0);
    expect(bridges.length).toBeLessThanOrEqual(3 * 3);
    for (const link of bridges) expect(projects.get(link.fromId)).not.toBe(projects.get(link.toId));
  });

  it("wires up from the newcomer once the crewmate over the threshold lands, every time, and glides back with no light", () => {
    const m = adaptive();
    seed(m, fleet.threshold);
    m.update(0, true);
    const crossUp = (at: number, id: string) => {
      m.spawn(id, "idle", at);
      let landed = Number.NaN;
      let firstLink: OrbitFrame["web"] | undefined;
      run(m, at, at + DEFAULT_ORBIT.spawnMs + fleet.moment.durationS * 1000 + 400, (f, t) => {
        const arrival = f.crew.find((c) => c.id === id);
        if (arrival?.phase === "spawning") expect(f.web).toBeUndefined();
        else if (Number.isNaN(landed)) landed = t;
        if (!firstLink && (f.web?.links.length ?? 0) > 0) firstLink = f.web;
      });
      expect(landed).toBeGreaterThanOrEqual(at + DEFAULT_ORBIT.spawnMs - 16);
      // The lights fold in over the first 55% of the moment; the links wire up after.
      const folded = m.update(
        landed + MASSIVE_FLEET.moment.foldShare * fleet.moment.durationS * 1000 + 16,
      );
      expect(folded.web?.blend).toBe(1);
      // The first links lit are the newcomer's own neighbourhood.
      const newcomer = m
        .update(landed + fleet.moment.durationS * 1000 + 16)
        .crew.find((c) => c.id === id);
      const lit = firstLink?.links ?? [];
      expect(lit.length).toBeGreaterThan(0);
      if (newcomer) {
        const byId = new Map(
          m.update(landed + fleet.moment.durationS * 1000 + 32).crew.map((c) => [c.id, c]),
        );
        const reach = (l: { fromId: string; toId: string }) => {
          const a = byId.get(l.fromId);
          const b = byId.get(l.toId);
          return a && b
            ? Math.hypot((a.x + b.x) / 2 - newcomer.x, (a.y + b.y) / 2 - newcomer.y)
            : 0;
        };
        const all = (m.update(landed + fleet.moment.durationS * 1000 + 48).web?.links ?? []).map(
          reach,
        );
        const median = [...all].sort((a, b) => a - b)[Math.floor(all.length / 2)] ?? 0;
        for (const l of lit) expect(reach(l)).toBeLessThan(median);
      }
      return landed + fleet.moment.durationS * 1000 + 64;
    };
    let t = crossUp(1000, "c96");
    m.leave("c0", "away", t);
    let midway = 0;
    run(m, t, t + 800, (f, now) => {
      for (const c of f.crew) expect(c.web?.flash ?? 0).toBe(0);
      if (now - t <= 300) midway = f.web?.blend ?? 0;
      if (now - t >= 616) expect(f.web).toBeUndefined();
    });
    expect(midway).toBeGreaterThan(0);
    expect(midway).toBeLessThan(1);
    t = crossUp(t + 2000, "c97");
    expect(m.update(t + 16).crew.filter((c) => c.phase !== "leaving")).toHaveLength(97);
  });

  it("paints one settled frame under reduced motion: no turn, no drift, no pulses", () => {
    const m = adaptive();
    seed(m, 120);
    const first = m.update(0, true);
    m.flicker("c0", 1, 5000);
    const later = m.update(5000, true);
    expect(later.web?.blend).toBe(1);
    expect(later.web?.pulses).toEqual([]);
    for (const c of first.crew) {
      const again = later.crew.find((n) => n.id === c.id);
      expect(again?.x).toBeCloseTo(c.x, 6);
      expect(again?.y).toBeCloseTo(c.y, 6);
    }
  });

  it("sends a finished request's light along the working crewmate's links", () => {
    const m = adaptive();
    seed(m, 120);
    m.update(0, true);
    run(m, 16, 400, () => {});
    const linked = m.update(416).web?.links.find((l) => l.kind === "mesh");
    if (!linked) throw new Error("the web has no links");
    m.flicker(linked.fromId, 1, 432);
    const pulses = m.update(560).web?.pulses.filter((p) => p.fromId === linked.fromId) ?? [];
    expect(pulses.length).toBeGreaterThan(0);
    for (const p of pulses) expect(p.t).toBeGreaterThan(0);
    // Its own light flashes with the request.
    expect(m.update(576).crew.find((c) => c.id === linked.fromId)?.flicker).toBeGreaterThan(0);
    expect(m.update(432 + MASSIVE_FLEET.motion.pulseMs + 16).web?.pulses).toEqual([]);
  });

  it("circles waiters and reviewers at 11 px and rides program parts on a 16 px ring", () => {
    const m = adaptive();
    for (let i = 0; i < 110; i++) m.spawn(`c${i}`, "idle", 0, true);
    for (const id of ["part-a", "part-b"]) m.spawn(id, "working", 0, true);
    m.setPrograms(
      [
        {
          id: "survey",
          state: "live",
          parts: [
            { id: "part-a", state: "live" },
            { id: "part-b", state: "live" },
          ],
        },
      ],
      0,
    );
    m.setDependencies([
      { waiterId: "c3", mode: "satellite", blockerId: "c2", index: 0, count: 1, arrows: ["c2"] },
    ]);
    m.settleBootRoster(0);
    const frame = m.update(0, true);
    const at = (id: string) => frame.crew.find((c) => c.id === id);
    const waiter = at("c3");
    const blocker = at("c2");
    if (!waiter || !blocker) throw new Error("the wait is not on the stage");
    const apart = Math.hypot(waiter.x - blocker.x, waiter.y - blocker.y);
    expect(apart).toBeGreaterThan(2);
    expect(apart).toBeLessThanOrEqual(fleet.motion.reviewCirclePx + 0.5);
    const program = frame.programs.find((p) => p.id === "survey");
    if (!program) throw new Error("the program is not on the stage");
    for (const node of program.nodes) {
      const out = Math.hypot(node.x - program.x, node.y - program.y);
      expect(out).toBeGreaterThan(2);
      expect(out).toBeLessThanOrEqual(fleet.motion.programRingPx + 0.5);
    }
    // Neither the waiter nor the parts take links of their own.
    for (const link of frame.web?.links ?? [])
      for (const id of ["c3", "part-a", "part-b"]) {
        expect(link.fromId).not.toBe(id);
        expect(link.toId).not.toBe(id);
      }
  });

  it("lets the pointer find each light, and only within its own reach", () => {
    const m = adaptive();
    seed(m, 300);
    const crew = m.update(0, true).crew;
    let found = 0;
    for (const c of crew) if (crewHit(crew, c.x, c.y) === c.id) found += 1;
    // Lights a hair apart give the pointer to the nearer; nearly every light is its own target.
    expect(found / crew.length).toBeGreaterThan(0.97);
    const out = crew.reduce((far, c) =>
      Math.hypot(c.x, c.y) > Math.hypot(far.x, far.y) ? c : far,
    );
    const away = Math.hypot(out.x, out.y);
    const reach = MASSIVE_FLEET.nodes.hitPx + 1;
    expect(
      crewHit(crew, out.x + (out.x / away) * reach, out.y + (out.y / away) * reach),
    ).toBeNull();
  });
});

describe("the web's switch", () => {
  it("never plays the moment on a settled frame", () => {
    const web = new CrewWeb();
    web.step(fleet.threshold + 1, fleet.threshold + 1, "c96", 0, true);
    expect(web.blend).toBe(1);
    web.step(fleet.threshold, fleet.threshold, null, 10, true);
    expect(web.blend).toBe(0);
  });
});

/** A 2D context that counts the tapered rays a frame paints (each is one linear gradient) and draws nothing. */
function rayCounter() {
  let rays = 0;
  const gradient = { addColorStop: () => {} };
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get(target, key) {
      if (key in target) return target[key];
      if (key === "createLinearGradient")
        return () => {
          rays++;
          return gradient;
        };
      if (key === "createRadialGradient") return () => gradient;
      return () => {};
    },
    set(target, key, value) {
      target[key] = value;
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, rays: () => rays };
}

// INF-16390's plan keeps fixed stars as they are inside the web: a pinned
// crewmate keeps its solid and its glint's four rays at its sky place.
describe("a fixed star in the web", () => {
  it("keeps its glint's four rays past the threshold", () => {
    const m = adaptive();
    seed(m, fleet.threshold + 1);
    m.setPinned(["c5"]);
    const frame = m.update(16, true);
    expect(frame.web?.blend).toBe(1);
    const star = frame.crew.find((c) => c.id === "c5");
    expect(star?.star).toBe(1);
    const colors: CrewColors = { accent: [127, 220, 255], hot: [255, 162, 87], boost: 1 };
    const starCtx = rayCounter();
    if (star) drawWebCrewmate(starCtx.ctx, star, 0, 0, colors, 16, false);
    expect(starCtx.rays()).toBe(4);
  });
});
