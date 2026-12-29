import Foundation
import CoreGraphics

/// The massive fleet's crew web, the twin of the desktop's (orbitalPlanes.ts MASSIVE_FLEET, crewWeb.ts; INF-16390's
/// approved plan): past 96 crew each formation, home and every other group on its own count, blends from the large
/// fleet's galaxy (PhoneLargeFleet) to a slowly turning halo round the first mate on the galaxy's tilt, each crewmate a
/// point of light placed by project and seeded by its id, linked to its nearest same-project neighbours. Distances are
/// the desktop's scene px; integer draws are JavaScript's 32-bit ones, so places and links match the desktop's exactly.
enum PhoneCrewWeb {
    static let tuning = CharacterCatalog.shared.massiveFleet

    /// Whether a formation holding `count` crew, none leaving, takes the web.
    static func massive(_ count: Int) -> Bool { count > tuning.threshold }

    /// A crewmate or program mark the web places: its key, its project ("" when the board names none), whether it takes
    /// links (crew circling another, program parts, fixed stars and marks take none) and whether it is working.
    struct Member: Equatable { let key: String; let project: String; let linked: Bool; let working: Bool }
    /// A place on the halo's own plane, scene px: x and y round the ring, h across it.
    struct Place: Equatable { var x, y, h: Double }
    enum Kind: String { case mesh, bridge }
    /// A link between two members: within a project, or a faint bridge to the next project round the ring.
    struct Edge: Equatable { let a, b: String; let kind: Kind }
    /// A link as this frame draws it, its ends by place (the formation's members, then the frame's glyphs): how much of
    /// its light it has before the ends' own.
    struct Link { var from, to: Int; let kind: Kind; let light: Double }
    /// A finished request's light running along one link, `t` of the way from its crewmate, its ends by place as a link's.
    struct Pulse { var from, to: Int; let t, strength: Double }

    /// JavaScript's string order, by UTF-16 code units, which the desktop's sorts use.
    static func before(_ a: String, _ b: String) -> Bool { a.utf16.lexicographicallyPrecedes(b.utf16) }

    /// A stable 32-bit seed for a crewmate or mark's key (FNV-1a), as the desktop's seedOf.
    static func seedOf(_ key: String) -> UInt32 {
        var h: UInt32 = 2166136261
        for unit in key.utf16 { h ^= UInt32(unit); h = h &* 16777619 }
        return h
    }

    /// A uniform 0..1 draw for `seed`, one per `salt`: Math.imul is the wrapping 32-bit multiply and `>>>` the logical
    /// shift, which UInt32's `&*` and `>>` are bit for bit.
    static func unit(_ seed: UInt32, _ salt: Int) -> Double {
        var e = ((seed &+ 1) &* 374761393) ^ (UInt32(truncatingIfNeeded: salt &+ 7) &* 668265263)
        e = (e ^ (e >> 13)) &* 1274126177
        e ^= e >> 16
        e = (e ^ (e >> 15)) &* 2246822519
        e ^= e >> 13
        return Double(e) / 4294967296
    }

    /// A normal draw for `seed`, cut at 2.4 deviations so no light strays far.
    static func gauss(_ seed: UInt32, _ salt: Int) -> Double {
        let a = max(1e-7, unit(seed, salt)), b = unit(seed, salt + 101)
        return max(-2.4, min(2.4, (-2 * log(a)).squareRoot() * cos(2 * .pi * b)))
    }

    static func smooth(_ from: Double, _ to: Double, _ x: Double) -> Double {
        let t = clamp01((x - from) / (to - from))
        return t * t * (3 - 2 * t)
    }

    /// JavaScript's Math.round for the counts here: halves round up.
    private static func round(_ x: Double) -> Int { Int((x + 0.5).rounded(.down)) }

    /// The projects in the order their arcs run round the ring: by id, an unnamed project last.
    static func projectOrder(_ members: [Member]) -> [String] {
        var seen = Set<String>(), ids: [String] = []
        for m in members where seen.insert(m.project).inserted { ids.append(m.project) }
        return ids.sorted { a, b in a == "" ? false : b == "" ? true : before(a, b) }
    }

    /// Every member's place on the halo's plane, as the desktop's webPlaces: each project an arc of the ring by its share
    /// of the members, a small gap between arcs; half of its members gather in knots, the rest scatter along the arc; the
    /// halo opens from `smallShare` of its radius at the threshold to its whole radius by `fullCrew`, and no light comes
    /// nearer the first mate on screen than `clearPx`.
    static func places(_ members: [Member]) -> [String: Place] {
        let w = tuning.web, n = members.count, threshold = Double(tuning.threshold)
        var places: [String: Place] = [:]
        guard n > 0 else { return places }
        let projects = projectOrder(members)
        let gap = projects.count > 1 ? w.gapRad : 0
        let grow = w.smallShare + (1 - w.smallShare) * clamp01((Double(n) - threshold) / max(1, w.fullCrew - threshold))
        let span = 2 * .pi - Double(projects.count) * gap, ring = w.ringPx * grow, tilt = w.tiltDeg * .pi / 180
        var start = w.startRad
        for project in projects {
            let group = members.filter { $0.project == project }.map { (key: $0.key, seed: seedOf($0.key)) }
                .sorted { $0.seed != $1.seed ? $0.seed < $1.seed : before($0.key, $1.key) }
            let arc = span * Double(group.count) / Double(n)
            let knots = max(1, round(Double(group.count) / w.knotCrew))
            let projectSeed = seedOf("project:" + project)
            // JavaScript's sort is stable: equal draws keep the group's order.
            let scattered = group.enumerated().filter { unit($0.element.seed, 15) >= w.knotShare }
                .map { (offset: $0.offset, key: $0.element.key, draw: unit($0.element.seed, 11)) }
                .sorted { $0.draw != $1.draw ? $0.draw < $1.draw : $0.offset < $1.offset }
            var rank: [String: Int] = [:]
            for (i, m) in scattered.enumerated() { rank[m.key] = i }
            for m in group {
                var along: Double, spread = 1.0, depth = 1.0
                if let r = rank[m.key] {
                    along = (Double(r) + 0.5 + 0.8 * (unit(m.seed, 12) - 0.5)) / Double(scattered.count)
                } else {
                    let knot = Int((unit(m.seed, 16) * Double(knots)).rounded(.down))
                    along = (Double(knot) + 0.5 + 0.5 * (unit(projectSeed, 40 + knot) - 0.5)) / Double(knots)
                        + gauss(m.seed, 17) * 9 / max(40, arc * ring)
                    spread = w.knotSpread; depth = w.knotDepth
                }
                let angle = start + clamp01(along) * arc, h = gauss(m.seed, 14) * w.depthPx * depth
                // On the tilted plane a light at r and h is never nearer the first mate on screen than
                // r·cos(tilt) − |h|·sin(tilt), and a warp only opens the tilt; so this radius keeps it `clearPx` out.
                let inner = (w.clearPx + abs(h) * sin(tilt)) / cos(tilt)
                let r = max(inner, min(w.outerPx, ring + gauss(m.seed, 13) * w.spreadPx * grow * spread))
                places[m.key] = Place(x: r * cos(angle), y: r * sin(angle), h: h)
            }
            start += arc + gap
        }
        return places
    }

    private static func distance(_ a: Place, _ b: Place) -> Double {
        let dx = a.x - b.x, dy = a.y - b.y, dh = a.h - b.h
        return (dx * dx + dy * dy + dh * dh).squareRoot()
    }

    /// The web's links among `places`, as the desktop's webLinks: each linked member to its up to `perCrewmate` nearest
    /// same-project neighbours within the reach, a link counted once whichever end chose it, and up to `bridges` faint
    /// links between each project and the next round the ring, the nearest pairs within `bridgeReach` reaches.
    static func links(_ members: [Member], places: [String: Place]) -> [Edge] {
        let l = tuning.links
        var edges: [Edge] = [], seen = Set<String>()
        // A project with no linked member has no lights to bridge from: the next one round the ring takes its place.
        let groups = projectOrder(members).map { project in
            members.filter { $0.project == project && $0.linked && places[$0.key] != nil }
        }.filter { !$0.isEmpty }
        for group in groups {
            for m in group {
                guard let at = places[m.key] else { continue }
                var near: [(d: Double, key: String)] = []
                for other in group where other.key != m.key {
                    guard let there = places[other.key] else { continue }
                    let d = distance(at, there)
                    if d <= l.reachPx { near.append((d, other.key)) }
                }
                near.sort { $0.d != $1.d ? $0.d < $1.d : before($0.key, $1.key) }
                for (_, key) in near.prefix(l.perCrewmate) {
                    let id = before(m.key, key) ? m.key + "\n" + key : key + "\n" + m.key
                    if seen.insert(id).inserted { edges.append(Edge(a: m.key, b: key, kind: .mesh)) }
                }
            }
        }
        guard l.betweenProjects, groups.count >= 2 else { return edges }
        // Round the ring the last project's arc meets the first's; two projects meet once.
        let pairs = groups.count == 2 ? 1 : groups.count
        for i in 0..<pairs {
            let from = groups[i], to = groups[(i + 1) % groups.count]
            var near: [(d: Double, a: String, b: String, order: Int)] = []
            for a in from {
                for b in to {
                    guard let pa = places[a.key], let pb = places[b.key] else { continue }
                    let d = distance(pa, pb)
                    if d <= l.reachPx * l.bridgeReach { near.append((d, a.key, b.key, near.count)) }
                }
            }
            near.sort { $0.d != $1.d ? $0.d < $1.d : $0.order < $1.order }
            for pair in near.prefix(l.bridges) { edges.append(Edge(a: pair.a, b: pair.b, kind: .bridge)) }
        }
        return edges
    }

    /// The halo's plane turned `turn` rad round the first mate and seen tilted, for every light on it: `flatten` opens it
    /// toward face-on as the tunnel warp does the galaxy.
    struct Halo {
        private let tilt: PhoneSceneRoster.Tilt, cosTurn, sinTurn: Double
        init(turn: Double, flatten: Double = 0) {
            tilt = .init(incline: tuning.web.tiltDeg * (.pi / 180) * (1 - flatten), node: tuning.web.node)
            cosTurn = cos(turn); sinTurn = sin(turn)
        }
        /// Where a place on the plane shows, z toward the camera.
        func project(_ p: Place) -> (x: Double, y: Double, z: Double) {
            let n = p.x * cosTurn - p.y * sinTurn, o = p.x * sinTurn + p.y * cosTurn
            let s = o * tilt.cosIncline - p.h * tilt.sinIncline, g = o * tilt.sinIncline + p.h * tilt.cosIncline
            return (n * tilt.cosNode - s * tilt.sinNode, n * tilt.sinNode + s * tilt.cosNode, g)
        }
    }
    static func project(_ p: Place, turn: Double, flatten: Double = 0) -> (x: Double, y: Double, z: Double) {
        Halo(turn: turn, flatten: flatten).project(p)
    }

    /// How far the web has turned after `seconds` of its formation's clock, rad: the galaxy's way, slower.
    static func phase(_ seconds: Double) -> Double { -seconds * (.pi / 180) * tuning.web.degPerSec }

    /// `today`, the galaxy's (or the orbits') point from the formation's center with its depth, blended `k` of the way
    /// toward `to`, its place in the web; the glide turns round the first mate rather than cutting across.
    static func blend(_ today: (point: CGPoint, depth: Double), toward to: (point: CGPoint, depth: Double), k: Double) -> (point: CGPoint, depth: Double) {
        guard k > 0 else { return today }
        guard k < 1 else { return to }
        let a0 = atan2(today.point.y, today.point.x)
        var turn = atan2(to.point.y, to.point.x) - a0
        while turn > .pi { turn -= 2 * .pi }
        while turn < -.pi { turn += 2 * .pi }
        let r0 = hypot(today.point.x, today.point.y), r = r0 + (hypot(to.point.x, to.point.y) - r0) * k, a = a0 + turn * k
        return (CGPoint(x: r * cos(a), y: r * sin(a)), today.depth + (to.depth - today.depth) * k)
    }

    /// One formation's switch into the web and back, times in seconds, as the desktop's CrewWeb.step: the wire-up waits
    /// for the crewmate over the threshold to land and plays every time, the solids folding into lights by `foldShare`
    /// of it; the way back glides with no light; a settled frame shows the web as it will be. Out of reach its clock
    /// pauses, as the galaxy's does.
    struct Switch {
        private(set) var blend = 0.0
        private(set) var on = false
        private var from = 0.0, at = -Double.infinity, wire = false
        /// The crewmate over the threshold, whom the wire-up starts from.
        private(set) var origin: String?
        private(set) var progress = 1.0
        private var previous: Double?, wasReachable = false
        private(set) var time = 0.0
        /// Whether the links are wiring up from the newcomer this frame.
        var wiring: Bool { on && wire && progress < 1 }
        mutating func step(count: Int, landed: Int, newest: String?, now clock: Double, settled: Bool, reachable: Bool = true) {
            defer { previous = clock; wasReachable = reachable }
            if let previous {
                guard reachable else { return }
                if wasReachable { time += max(0, clock - previous) }
            } else { time = clock }
            let now = time, want = PhoneCrewWeb.massive(count), m = PhoneCrewWeb.tuning.moment
            if settled {
                on = want; blend = want ? 1 : 0; from = blend; at = -.infinity; progress = 1; origin = nil
                return
            }
            let awaitingLanding = want && !on && !PhoneCrewWeb.massive(landed)
            if want != on && !awaitingLanding {
                on = want; from = blend; at = now; wire = want && m.style == "wire"; origin = want ? newest : nil
            }
            progress = clamp01((now - at) * 1000 / (on ? m.durationMs : m.backMs))
            let share = on && wire ? clamp01(progress / m.foldShare) : progress
            blend = from + ((on ? 1 : 0) - from) * share
        }
    }

    /// One formation's web, as the desktop's CrewWeb: the switch, each member's place easing to its target, the links,
    /// and the light a wire-up leaves on a link's ends. Members, links and pulses are named by place in the list
    /// `advance` last laid out.
    struct Formation {
        private(set) var change = Switch()
        var blend: Double { change.blend }
        private var settled = true, time = 0.0, flatten = 0.0
        /// One member's light on the halo.
        private struct Light {
            let mark: Bool, working: Bool
            /// Its seed's draws: each axis's share of the drift's pace and its start, and how late it leaves the galaxy.
            let pace: (Double, Double, Double), start: (Double, Double, Double), late: Double
            var target: Place, place: Place
            /// Where it sits this frame, drifting.
            var at: Place
            /// The light a link wiring up has left on it.
            var flash = 0.0
        }
        private var lights: [Light] = []
        private var keys: [String] = []
        /// Every link the web keeps now, its ends by place, and whether each carries a finished request this frame.
        private var edges: [(a: Int, b: Int, kind: Kind)] = []
        private var carries: [Bool] = []
        private var layout: (key: String, targets: [String: Place], edges: [Edge])?

        /// Advance the switch and the places: `members` are the formation's crew and its program marks, `same` whether
        /// they are the last call's, `count` its crew, `landed` how many of those have landed, `newest` the crewmate who
        /// arrived last, `time` its clock (s), which turns the halo and drifts the lights, and `flatten` how far a warp
        /// opens it face-on.
        mutating func advance(_ members: [Member], same: Bool, count: Int, landed: Int, newest: String?, now: Double, dt: Double,
                              time: Double, flatten: Double, settled: Bool, reachable: Bool = true) {
            self.settled = settled; self.time = time; self.flatten = flatten
            change.step(count: count, landed: landed, newest: newest, now: now, settled: settled, reachable: reachable)
            guard change.on || change.blend > 0 else {
                if !lights.isEmpty { lights = []; keys = []; edges = []; carries = []; layout = nil }
                return
            }
            let ease = settled ? 1 : 1 - exp(-dt / (PhoneCrewWeb.tuning.web.settleMs / 1000))
            if !same || lights.count != members.count { lay(members, ease: ease) }
            else {
                for i in lights.indices {
                    lights[i].place.x += (lights[i].target.x - lights[i].place.x) * ease
                    lights[i].place.y += (lights[i].target.y - lights[i].place.y) * ease
                    lights[i].place.h += (lights[i].target.h - lights[i].place.h) * ease
                }
            }
            // Falling back plays no light, so a wire-up's last flashes go with it.
            let fade = settled || !change.on ? 0 : exp(-dt / 0.35), drift = settled ? 0 : PhoneCrewWeb.tuning.motion.driftPx
            for i in lights.indices {
                let left = lights[i].flash * fade
                lights[i].flash = left < 0.01 ? 0 : left
                let l = lights[i], far = drift * (l.mark ? 0.5 : 1), pace = l.working || l.mark ? 0.32 : 0.14
                lights[i].at = Place(x: l.place.x + far * sin(time * pace * l.pace.0 + l.start.0), y: l.place.y + far * sin(time * pace * l.pace.1 + l.start.1),
                                     h: l.place.h + far * sin(time * pace * l.pace.2 + l.start.2))
            }
        }

        /// Lays the web out for a changed list: one already here eases from where it was, a newcomer starts at its place,
        /// and one that has gone is forgotten; a crewmate leaving flies home from where it was drawn.
        private mutating func lay(_ members: [Member], ease: Double) {
            // The layout follows who is in which project, never the order they are listed in or who is working.
            let key = members.map { "\($0.key)\t\($0.project)\t\($0.linked ? 1 : 0)" }.sorted().joined(separator: "\n")
            if key != layout?.key {
                let targets = PhoneCrewWeb.places(members)
                layout = (key, targets, PhoneCrewWeb.links(members, places: targets))
            }
            guard let layout else { return }
            let had = Dictionary(zip(keys, lights), uniquingKeysWith: { first, _ in first })
            lights = members.map { member in
                let seed = PhoneCrewWeb.seedOf(member.key), target = layout.targets[member.key] ?? Place(x: 0, y: 0, h: 0)
                func pace(_ axis: Int) -> Double { 0.6 + PhoneCrewWeb.unit(seed, 23 + axis) * 0.8 }
                func start(_ axis: Int) -> Double { PhoneCrewWeb.unit(seed, 20 + axis) * 2 * .pi }
                var place = target
                if let was = had[member.key]?.place {
                    place = Place(x: was.x + (target.x - was.x) * ease, y: was.y + (target.y - was.y) * ease, h: was.h + (target.h - was.h) * ease)
                }
                return Light(mark: member.key.hasPrefix("mark:"), working: member.working, pace: (pace(0), pace(1), pace(2)),
                             start: (start(0), start(1), start(2)), late: 0.25 * PhoneCrewWeb.unit(seed, 31), target: target, place: place, at: place,
                             flash: had[member.key]?.flash ?? 0)
            }
            keys = members.map(\.key)
            let places = Dictionary(members.enumerated().map { ($0.element.key, $0.offset) }, uniquingKeysWith: { first, _ in first })
            edges = layout.edges.compactMap { edge in
                guard let a = places[edge.a], let b = places[edge.b] else { return nil }
                return (a, b, edge.kind)
            }
            carries = Array(repeating: false, count: edges.count)
        }

        /// How far the halo has turned: a settled frame holds it at its start.
        var turn: Double { settled ? PhoneCrewWeb.phase(0) : PhoneCrewWeb.phase(time) }

        /// Where the member at `index` sits on the halo's plane now, drifting; nil while the web holds none.
        func place(_ index: Int) -> Place? { index < lights.count ? lights[index].at : nil }

        /// How far the member at `index` has come into the web: the members leave the galaxy a little apart.
        func share(_ index: Int) -> Double {
            guard index < lights.count, blend > 0 else { return 0 }
            if blend >= 1 { return 1 }
            return clamp01((blend - lights[index].late) / 0.75)
        }

        /// The light a link wiring up has left on the member at `index`.
        func flash(_ index: Int) -> Double { blend > 0 && index < lights.count ? lights[index].flash : 0 }

        /// The links as this frame draws them, as the desktop's CrewWeb.links: each fades as the drift stretches it past
        /// its reach, comes in with the web, and while the moment wires up, lights as the front running out from the
        /// newcomer reaches it, flashing its ends.
        mutating func links() -> [Link] {
            guard blend > 0.02 else { for i in carries.indices { carries[i] = false }; return [] }
            let l = PhoneCrewWeb.tuning.links, m = PhoneCrewWeb.tuning.moment
            // Each light is projected once a frame, however many links it ends.
            let halo = Halo(turn: turn, flatten: flatten), shown = lights.map { halo.project($0.at) }
            let origin = change.wiring ? change.origin.flatMap { keys.firstIndex(of: $0) }.map { shown[$0] } : nil
            let front = PhoneCrewWeb.smooth(m.wireFrom, 1, change.progress) * m.wireReachPx
            let arriving = change.on && change.progress < 1
            let comeIn = PhoneCrewWeb.smooth(0.8, 1, blend)
            var out: [Link] = []
            out.reserveCapacity(edges.count)
            for (number, edge) in edges.enumerated() {
                carries[number] = false
                let a = shown[edge.a], b = shown[edge.b]
                let reach = edge.kind == .bridge ? l.reachPx * l.bridgeReach : l.reachPx
                let dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z
                let stretch = 1 - PhoneCrewWeb.smooth(reach * l.fadeFrom, reach * l.fadeTo, (dx * dx + dy * dy + dz * dz).squareRoot())
                guard stretch > 0.01 else { continue }
                var light = stretch * comeIn
                if let origin {
                    let mx = (a.x + b.x) / 2 - origin.x, my = (a.y + b.y) / 2 - origin.y, mz = (a.z + b.z) / 2 - origin.z
                    let mid = (mx * mx + my * my + mz * mz).squareRoot()
                    light *= PhoneCrewWeb.smooth(mid - 24, mid + 24, front)
                    if abs(front - mid) < 20 {
                        lights[edge.a].flash = max(lights[edge.a].flash, 0.75)
                        lights[edge.b].flash = max(lights[edge.b].flash, 0.75)
                    }
                } else { light *= arriving ? PhoneCrewWeb.smooth(0.6, 1, change.progress) : blend }
                guard light >= 0.01 else { continue }
                carries[number] = edge.kind == .mesh && stretch > 0.5
                out.append(Link(from: edge.a, to: edge.b, kind: edge.kind, light: light))
            }
            return out
        }

        /// A finished request's light running out along the links of the member at `index`, `since` seconds after it
        /// finished, at `strength`: none once it has run its course, while the web is still coming in, or on a settled
        /// frame. Read after `links`, which finds the links that carry one.
        func pulses(_ index: Int, since: Double, strength: Double) -> [Pulse] {
            let motion = PhoneCrewWeb.tuning.motion
            guard motion.signals, !settled, blend >= 0.9, since >= 0, since * 1000 < motion.pulseMs, strength > 0 else { return [] }
            let t = since * 1000 / motion.pulseMs
            return zip(edges, carries).compactMap { edge, carries in
                guard carries, edge.a == index || edge.b == index else { return nil }
                return Pulse(from: index, to: edge.a == index ? edge.b : edge.a, t: t, strength: strength)
            }
        }

        /// A scene starting afresh keeps an unchanged list's layout, which nothing but the list decides.
        mutating func restart() { change = Switch() }
    }
}
