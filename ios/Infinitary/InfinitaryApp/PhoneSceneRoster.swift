import InfinitaryKit
import SwiftUI

/// A presentation of existing board facts. No title, prose or age decides whether someone is working.
struct PhoneSceneRoster {
    /// Keeps prepared geometry outside display callbacks and remembers only programs actually seen running.
    @MainActor final class Cache {
        private struct Key: Equatable {
            let revision: Int, generation: Int
            let presence: [PhoneComputerPresence]
            let homeName: String
            let inReach: Bool
            let grouping: String
            let focus: String?
        }
        private var key: Key?
        private var value: PhoneSceneRoster?
        private var retained: [String: Set<String>] = [:]
        func read(board: PhoneBoard?, presence: [PhoneComputerPresence], homeName: String, inReach: Bool, generation: Int, revision: Int,
                  grouping: String = "computer", focus: String? = nil) -> PhoneSceneRoster {
            let next = Key(revision: revision, generation: generation, presence: presence, homeName: homeName, inReach: inReach,
                           grouping: grouping, focus: focus)
            if key == next, let value { return value }
            // Programs are remembered by the group their parts ran in, so a new grouping remembers afresh.
            if key?.generation != generation || key?.grouping != grouping { retained = [:] }
            let roots = Set((board?.tasks ?? []).filter { $0.program == true && ($0.status == "active" || $0.status == "open") }.map(\.id))
            retained = retained.filter { roots.contains($0.key) }
            let crew = (board?.tasks ?? []).filter { $0.kind == "work" && $0.status == "active" && $0.program != true }
            let grouped = PhoneCrewGroups.read(board: board, tasks: crew, presence: presence, grouping: grouping, focus: focus)
            // A program with live parts draws where they run now, and only there, as the desktop's routePrograms: a focus
            // or a finished project can move them between a project's group and the first mate's ring. One with none
            // keeps where its parts last ran.
            var live: [String: Set<String>] = [:]
            for task in crew where task.reviewOf == nil {
                if let parent = task.parentId, roots.contains(parent) {
                    live[parent, default: []].insert(grouped?.groups[task.id] ?? PhoneSceneRoster.computerID(task))
                }
            }
            retained.merge(live) { _, now in now }
            // A project group the plan does not have now (its project is the middle, or its crew finished) draws nothing,
            // as the desktop lists only the plan's groups: a program remembered there is not drawn in a group of its own,
            // and is kept in memory for when the group comes back, as the desktop keeps where it last drew.
            var drawn = retained
            if let plan = grouped?.plan {
                let groups = Set(plan.groups.map(\.id))
                drawn = retained.mapValues { $0.filter { !$0.hasPrefix(PhoneCrewGroups.prefix) || groups.contains($0) } }
            }
            // Seats are remembered from the last read of a real board, as the desktop remembers them; a new scene seats everyone afresh.
            let books = key?.generation == generation && key?.grouping == grouping && (value?.sequence ?? -1) >= 0 ? value?.books : nil
            var roster = PhoneSceneRoster(board: board, presence: presence, homeName: homeName, inReach: inReach, generation: generation,
                                          retainedPrograms: drawn, seats: books, grouping: grouping, focus: focus)
            if let previous = value, key?.generation == generation {
                // Keep the panned extent while work departs; a removal must not clip its flight or move the viewport.
                let left = max(roster.homeX, previous.homeX), right = max(roster.width - roster.homeX, previous.width - previous.homeX)
                for index in roster.computers.indices { roster.computers[index].x += left - roster.homeX }
                roster.homeX = left; roster.width = left + right; roster.height = max(roster.height, previous.height)
            }
            key = next; value = roster
            return roster
        }
    }
    struct Computer: Identifiable {
        let id: String
        let name: String
        let reachable: Bool
        let tasks: [PhoneTask]
        let programs: [Program]
        let ordinary: [PhoneTask]
        let programParts: Set<String>
        /// Its crew the Tasks list shows under Pinned, in that list's order, a program's parts on their rings left out:
        /// each hangs as a fixed star (INF-3634), giving up its seat but keeping its orbit.
        let pinned: [String]
        /// The constellation its stars hang in, in desktop scene pixels from its center, and how far it reaches on screen.
        let sky: PhoneFixedStars.Places
        let skyReach: Double
        /// Where each crewmate and program ring sits on this computer's orbits.
        let book: SeatBook
        /// The share of home's size this computer's group draws at, as on the desktop.
        let share: Double
        let radius: Double
        var x: Double = 0
        /// What every frame reads of its crew (`Cast`), filled once the whole roster is grouped.
        fileprivate(set) var cast = Cast()
        /// Its group's reach from its center: its orbits, and its stars when it has any, which hang past them.
        var extent: Double { max(radius, skyReach) }
        var width: Double { extent * 2 + 80 }
    }
    /// One tilted ring a program's running parts circle on, as the desktop's moonRings.
    struct MoonRing { let radius: Double; let tilt: Double; let node: Double; let count: Int }
    struct Program: Identifiable {
        let mate: Crewmate
        var task: PhoneTask { mate.task }
        let parts: [PhoneTask]
        let partIDs: [String]
        /// How much of the whole program has finished, 0 to 1: the gem's wires, as the desktop's programShare.
        let share: Double
        let rings: [MoonRing]
        /// Each ring's outline from the mark, in scene px.
        let outlines: [[(x: Double, y: Double, z: Double)]]
        var id: String { mate.id }
        init(_ task: PhoneTask, parts: [PhoneTask], all: [PhoneTask]) {
            mate = Crewmate(task); self.parts = parts; partIDs = parts.map(\.id)
            let whole = all.filter { $0.parentId == task.id && $0.kind == "work" && $0.reviewOf == nil && ["active", "open", "done"].contains($0.status) }
            share = task.status == "done" ? 1 : whole.isEmpty ? 0 : Double(whole.filter { $0.status == "done" }.count) / Double(whole.count)
            rings = Self.moonRings(parts.count)
            let steps = 48
            outlines = rings.map { ring in (0...steps).map { Self.point(ring, 2 * .pi * Double($0) / Double(steps)) } }
        }
        static func moonRings(_ count: Int) -> [MoonRing] {
            guard count > 0 else { return [] }
            let t = CharacterCatalog.shared.program
            let counts = Double(count) > t["secondRingPastParts"]! ? [(count + 1) / 2, count / 2] : [count]
            var rings: [MoonRing] = [], reach = 0.0
            for (j, n) in counts.enumerated() {
                let radius = max(t["ringPx"]!, Double(n) * t["partArcPx"]! / (2 * .pi), j > 0 ? reach + t["ringStepPx"]! : 0)
                reach = radius
                rings.append(MoonRing(radius: radius, tilt: max(0, t["tiltDeg"]! - Double(j) * t["secondTiltDropDeg"]!) * .pi / 180,
                                      node: j == 0 ? t["firstNodeRad"]! : t["secondNodeRad"]!, count: n))
            }
            return rings
        }
        /// A point on `ring` at angle `theta`, from the mark: x and y on the screen, z toward the viewer.
        static func point(_ ring: MoonRing, _ theta: Double) -> (x: Double, y: Double, z: Double) {
            let across = ring.radius * cos(theta), along = ring.radius * sin(theta), flat = along * cos(ring.tilt)
            return (across * cos(ring.node) - flat * sin(ring.node), across * sin(ring.node) + flat * cos(ring.node), along * sin(ring.tilt))
        }
        /// Where each running part circles `seconds` in, in the order filed, the first ring turning one way and the second the other.
        func places(at seconds: Double) -> [(id: String, x: Double, y: Double, z: Double)] {
            let turn = seconds * CharacterCatalog.shared.program["speedDegS"]! * .pi / 180
            var placed: [(id: String, x: Double, y: Double, z: Double)] = [], index = 0
            for (j, ring) in rings.enumerated() {
                for i in 0..<ring.count where index < parts.count {
                    let theta = 2 * .pi * Double(i) / Double(ring.count) + (j == 0 ? turn : 0.5 - turn)
                    let at = Self.point(ring, theta)
                    placed.append((partIDs[index], at.x, at.y, at.z)); index += 1
                }
            }
            return placed
        }
    }
    let tasks: [PhoneTask]
    let order: [String: Int]
    let links: [PhoneBoard.Link]
    let allTasks: [PhoneTask]
    var computers: [Computer]
    var width: Double
    var height: Double
    var homeX: Double
    let generation: Int
    let sequence: Int
    let inReach: Bool
    /// Each crewmate's group while the crew animation is grouped by project or not at all (`PhoneCrewGroups`), by task
    /// id; empty while it is grouped by computer.
    let groups: [String: String]
    /// Whether the crew animation is not grouped, so every crewmate in reach sits with the first mate.
    let notGrouped: Bool
    /// Whether the crew sit by project, so resting on one lights its computer's crew across the groups.
    var byProject: Bool { !groups.isEmpty && !notGrouped }

    var books: [String: SeatBook] { Dictionary(uniqueKeysWithValues: computers.map { ($0.id, $0.book) }) }

    init(board: PhoneBoard?, presence: [PhoneComputerPresence], homeName: String, inReach: Bool, generation: Int, retainedPrograms: [String: Set<String>] = [:], seats previous: [String: SeatBook]? = nil,
         grouping: String = "computer", focus: String? = nil) {
        self.generation = generation; sequence = board?.seq ?? -1; self.inReach = inReach
        let all = board?.tasks ?? []
        allTasks = all; links = board?.links ?? []
        tasks = all.filter { $0.kind == "work" && $0.status == "active" && $0.program != true }
            .sorted { $0.createdAt == $1.createdAt ? $0.key < $1.key : $0.createdAt < $1.createdAt }
        order = Dictionary(uniqueKeysWithValues: tasks.enumerated().map { ($0.element.id, $0.offset) })
        let programs = all.filter { $0.program == true && ($0.status == "active" || $0.status == "open") }
        let plan = PhoneCrewGroups.read(board: board, tasks: tasks, presence: presence, grouping: grouping, focus: focus)
        let groups = plan?.groups ?? [:]
        self.groups = groups
        notGrouped = plan?.plan.none == true
        let groupOf = { (task: PhoneTask) in groups[task.id] ?? Self.computerID(task) }
        let grouped = Dictionary(grouping: tasks, by: groupOf)
        // The fixed stars, as the desktop's pinnedCrewOf reads them: the Tasks list's own Pinned rows, in its order.
        let pinnedOrder = Self.pinnedOrder(board)
        let held = Set(grouped.keys).union(retainedPrograms.values.flatMap { $0 })
        // Grouped by project, as the desktop's: home, each project group in the board's order, then each away computer.
        let projectGroups = (plan?.plan.groups ?? []).map(\.id).filter { held.contains($0) }
        let ids = ["home"] + projectGroups + held.filter { $0 != "home" && !projectGroups.contains($0) }.sorted()
        let groupNames = Dictionary((plan?.plan.groups ?? []).map { ($0.id, $0.name) }, uniquingKeysWith: { first, _ in first })
        // Grouped by project, the first mate's ring holds crew from every computer, so it takes the name of the middle
        // project sitting there, or none, as the desktop's (the captain's answer on the review of INF-6955's build).
        let middle = plan?.plan.middle.flatMap { id in (grouped["home"] ?? []).contains { $0.projectId == id } ? id : nil }
        let homeLabel = plan == nil ? homeName : middle.flatMap { id in board?.projects.first { $0.id == id }?.name } ?? ""
        computers = ids.map { id in
            let members = grouped[id] ?? [], observed = presence.first { $0.id == id }
            let roots = programs.filter { program in members.contains { $0.parentId == program.id && $0.reviewOf == nil } || retainedPrograms[program.id]?.contains(id) == true }
                .map { root in Program(root, parts: members.filter { $0.parentId == root.id && $0.reviewOf == nil }, all: all) }
            let ordinary = members.filter { task in task.reviewOf != nil || !roots.contains { $0.id == task.parentId } }
            // Every crewmate holds a seat, a program's parts included, and each program ring one on the first orbit.
            var book = previous.map { $0[id] ?? SeatBook() } ?? SeatBook(crew: members.map(\.id), marks: roots.map(\.id))
            if previous != nil { book.update(crew: members.map(\.id), marks: roots.map(\.id)) }
            let share = id == "home" ? 1 : CharacterCatalog.shared.ring["remoteShare"]!
            // A program keeps room for its rings; no unstarted, finished or remote placeholder dot is added.
            let programReach = roots.flatMap(\.rings).map(\.radius).max() ?? 0
            // Past 48 crew the galaxy's outer rim is the formation's edge (PhoneLargeFleet), and past 96 the web's (PhoneCrewWeb).
            let reach = PhoneCrewWeb.massive(members.count) ? PhoneCrewWeb.tuning.web.outerPx * Self.ringScale
                : PhoneLargeFleet.large(members.count) ? PhoneLargeFleet.tuning.outerRadiusPx * Self.ringScale : Self.planeRadius(0, counts: book.counts)
            let radius = book.isEmpty ? 140 : reach * share + programReach
            let parts = Set(roots.flatMap { $0.parts.map(\.id) }), ids = Set(members.map(\.id))
            let pinned = pinnedOrder.filter { ids.contains($0) && !parts.contains($0) }
            let sky = PhoneFixedStars.places(pinned.count, orbits: PhoneFixedStars.orbits(counts: book.counts))
            let skyReach: Double = sky.points.map { Double(max(abs($0.x), abs($0.y))) * Self.ringScale * share }.max() ?? 0
            return Computer(id: id, name: id == "home" ? homeLabel : groupNames[id] ?? observed?.name ?? all.first(where: { Self.computerID($0) == id })?.place?.name ?? PhoneMessages.phoneSceneComputerFallback(),
                            reachable: inReach && (id == "home" || groupNames[id] != nil || observed?.inReach == true), tasks: members, programs: roots, ordinary: ordinary, programParts: parts,
                            pinned: pinned, sky: sky, skyReach: skyReach, book: book, share: share, radius: radius)
        }
        var left = -computers[0].width / 2, right = computers[0].width / 2
        for i in computers.indices where i > 0 {
            let half = computers[i].width / 2
            if i % 2 == 1 { computers[i].x = right + half; right += half * 2 }
            else { computers[i].x = left - half; left -= half * 2 }
        }
        width = right - left; homeX = -left
        for i in computers.indices { computers[i].x -= left }
        height = max(320, (computers.map(\.extent).max() ?? 140) * 2 + 64)
        let cues = PhoneSceneCompanions.cues(tasks, parts: Set(computers.flatMap(\.programParts)), group: groupOf)
        for i in computers.indices { computers[i].cast = Cast(computers[i], cues: cues) }
    }
    /// Every task the Tasks list shows under Pinned, in its order: each pinned task, oldest pin first, with its parts under it.
    static func pinnedOrder(_ board: PhoneBoard?) -> [String] {
        guard board?.tasks.contains(where: { $0.pinnedAt != nil }) == true else { return [] }
        return PhoneTaskList(board: board, cards: []).parts.first { $0.section == .pinned }?.rows.map(\.task.id) ?? []
    }
    /// The task crew browsing selected, by its touch identity: a crewmate's task id, or a program mark's computer and task.
    func task(selected id: String) -> PhoneTask? {
        if let task = allTasks.first(where: { $0.id == id }) { return task }
        for computer in computers {
            if let program = computer.programs.first(where: { computer.id + ":" + $0.task.id == id }) { return program.task }
        }
        return nil
    }
    /// The group a crewmate sits in: its project's while grouped by project, else its computer's.
    func groupID(_ task: PhoneTask) -> String { groups[task.id] ?? Self.computerID(task) }
    /// The computer a crewmate runs on, whatever group it sits in.
    static func computerID(_ task: PhoneTask) -> String {
        if let id = task.executionDeviceId { return id }
        // An older home's named remote place is not this computer and its reach is unknown.
        if let place = task.place { return "legacy:" + (place.name ?? place.where) }
        return "home"
    }
    /// The phone's orbits: the desktop's growing ring drawn at `ringScale`.
    static func planeRadius(_ plane: Int, counts: [Int]) -> Double { desktopRadius(plane, counts: counts) * ringScale }
    /// The narrowest portrait iPhone the app runs on: iPhone SE (2nd and 3rd generation) and 13 mini, 375 points.
    static let narrowestPortraitWidth = 375.0
    /// The captain's ask: "by default 8 crewmates should all be visible on a portrait screen on ios". The phone draws the
    /// desktop's ring at the share that keeps eight crewmates' first orbit, at its widest on screen, a glyph and a margin
    /// inside the narrowest portrait iPhone; the ring still grows and splits as on the desktop.
    static let ringScale: Double = {
        let catalog = CharacterCatalog.shared, plane = catalog.planes[0], incline = plane.inclination * .pi / 180
        // How far across the screen the tilted first orbit reaches, as a share of its radius.
        let across = (pow(cos(plane.node), 2) + pow(cos(incline) * sin(plane.node), 2)).squareRoot()
        let glyph = catalog.ring["glyphPx"]! * (0.84 + 0.32) / 2
        return (narrowestPortraitWidth / 2 - PhoneTheme.space3 - glyph) / (desktopRadius(0, counts: [8]) * across)
    }()
    /// The desktop's growing ring (orbitalPlanes.ts planeRadius): the innermost open orbit grows a notch with every
    /// crewmate up to its cap, and every orbit outside it holds at its cap.
    static func desktopRadius(_ plane: Int, counts: [Int]) -> Double {
        let p = CharacterCatalog.shared.planes[plane], start = CharacterCatalog.shared.ring["startRadiusPx"]!
        if plane < counts.lastIndex(where: { $0 > 0 }) ?? 0 { return p.radius }
        let n = plane < counts.count ? counts[plane] : 0
        if n <= 1 { return start }
        return min(p.radius, start + (p.radius - start) * Double(n - 1) / Double(p.capacity - 1))
    }
    /// A place on the orbits: a plane, fractional while gliding between two, an angle and a radius on screen.
    struct Orbit {
        var plane: Double
        var angle: Double
        var radius: Double
        /// How far the target's plane turned this frame, radians.
        var turn = 0.0
        /// The large fleet's galaxy (PhoneLargeFleet): how far this place has come into it, its share of the way along
        /// its arm, the galaxy's turn, radians, and screen points per scene px.
        var galaxy = 0.0, along = 0.5, spiral = 0.0, reach = 0.0
        /// The massive fleet's crew web (PhoneCrewWeb): how far this place has come into it, eased, its drifting place on
        /// the halo's plane, scene px, and the halo's turn, radians.
        var web = 0.0, webPlace: PhoneCrewWeb.Place?, webTurn = 0.0
    }
    /// How a plane lies toward the camera, worked out once for everything drawn on it: its tilt and its line of nodes, rad.
    struct Tilt {
        let cosIncline, sinIncline, cosNode, sinNode: Double
        init(incline: Double, node: Double) { cosIncline = cos(incline); sinIncline = sin(incline); cosNode = cos(node); sinNode = sin(node) }
    }
    private static let tilts = CharacterCatalog.shared.planes.map { Tilt(incline: $0.inclination * .pi / 180, node: $0.node) }
    /// `flatten` opens the orbit toward face-on, as the tunnel warp does (CharacterWarp). `halo` is the crew web's plane at
    /// the orbit's own `webTurn` and this `flatten`, for a caller that projects many.
    static func projected(_ orbit: Orbit, flatten: Double = 0, radialScale: Double = 1, halo: PhoneCrewWeb.Halo? = nil) -> (point: CGPoint, depth: Double) {
        func lit(_ at: PhoneCrewWeb.Place) -> (point: CGPoint, depth: Double) {
            let w = (halo ?? .init(turn: orbit.webTurn, flatten: flatten)).project(.init(x: at.x * radialScale, y: at.y * radialScale, h: at.h * radialScale))
            return (CGPoint(x: w.x * orbit.reach, y: w.y * orbit.reach), 0.5 + w.z / 512)
        }
        // Wholly in the crew web, only its light's place shows.
        if orbit.web >= 1, let at = orbit.webPlace { return lit(at) }
        let planes = CharacterCatalog.shared.planes
        let lower = max(0, min(planes.count - 1, Int(orbit.plane.rounded(.down)))), upper = min(planes.count - 1, lower + 1)
        let between = max(0, min(1, orbit.plane - Double(lower)))
        let across = cos(orbit.angle), along = sin(orbit.angle)
        func on(_ plane: Int) -> (x: Double, y: Double, depth: Double) {
            let t = flatten == 0 ? tilts[plane] : Tilt(incline: planes[plane].inclination * .pi / 180 * (1 - flatten), node: planes[plane].node)
            let r = orbit.radius * radialScale, u = r * across, v = r * along * t.cosIncline
            return (u * t.cosNode - v * t.sinNode, u * t.sinNode + v * t.cosNode, (along * t.sinIncline + 1) / 2)
        }
        let a = on(lower), b = between == 0 ? a : on(upper)
        var point = CGPoint(x: a.x + (b.x - a.x) * between, y: a.y + (b.y - a.y) * between), depth = a.depth + (b.depth - a.depth) * between
        if orbit.galaxy > 0 {
            let g = PhoneLargeFleet.scene(plane: orbit.plane, along: orbit.along, turn: orbit.spiral, flatten: flatten), k = orbit.galaxy
            let reach = orbit.reach * radialScale, galaxyDepth = 0.5 + (g.depth - 0.5) * radialScale
            point = CGPoint(x: point.x + (g.x * reach - point.x) * k, y: point.y + (g.y * reach - point.y) * k); depth += (galaxyDepth - depth) * k
        }
        // Past 96 crew the galaxy's place blends on toward the crewmate's light in the crew web (PhoneCrewWeb).
        guard orbit.web > 0, let at = orbit.webPlace else { return (point, depth) }
        return PhoneCrewWeb.blend((point, depth), toward: lit(at), k: orbit.web)
    }
    static func working(_ task: PhoneTask) -> Bool {
        if let posture = task.workPosture { return posture.state == "active" }
        return task.activity == "running" || task.activity == "starting"
    }
    /// Its working is a background wait, as on the desktop (INF-676, INF-1777): the checks watch, or local work it left running.
    static func wait(_ task: PhoneTask) -> String? {
        guard task.workPosture?.state == "active", let reason = task.workPosture?.reason, reason == "checks" || reason == "job" else { return nil }
        if reason == "checks", let batch = task.workPosture?.batch { return batch == "in-batch" ? "batch-running" : "batch" }
        return reason
    }
    /// Only an unreachable computer freezes its crew, as on the desktop; an unobserved posture still orbits as idle (INF-1520).
    static func unknown(_ task: PhoneTask, computer: Computer) -> Bool {
        !computer.reachable
    }
    static func words(_ task: PhoneTask, computer: Computer) -> String {
        if unknown(task, computer: computer) || task.workPosture?.state == "unknown" { return PhoneMessages.phoneSceneActivityUnknown() }
        // The maintainers outrank the checks, as the Mac's `workPostureLabel` reads them.
        if task.workPosture?.maintainers == true { return PhoneMessages.taskPostureMaintainers() }
        if task.workPosture?.reason == "checks" { return task.workPosture?.batch != nil ? PhoneMessages.phoneSceneWaitingBatchCheck() : PhoneMessages.phoneSceneWaitingChecks() }
        return working(task) ? PhoneMessages.phoneSceneWorking() : task.state
    }
}

/// Native frame-only state. Board changes are settled once, never stored in the shell's display clock.
/// The scene's render thread advances it while signals and keyboard reads arrive on the main thread, so every entry takes its lock.
final class PhoneSceneMotion: @unchecked Sendable {
    private let lock = NSLock()
    struct Glyph {
        let mate: PhoneSceneRoster.Crewmate
        var task: PhoneTask { mate.task }
        var point: CGPoint
        var center: CGPoint
        /// Its place on the orbits; a program part drawn on its ring has none.
        var orbit: PhoneSceneRoster.Orbit?
        /// The group it sits in (`PhoneSceneRoster.groupID`): `home` is the first mate's own ring.
        var group = "home"
        var depth = 0.5, spin = 0.0, alpha = 1.0, unfold = 1.0, work = 0.0, flicker = 0.0, nudge = 0.0
        var unknown = false, programPart = false
        /// A background wait's eased blend (banked, inside the dashed wait ring) and the share of it that is local work (ember wires).
        var wait = 0.0, job = 0.0
        var batch = false, batchRunning = false
        /// Waiting on the captain (INF-1543): its eased blend and when the wait began, the breath's phase.
        var captain = 0.0, captainSince = 0.0
        /// A warp's change of size and its light trail (CharacterWarp.ride), on the drawn frame only.
        var scale = 1.0, streak: [CGPoint] = []
        /// A supernova's flash and kick (CharacterSupernova.kick) or a passing meteor (CharacterMeteors.light) lighting
        /// it toward white, on the drawn frame only.
        var flash = 0.0
        /// A fixed star's eased blend, 0 when it is not pinned, and its glint's twinkle, 0 on a settled frame (INF-3634).
        var star = 0.0, twinkle = 0.0
        /// How far its formation has come into the crew web (PhoneCrewWeb), where it draws a point of light, and the light a
        /// link wiring up has left on it.
        var web = 0.0, webFlash = 0.0
        /// Its glyph before the depth cue, as the desktop draws it: home's crowded planes, a smaller one in another
        /// computer's cluster, and smaller again once that cluster is crowded (orbit.ts, computers.ts).
        var px = CharacterCatalog.shared.ring["glyphPx"]!
        var size: Double { px * (0.84 + 0.32 * depth) * scale }
        static func px(computer: PhoneSceneRoster.Computer, programPart: Bool) -> Double {
            let ring = CharacterCatalog.shared.ring
            if computer.id != "home" { return Double(computer.tasks.count) > ring["crowdedCrew"]! ? ring["crowdedGlyphPx"]! : ring["remoteGlyphPx"]! }
            return programPart ? CharacterCatalog.shared.program["crewGapPx"]! : ring["glyphPx"]!
        }
    }
    struct Packet { let id: UUID; let taskID: String; let report: Bool; let started: Double }
    struct Mark: Identifiable {
        let mate: PhoneSceneRoster.Crewmate; let computerID: String; let center: CGPoint; let point: CGPoint; let parts: [String]
        var task: PhoneTask { mate.task }
        /// Its rings as drawn round the mark, each point marked near when it lies in front of the mark.
        let rings: [[(point: CGPoint, near: Bool)]]
        /// How much of the gem is wired, and its turn.
        let gem: Double; let spin: Double
        /// How far its formation has come into the crew web, where spokes join the mark to its running parts.
        var web = 0.0
        var id: String { computerID + ":" + mate.id }
    }
    struct Frame {
        var glyphs: [Glyph]; let marks: [Mark]; let packets: [(CGPoint, Double)]; let links: [(CGPoint, CGPoint, Bool)]
        /// The hairline joining neighbouring fixed stars within one corner of the sky, by task id, drawn under the crew.
        var starJoins: [(from: String, to: String)] = []
        /// The large fleet's star dust along each galaxy's arms, drawn under everything else.
        var dust: [PhoneLargeFleet.Dust] = []
        /// The crew web's links and pulses across every formation in it, their ends by place in `glyphs`, and how far the
        /// furthest has come; nil outside it.
        var web: Web?
        struct Web { let blend: Double; let links: [PhoneCrewWeb.Link]; let pulses: [PhoneCrewWeb.Pulse] }
    }
    private final class Member {
        var glyph: Glyph
        var arrived: Double
        let spawnDuration: Double
        var left: Double?
        var leaveFrom: CGPoint?
        var companion = CGPoint.zero
        var companionDepth = 0.0
        var companionBase: (blocker: String, origin: CGPoint, slot: CGPoint)?
        /// The crewmate it circles this frame, and where that one is drawn before any circle moves it.
        var circle: (around: Member, cue: PhoneSceneCompanions.Cue, share: Double, time: Double, scale: Double)?
        var base = (point: CGPoint.zero, depth: 0.0)
        var dropped = false
        var flickerAt = -Double.infinity, boost = 0.0, failedAt = -Double.infinity
        /// A fixed star's blend and its place in the sky from its computer's center, easing there (INF-3634).
        var star = 0.0
        var starPlace: CGPoint?
        /// The place in the sky a pinned crewmate's group hangs it at this frame.
        var hung: CGPoint?
        /// Where it was drawn last, star and circle included: a departure leaves from there.
        var drawn: CGPoint?
        /// The last frame its group drew it in, and its place among that frame's glyphs.
        var frame = 0, place = 0
        init(glyph: Glyph, arrived: Double, spawnDuration: Double) { self.glyph = glyph; self.arrived = arrived; self.spawnDuration = spawnDuration }
    }
    private var members: [String: Member] = [:]
    /// The same members by task key, which a wait names; nil once who is drawn changes, until a wait is drawn again.
    private var keyed: [String: Member]?
    private var frames = 0
    private var generation: Int?
    private var rosterReady = false
    private var time = 0.0
    private var last: Double?
    private var packets: [Packet] = []
    /// Each program ring's place on its computer's first orbit, gliding as the crew's do.
    private var markOrbits: [String: (orbit: PhoneSceneRoster.Orbit, center: CGPoint)] = [:]
    private var home: CGPoint?
    private var formations: [String: Formation] = [:]
    private var ride = CharacterWarp.Ride()
    /// The warp the crew ride this frame and how many ride it, for the backdrop under them.
    private var playing: CharacterWarp.Frame?
    private var riding = 0
    private var blast = CharacterSupernova.Ride()
    /// The supernova the home crew are kicked by this frame, for the blast under them.
    private var exploding: CharacterSupernova.Frame?
    var supernova: CharacterSupernova.Frame? { lock.withLock { exploding } }
    private var sky = CharacterMeteors.Ride()
    /// The meteor fidget lighting the home crew this frame, for the sky round them.
    private var falling: CharacterMeteors.Frame?
    var meteors: CharacterMeteors.Frame? { lock.withLock { falling } }
    private var latest = Frame(glyphs: [], marks: [], packets: [], links: [])
    var warp: CharacterWarp.Frame? { lock.withLock { playing } }
    var riders: Int { lock.withLock { riding } }
    /// The last frame drawn, which touch, the keyboard and accessibility read between frames.
    var current: Frame { lock.withLock { latest } }
    /// The frames drawn over the last half second, each with the uptime it was drawn at, so a touch finds the frame
    /// that was on screen when the finger landed rather than the one drawn when its tap was recognized.
    private var drawn: [(at: Double, frame: Frame)] = []
    /// The frame drawn last at or before `uptime` (a `UITouch.timestamp`), or the oldest kept when it is older still.
    func frame(at uptime: Double) -> Frame {
        lock.withLock { drawn.last { $0.at <= uptime }?.frame ?? drawn.first?.frame ?? latest }
    }

    func receive(_ signal: PhoneSceneSignal) { lock.withLock { receiveLocked(signal) } }
    private func receiveLocked(_ signal: PhoneSceneSignal) {
        guard let member = members[signal.taskID], !member.glyph.unknown, member.left == nil else { return }
        switch signal.kind {
        case .report, .steer: packets.append(Packet(id: UUID(), taskID: signal.taskID, report: signal.kind == .report, started: time))
        case .failed: member.failedAt = time
        case .usage:
            member.boost = max(CharacterFlicker.intensity(signal.tokens), member.boost * CharacterFlicker.envelope(time - member.flickerAt))
            member.flickerAt = time
        }
    }
    func discardEffects() { lock.withLock { discardLocked() } }
    private func discardLocked() {
        packets = []
        for (id, member) in members {
            if member.left != nil { members[id] = nil; keyed = nil; continue }
            member.arrived = -.infinity
            member.glyph.alpha = 1; member.glyph.unfold = 1
            member.boost = 0; member.failedAt = -.infinity
        }
    }

    /// `warp` is the warp the first mate plays (CharacterWarp.frame), `supernova` its supernova
    /// (CharacterSupernova.frame) and `meteors` its meteor fidget (CharacterMeteors.frame), each nil when none.
    func frame(roster: PhoneSceneRoster, now: Double, settled: Bool, warp playing: CharacterWarp.Frame? = nil,
               supernova bursting: CharacterSupernova.Frame? = nil, meteors raining: CharacterMeteors.Frame? = nil) -> Frame {
        lock.withLock { frameLocked(roster: roster, now: now, settled: settled, warp: playing, supernova: bursting, meteors: raining) }
    }
    private func frameLocked(roster: PhoneSceneRoster, now: Double, settled: Bool, warp playing: CharacterWarp.Frame?,
                             supernova bursting: CharacterSupernova.Frame?, meteors raining: CharacterMeteors.Frame?) -> Frame {
        let dt = min(0.05, max(0, now - (last ?? now))); last = now; time = now
        if settled { ride = CharacterWarp.Ride(); blast = CharacterSupernova.Ride(); sky = CharacterMeteors.Ride() }
        let warp = settled ? nil : ride.resolve(playing, now: now)
        self.playing = warp
        let supernova = settled ? nil : blast.resolve(bursting, now: now)
        exploding = supernova
        let meteors = settled ? nil : sky.resolve(raining, now: now)
        falling = meteors
        if generation != roster.generation { rosterReady = false }
        let initial = generation != roster.generation || !rosterReady
        if initial {
            members = [:]; keyed = nil; packets = []; generation = roster.generation; home = nil
            for formation in formations.values { formation.restart() }
        }
        let firstmate = CGPoint(x: roster.homeX, y: roster.height / 2)
        if let home {
            let shift = CGSize(width: firstmate.x - home.x, height: firstmate.y - home.y)
            if shift != .zero {
                for member in members.values {
                    member.glyph.point.x += shift.width; member.glyph.point.y += shift.height
                    member.glyph.center.x += shift.width; member.glyph.center.y += shift.height
                    if let from = member.leaveFrom { member.leaveFrom = CGPoint(x: from.x + shift.width, y: from.y + shift.height) }
                }
            }
        }
        home = firstmate
        if roster.sequence >= 0 && roster.inReach { rosterReady = true }
        frames += 1
        var drawing = 0, marks: [Mark] = [], starJoins: [(from: String, to: String)] = []
        // Re-spacing and a resized orbit glide each crewmate around its orbit, never straight across it.
        let eased = initial || settled ? 1 : min(1, dt * 6)
        var markPlaces: [String: (orbit: PhoneSceneRoster.Orbit, center: CGPoint)] = [:]
        var dust: [PhoneLargeFleet.Dust] = []
        // The web's links and pulses name their formation's members until the glyphs are in drawing order.
        var webBlend = 0.0, webs: [(formation: Formation, links: [PhoneCrewWeb.Link], pulses: [PhoneCrewWeb.Pulse])] = []
        for id in formations.keys where !roster.computers.contains(where: { $0.id == id }) { formations[id] = nil }
        for computer in roster.computers {
            let turning = computer.reachable && !settled
            // A warp lends the home crew its lead, which stays where the warp leaves it; other computers keep their pace.
            let travel = computer.id == "home" ? warp.map { CharacterWarp.crewTravel($0.variant, $0.sp) } ?? 1 : 1
            let formation = formations[computer.id] ?? Formation(), cast = computer.cast, crew = cast.crew
            formations[computer.id] = formation
            let firstFrame = !formation.shown
            formation.shown = true
            if turning { formation.time += dt * travel }
            let localTime = formation.time, center = CGPoint(x: computer.x, y: roster.height / 2)
            if formation.lineup?.cast !== cast || formation.members.count != crew.count { formation.members = crew.map { members[$0.id] } }
            let circling = cast.circles.map {
                initial || settled || (formation.members[$0.mate]?.glyph.unfold == 1 && formation.members[$0.blocker]?.glyph.unfold == 1)
            }
            if formation.lineup?.cast !== cast || formation.lineup?.circling != circling {
                formation.lineUp(computer, circling: circling, afresh: initial)
            }
            guard let lineup = formation.lineup else { continue }
            let landed = initial || settled || !computer.reachable ? crew.count
                : formation.members.reduce(0) { count, member in count + (member.map { now - $0.arrived >= $0.spawnDuration } == true ? 1 : 0) }
            // Past 48 crew this formation takes the large fleet's galaxy on its own count (PhoneLargeFleet).
            formation.fleet.step(count: crew.count, landing: !PhoneLargeFleet.large(landed), now: now,
                                 settled: settled || initial || (firstFrame && !computer.reachable), reachable: computer.reachable)
            let fleet = formation.fleet
            if fleet.usesArms && (computer.reachable || firstFrame) { formation.seatArms(lineup, eased: eased) }
            // Past 96 it takes the crew web over the galaxy, on its own count too (PhoneCrewWeb).
            var newest = 0
            for i in crew.indices where formation.members[newest]?.arrived ?? now < formation.members[i]?.arrived ?? now { newest = i }
            let flatten = computer.id == "home" && warp?.variant == .tunnel ? warp?.k ?? 0 : 0
            formation.web.advance(lineup.web, same: formation.webLaid, count: crew.count, landed: landed, newest: crew.isEmpty ? nil : crew[newest].id,
                                  now: now, dt: computer.reachable ? dt : 0, time: localTime, flatten: flatten,
                                  settled: settled || initial || (firstFrame && !computer.reachable), reachable: computer.reachable)
            formation.webLaid = true
            let web = formation.web.blend, webTurn = formation.web.turn
            if web > 0 {
                webBlend = max(webBlend, web)
                let links = formation.web.links()
                var pulses: [PhoneCrewWeb.Pulse] = []
                // A finished model request runs along an orbiting crewmate's links; a computer out of reach sends none.
                if computer.reachable {
                    for (i, member) in formation.members.enumerated() {
                        guard let member, member.boost > 0, member.left == nil, now - member.arrived >= member.spawnDuration else { continue }
                        pulses += formation.web.pulses(i, since: now - member.flickerAt, strength: member.boost)
                    }
                }
                webs.append((formation, links, pulses))
            }
            let spiral = PhoneLargeFleet.phase(localTime), reach = PhoneSceneRoster.ringScale * computer.share
            // The galaxy's dust gives way to the web.
            dust += PhoneLargeFleet.dust(center: center, scale: reach, blend: fleet.blend * (1 - web), turn: spiral, now: fleet.time, settled: fleet.still,
                                         light: computer.reachable ? 1 : 0.45)
            starJoins += cast.joins
            let rates = CharacterCatalog.shared.planes.map { $0.speedDegPerSec * .pi / 180 }
            func orbit(plane: Int, slot: Double, rank: Int?, light: Int) -> PhoneSceneRoster.Orbit {
                let into = web > 0 ? easeInOut(formation.web.share(light)) : 0
                return .init(plane: Double(plane), angle: slot - localTime * rates[plane], radius: cast.radii[plane],
                             turn: turning ? -dt * travel * rates[plane] : 0,
                             galaxy: fleet.blend, along: formation.arm.along(rank), spiral: spiral, reach: reach,
                             web: into, webPlace: into > 0 ? formation.web.place(light) : nil, webTurn: webTurn)
            }
            // Every orbit here, and each crewmate gliding to one, lies on the web's one plane.
            let halo = web > 0 ? PhoneCrewWeb.Halo(turn: webTurn) : nil
            func place(_ orbit: PhoneSceneRoster.Orbit, around center: CGPoint) -> (point: CGPoint, depth: Double) {
                let projected = PhoneSceneRoster.projected(orbit, halo: halo)
                return (CGPoint(x: center.x + projected.point.x, y: center.y + projected.point.y), projected.depth)
            }
            let glyphPx = Glyph.px(computer: computer, programPart: false), partPx = Glyph.px(computer: computer, programPart: true)
            func galaxyShares(_ px: Double) -> [Double] {
                rates.indices.map { PhoneLargeFleet.glyphShare(seats: formation.arm.seats($0), share: computer.share, glyphPx: px, blend: fleet.blend) }
            }
            // In the galaxy a circle round a crewmate, and a program's rings, shrink with the arm's glyphs (the captain's choice).
            // In the web they close to its own circle and ring, as the desktop's circleShare and programShare.
            let galaxy = galaxyShares(glyphPx), galaxyPart = galaxyShares(partPx), motion = PhoneCrewWeb.tuning.motion
            let moon = galaxy[0] + (motion.programRingPx / CharacterCatalog.shared.program["ringPx"]! - galaxy[0]) * web
            var parts: [String: (point: CGPoint, depth: Double)] = [:]
            for (index, program) in computer.programs.enumerated() {
                guard let slot = lineup.marks[index] else { continue }
                let markID = computer.id + ":" + program.id
                var root = (orbit: orbit(plane: 0, slot: slot, rank: formation.arm.rank("mark:" + program.id), light: crew.count + index), center: center)
                if var had = markOrbits[markID], eased < 1 {
                    Self.glide(&had.orbit, toward: root.orbit, eased)
                    had.center = CGPoint(x: had.center.x + (center.x - had.center.x) * eased, y: had.center.y + (center.y - had.center.y) * eased)
                    root = had
                }
                markPlaces[markID] = root
                let rootPoint = place(root.orbit, around: root.center).point
                // Each running part circles its program's mark on a tilted ring, nearer when it swings in front.
                for place in program.places(at: localTime) {
                    parts[place.id] = (CGPoint(x: rootPoint.x + place.x * moon, y: rootPoint.y + place.y * moon), 0.65 + place.z * moon / 512)
                }
                let rings = program.outlines.map { ring in
                    ring.map { at -> (point: CGPoint, near: Bool) in (CGPoint(x: rootPoint.x + at.x * moon, y: rootPoint.y + at.y * moon), at.z > 0) }
                }
                marks.append(Mark(mate: program.mate, computerID: computer.id, center: root.center, point: rootPoint,
                                  parts: program.partIDs, rings: rings, gem: program.share,
                                  spin: localTime * CharacterCatalog.shared.program["gemSpinRadS"]!, web: web))
            }
            // Only an unreachable computer freezes its crew, as on the desktop.
            let unknown = !computer.reachable
            drawing += crew.count
            for (i, mate) in crew.enumerated() {
                let part = cast.parts[i], seat = lineup.seats[i], waits = !unknown && mate.waits, hot = !unknown && mate.hot
                let shrink = (part ? galaxyPart : galaxy)[seat.plane]
                let ringed = part ? parts[mate.id] : nil
                let goal = ringed == nil ? orbit(plane: seat.plane, slot: seat.slot, rank: formation.ranks[i], light: i) : nil
                var next = Glyph(mate: mate, point: center, center: center, orbit: goal,
                                 group: computer.id, spin: localTime * (hot ? 1.6 : 0.35), work: hot ? 1 : 0, unknown: unknown, programPart: part,
                                 // A background wait keeps it working at an idle pace, banked, as on the desktop.
                                 wait: waits ? 1 : 0, job: waits && mate.job ? 1 : 0, batch: waits && mate.batch, batchRunning: waits && mate.batchRunning,
                                 captain: mate.waitsOnCaptain ? 1 : 0, captainSince: now,
                                 // In the galaxy a crewmate shrinks only once its arm fills, as on the desktop; the glide's shimmer lights it.
                                 flash: fleet.shimmer, web: web, webFlash: formation.web.flash(i),
                                 // The web draws its lights at the orbits' glyph: the solid opens at it under the finger.
                                 px: (part ? partPx : glyphPx) * (shrink + (1 - shrink) * web))
                // Where its seat draws, which one already gliding there on its orbit does not need.
                func seated() -> (point: CGPoint, depth: Double) { ringed ?? goal.map { place($0, around: center) } ?? (center, 0.5) }
                let member: Member
                if let held = formation.members[i] { member = held } else {
                    (next.point, next.depth) = seated()
                    member = Member(glyph: next, arrived: initial || settled || unknown ? -.infinity : now,
                                    spawnDuration: Self.duration(CharacterCatalog.shared.orbit["spawnMs"]!, glyph: next, home: firstmate))
                    members[mate.id] = member; formation.members[i] = member; keyed = nil
                }
                member.frame = frames; member.hung = nil
                Self.move(member, to: &next, seated: seated, eased: eased, dt: dt, now: now, initial: initial, settled: settled, home: firstmate, halo: halo)
            }
            for star in cast.stars { formation.members[star.mate]?.hung = star.at }
            for (mate, blocker, cue) in lineup.circles {
                guard let around = formation.members[blocker] else { continue }
                let shrunk = galaxy[lineup.seats[blocker].plane]
                let scale = shrunk + (motion.reviewCirclePx / CharacterCatalog.shared.dependency["radiusPx"]! - shrunk) * web
                formation.members[mate]?.circle = (around, cue, computer.share, localTime, scale)
            }
            formation.foldArms()
        }
        markOrbits = markPlaces
        let orbit = CharacterCatalog.shared.orbit
        if members.count > drawing {
            for (id, member) in members where member.frame != frames {
                member.hung = nil
                if settled || initial { members[id] = nil; keyed = nil; continue }
                if member.left == nil { member.left = now; member.leaveFrom = member.drawn ?? member.glyph.point; member.dropped = roster.allTasks.first { $0.id == id }?.status == "dropped" }
                let duration = member.dropped ? orbit["awayMs"]! / 1000 : Self.duration(orbit["homeMs"]!, glyph: member.glyph, home: firstmate, from: member.leaveFrom)
                let progress = clamp01((now - member.left!) / duration)
                if progress >= 1 { members[id] = nil; keyed = nil; continue }
                member.glyph.alpha = 1 - progress; member.glyph.unfold = 1 - progress
                let from = member.leaveFrom ?? member.glyph.point
                let destination = member.dropped ? CGPoint(x: from.x, y: from.y - 30) : firstmate
                member.glyph.point = Self.travel(from: from, to: destination, at: easeInOut(progress))
            }
        }
        // Keep base-orbit easing and companion easing independent. Unknown computers keep
        // their already-painted frame, and a returning crewmate glides back, never jumps.
        for member in members.values { member.base = (member.glyph.point, member.glyph.depth) }
        for member in members.values { Self.circle(member, eased: eased, settled: settled) }
        if settled { discardLocked() }
        // A new scene hangs its stars at once, as it seats its crew; a settled frame holds them steady.
        let stars = CharacterCatalog.shared.fixedStars, snap = settled || initial
        let starBlend = snap ? 1 : min(dt * stars.blendRate, 1), starGlide = snap ? 1 : min(dt * stars.placeRate, 1)
        let drawn = Array(members.values)
        var glyphs = drawn.map { member in
            let star = Self.star(member, now: now, blend: starBlend, glide: starGlide, settled: settled)
            member.drawn = star?.point
            return star ?? member.glyph
        }
        riding = 0
        if let warp { riding = Self.ride(&glyphs, warp: warp, roster: roster, home: firstmate, offsets: drawn.map(\.companion)) }
        if let supernova {
            for i in glyphs.indices where Self.rides(glyphs[i]) {
                CharacterSupernova.kick(&glyphs[i], around: firstmate, f: supernova, scale: PhoneSceneRoster.ringScale)
            }
        }
        if let meteors {
            let lights = CharacterMeteors.crewLights(meteors, scale: PhoneSceneRoster.ringScale)
            for i in glyphs.indices where Self.rides(glyphs[i]) {
                CharacterMeteors.light(&glyphs[i], around: firstmate, f: meteors, lights: lights, scale: PhoneSceneRoster.ringScale)
            }
        }
        // Far to near. The order is found before the glyphs are laid out in it, so each is copied once.
        let order = glyphs.indices.map { (depth: glyphs[$0].depth, at: $0) }.sorted { $0.depth < $1.depth }
        glyphs = order.map { glyphs[$0.at] }
        for (place, each) in order.enumerated() { drawn[each.at].place = place }
        var links: [(CGPoint, CGPoint, Bool)] = []
        for glyph in glyphs {
            if let review = glyph.mate.reviewOf, let builder = members[review] { links.append((glyph.point, glyphs[builder.place].point, true)) }
            for key in glyph.mate.blockedBy {
                if keyed == nil { keyed = Dictionary(drawn.map { ($0.glyph.mate.key, $0) }, uniquingKeysWith: { first, _ in first }) }
                if let blocker = keyed?[key], blocker.glyph.mate.reviewOf != glyph.mate.id, glyph.mate.reviewOf != blocker.glyph.mate.id {
                    links.append((glyph.point, glyphs[blocker.place].point, false))
                }
            }
        }
        packets.removeAll { packet in
            guard let member = members[packet.taskID] else { return true }
            return now - packet.started >= Self.duration(orbit["packetMs"]!, glyph: glyphs[member.place], home: firstmate)
        }
        let flying = packets.compactMap { packet -> (CGPoint, Double)? in
            guard let glyph = members[packet.taskID].map({ glyphs[$0.place] }), !glyph.unknown else { return nil }
            let progress = clamp01((now - packet.started) / Self.duration(orbit["packetMs"]!, glyph: glyph, home: firstmate))
            // A part's report goes to its program's ring, which carries the program's word home.
            let home = marks.first { $0.computerID == glyph.group && $0.parts.contains(packet.taskID) }?.point ?? firstmate
            return (Self.travel(from: packet.report ? glyph.point : home, to: packet.report ? home : glyph.point, at: easeInOut(progress)), sin(progress * .pi))
        }
        func lit(_ id: String) -> Bool { members[id].map { glyphs[$0.place].star > 0.01 } ?? false }
        var webLinks: [PhoneCrewWeb.Link] = [], webPulses: [PhoneCrewWeb.Pulse] = []
        webLinks.reserveCapacity(webs.reduce(0) { $0 + $1.links.count })
        for web in webs {
            // Only crew take links, never a program's mark, so each end is a member drawn above.
            let places = web.formation.members.map { $0?.place ?? 0 }
            for var link in web.links { link.from = places[link.from]; link.to = places[link.to]; webLinks.append(link) }
            for var pulse in web.pulses { pulse.from = places[pulse.from]; pulse.to = places[pulse.to]; webPulses.append(pulse) }
        }
        latest = Frame(glyphs: glyphs, marks: marks, packets: flying, links: links,
                       starJoins: starJoins.filter { lit($0.from) && lit($0.to) }, dust: dust,
                       web: webBlend > 0 ? Frame.Web(blend: webBlend, links: webLinks, pulses: webPulses) : nil)
        let drawnAt = ProcessInfo.processInfo.systemUptime
        self.drawn.append((drawnAt, latest))
        if let stale = self.drawn.firstIndex(where: { drawnAt - $0.at <= 0.5 }), stale > 0 { self.drawn.removeFirst(stale) }
        return latest
    }

    /// One computer's crew between frames: its clock, its seats, its looks, and what its board read settles for every frame.
    private final class Formation {
        /// Who sits where. Only a board read, and a crewmate landing or a settled frame letting one circle another, changes
        /// it, so the frames between reuse it.
        struct Lineup {
            let cast: PhoneSceneRoster.Cast
            /// Which of the cast's circles are drawn as far as its crewmates have landed.
            let circling: [Bool]
            /// Each crewmate's seat, each program mark's slot, and who circles whom, by place.
            let seats: [PhoneSceneRoster.SeatBook.Seat], marks: [Double?], circles: [(mate: Int, blocker: Int, cue: PhoneSceneCompanions.Cue)]
            /// Each orbit's occupants for the galaxy's arms, and the web's members: the crew, then the program marks.
            let arms: [[(key: String, slot: Double)]], web: [PhoneCrewWeb.Member]
        }
        var time = 0.0, shown = false
        private var book: PhoneSceneRoster.SeatBook?
        private(set) var lineup: Lineup?
        /// The motion's member for each crewmate of the lineup's cast; nil for one not drawn yet.
        var members: [Member?] = []
        /// The switch into the large fleet's galaxy, and the crew's places along its arms.
        var fleet = PhoneLargeFleet.Switch()
        private(set) var arm = PhoneLargeFleet.Arms()
        /// Each crewmate's rank in the arms, worked out again whenever they are.
        private(set) var ranks: [Int?] = []
        private var seated = false
        /// The crew web over the galaxy, and whether it has read this lineup's members.
        var web = PhoneCrewWeb.Formation(), webLaid = false

        /// A scene starting afresh. Until a home first answers every frame does, so what the cast alone settled is kept.
        func restart() {
            time = 0; shown = false; members = []
            fleet = PhoneLargeFleet.Switch(); web.restart()
        }

        /// Seats the crew for a changed board read or a changed circle; `afresh` forgets every seat drawn before.
        func lineUp(_ computer: PhoneSceneRoster.Computer, circling: [Bool], afresh: Bool) {
            if afresh { book = nil; arm = PhoneLargeFleet.Arms(); web = PhoneCrewWeb.Formation() }
            let cast = computer.cast, crew = cast.crew
            var book = book ?? computer.book
            book.synchronize(computer.book)
            let circles = zip(cast.circles, circling).filter(\.1).map(\.0)
            // A fixed star gives up its seat, so the crew left on its orbit close the gap; it keeps its orbit membership.
            var excluded = computer.programParts.union(circles.map { crew[$0.mate].id }).union(computer.pinned)
            // No bound holds a circle in: only a blocker without a seat leaves its group on the main orbit for
            // this frame. Each pass removes a group, so resolution always terminates.
            let startingSeats = book
            while true {
                book = startingSeats
                book.show(excluding: excluded)
                let rejected = circles.map { (id: crew[$0.mate].id, blocker: crew[$0.blocker].id) }
                    .filter { excluded.contains($0.id) && book.crew[$0.blocker] == nil }
                if rejected.isEmpty { break }
                excluded.subtract(rejected.map(\.id))
            }
            self.book = book
            let drawn = circles.filter { excluded.contains(crew[$0.mate].id) }, moons = Set(drawn.map(\.mate)), stars = Set(cast.stars.map(\.mate))
            // The web's members, as the desktop's advanceWeb: its crew, of whom one circling another, a program's part or
            // a fixed star takes no links, and its program marks.
            let lights = crew.indices.map { i in
                PhoneCrewWeb.Member(key: crew[i].id, project: crew[i].task.projectId, linked: !moons.contains(i) && !stars.contains(i) && !cast.parts[i],
                                    working: crew[i].hot)
            }
            let next = Lineup(
                cast: cast, circling: circling,
                // Every crewmate holds a seat in its computer's book, a program's parts and fixed stars included.
                seats: crew.map { book.crew[$0.id] ?? .init(plane: 0, slot: 0, order: 0) }, marks: computer.programs.map { book.marks[$0.id] },
                circles: drawn.map { ($0.mate, $0.blocker, $0.cue) },
                arms: CharacterCatalog.shared.planes.indices.map { plane in
                    book.crew.filter { $0.value.plane == plane && !excluded.contains($0.key) }.map { (key: $0.key, slot: $0.value.slot) }
                        + (plane == 0 ? book.marks.map { (key: "mark:" + $0.key, slot: $0.value) } : [])
                },
                web: lights + computer.programs.map { PhoneCrewWeb.Member(key: "mark:" + $0.id, project: $0.task.projectId, linked: false, working: false) })
            lineup = next; seated = false; webLaid = false
            rankArms(next)
        }

        /// Ranks the lineup along the arms once and eases it there every frame after.
        func seatArms(_ lineup: Lineup, eased: Double) {
            if seated { arm.ease(eased); return }
            arm.seat(lineup.arms, eased: eased)
            seated = true
            rankArms(lineup)
        }
        private func rankArms(_ lineup: Lineup) { ranks = lineup.cast.crew.map { arm.rank($0.id) } }
        /// Lets the arms go once the frame that closed them is drawn.
        func foldArms() {
            guard !fleet.usesArms, !arm.isEmpty else { return }
            arm = PhoneLargeFleet.Arms(); seated = false
            ranks = ranks.map { _ in nil }
        }
    }

    /// Moves `member` one frame toward `next`, its glyph as its seat would draw it, which becomes the glyph drawn.
    private static func move(_ member: Member, to next: inout Glyph, seated: () -> (point: CGPoint, depth: Double), eased: Double, dt: Double,
                             now: Double, initial: Bool, settled: Bool, home: CGPoint, halo: PhoneCrewWeb.Halo?) {
        var was = member.glyph
        let unknown = next.unknown, hot = next.work > 0
        member.left = nil; member.leaveFrom = nil
        if !unknown { was.point.x -= member.companion.x; was.point.y -= member.companion.y }
        let arrive = settled || unknown ? 1 : clamp01((now - member.arrived) / member.spawnDuration)
        next.unfold = unknown ? was.unfold : arrive >= 1 ? 1 : clamp01((arrive - 0.55) / 0.45)
        if arrive >= 1, !initial, !settled, !unknown, var place = was.orbit, let goal = next.orbit {
            glide(&place, toward: goal, eased)
            next.center = CGPoint(x: was.center.x + (next.center.x - was.center.x) * eased, y: was.center.y + (next.center.y - was.center.y) * eased)
            let projected = PhoneSceneRoster.projected(place, halo: halo)
            next.orbit = place; next.depth = projected.depth
            next.point = CGPoint(x: next.center.x + projected.point.x, y: next.center.y + projected.point.y)
        } else {
            (next.point, next.depth) = seated()
            if arrive < 1 {
                next.point = travel(from: home, to: next.point, at: easeInOut(arrive)); next.alpha = min(1, arrive * 4)
            } else if unknown && !initial {
                // Shift by the center's own move, so an unmoved computer leaves the frozen point exact.
                next.point = CGPoint(x: was.point.x + (next.center.x - was.center.x), y: was.point.y + (next.center.y - was.center.y))
                next.orbit = was.orbit
            } else if !initial && !settled {
                next.point = CGPoint(x: was.point.x + (next.point.x - was.point.x) * eased, y: was.point.y + (next.point.y - was.point.y) * eased)
            }
        }
        if unknown && !initial { next.spin = was.spin }
        else if !initial && !settled { next.spin = was.spin + dt * (hot ? 1.6 : 0.35) }
        next.work = was.work + (next.work - was.work) * eased
        // The wires' color only moves while it waits, so a wait ending keeps its hue as the ring fades.
        next.job = next.wait > 0 ? was.job + (next.job - was.job) * eased : was.job
        next.wait = was.wait + (next.wait - was.wait) * eased
        // The beacon eases in with the heat; its breath starts from the faintest light when the wait begins.
        next.captainSince = next.captain > 0 && was.captain < 0.001 ? now : was.captainSince
        next.captain = was.captain + (next.captain - was.captain) * eased
        next.flicker = settled || unknown ? 0 : member.boost * CharacterFlicker.envelope(now - member.flickerAt)
        next.nudge = settled || unknown ? 0 : max(0, 1 - (now - member.failedAt) / 0.6)
        member.glyph = next
    }

    /// Eases `member` onto the circle it draws this frame, or back to its own seat.
    private static func circle(_ member: Member, eased: Double, settled: Bool) {
        let circle = member.circle
        member.circle = nil
        guard !member.glyph.unknown, member.left == nil else { return }
        var offset = CGPoint.zero, depth = 0.0, base: (blocker: String, origin: CGPoint, slot: CGPoint)?
        let slot = member.base.point
        if let circle, let at = circle.around.glyph.orbit {
            let builder = circle.around.base, radius = PhoneSceneCompanions.radius(share: circle.share) * circle.scale
            let delta = PhoneSceneCompanions.offset(circle.cue, orbit: at, time: circle.time, settled: settled, radius: radius)
            base = (circle.cue.blocker, builder.point, slot)
            if let previous = member.companionBase, previous.blocker == circle.cue.blocker, eased < 1 {
                member.companion.x += builder.point.x - previous.origin.x - (slot.x - previous.slot.x)
                member.companion.y += builder.point.y - previous.origin.y - (slot.y - previous.slot.y)
            }
            offset = CGPoint(x: builder.point.x + delta.point.x - slot.x, y: builder.point.y + delta.point.y - slot.y)
            depth = builder.depth + delta.z / (512 * PhoneSceneRoster.ringScale * circle.share) - member.base.depth
        }
        member.companionBase = base
        member.companion.x += (offset.x - member.companion.x) * eased
        member.companion.y += (offset.y - member.companion.y) * eased
        member.companionDepth += (depth - member.companionDepth) * eased
        member.glyph.point.x += member.companion.x; member.glyph.point.y += member.companion.y
        member.glyph.depth += member.companionDepth
    }
    /// The warp's riders, on the drawn frame only: every home crewmate on its orbit, opened face-on and drawn in as
    /// the tunnel and sphere do, then moved by CharacterWarp.ride. Returns how many ride.
    /// `offsets` is how far each glyph's circle holds it from its orbit.
    private static func ride(_ glyphs: inout [Glyph], warp: CharacterWarp.Frame, roster: PhoneSceneRoster, home: CGPoint, offsets: [CGPoint]) -> Int {
        let flat = warp.variant == .tunnel ? warp.k : 0
        let shrink = 1 - (warp.variant == .tunnel ? 0.12 : warp.variant == .sphere ? 0.05 : 0) * warp.k
        let riders = glyphs.indices.filter { rides(glyphs[$0]) }.sorted { (roster.order[glyphs[$0].mate.id] ?? .max, glyphs[$0].mate.id) < (roster.order[glyphs[$1].mate.id] ?? .max, glyphs[$1].mate.id) }
        for (index, i) in riders.enumerated() {
            if let orbit = glyphs[i].orbit, offsets[i] == .zero {
                let projected = PhoneSceneRoster.projected(orbit, flatten: flat, radialScale: shrink)
                glyphs[i].point = CGPoint(x: glyphs[i].center.x + projected.point.x, y: glyphs[i].center.y + projected.point.y)
                glyphs[i].depth = projected.depth
            }
            CharacterWarp.ride(&glyphs[i], index: index, count: riders.count, around: home, w: warp, scale: PhoneSceneRoster.ringScale)
        }
        return riders.count
    }
    /// A home crewmate on its orbit, which a warp or a supernova takes along; a fixed star holds its place.
    private static func rides(_ g: Glyph) -> Bool {
        !g.unknown && !g.programPart && g.star < 0.5 && g.unfold >= 1 && g.alpha >= 1 && g.orbit != nil && g.group == "home"
    }
    /// Ease a pinned crewmate to its place in the sky and back (INF-3634), as the desktop's applyStars: it rises once it
    /// has arrived, a little nearer than the orbit's middle; one leaving keeps its glint fading where it hangs. Returns
    /// its glyph as the star draws it, or nil for one with none; the member keeps its orbit place, so a star returning to
    /// a seat glides back from the orbit it never left.
    private static func star(_ member: Member, now: Double, blend: Double, glide: Double, settled: Bool) -> Glyph? {
        guard member.star != 0 || member.hung != nil else { return nil }
        if member.left == nil && !member.glyph.unknown {
            let target = member.hung != nil && member.glyph.unfold >= 1 ? 1.0 : 0.0
            member.star += (target - member.star) * blend
            if target == 0 && member.star < 0.001 { member.star = 0 }
            if let place = member.hung {
                if let at = member.starPlace, member.star >= 0.02 {
                    member.starPlace = CGPoint(x: at.x + (place.x - at.x) * glide, y: at.y + (place.y - at.y) * glide)
                } else { member.starPlace = place }
            }
        }
        guard member.star > 0, let at = member.starPlace else { return nil }
        let k = member.star * member.star * (3 - 2 * member.star)
        var glyph = member.glyph
        if member.left == nil {
            let point = CGPoint(x: glyph.center.x + at.x, y: glyph.center.y + at.y)
            glyph.point = CGPoint(x: glyph.point.x + (point.x - glyph.point.x) * k, y: glyph.point.y + (point.y - glyph.point.y) * k)
            glyph.depth += (CharacterCatalog.shared.fixedStars.depth - glyph.depth) * k
        }
        glyph.star = k
        glyph.twinkle = PhoneFixedStars.twinkle(seed: PhoneFixedStars.seed(glyph.mate.id), now: now, settled: settled)
        return glyph
    }
    /// Ride the plane's turn, then close on the target by the nearest way round, its radius and plane with it.
    private static func glide(_ place: inout PhoneSceneRoster.Orbit, toward goal: PhoneSceneRoster.Orbit, _ eased: Double) {
        place.angle += goal.turn
        var gap = goal.angle - place.angle
        gap -= (gap / (2 * .pi)).rounded() * 2 * .pi
        place.angle += gap * eased
        place.radius += (goal.radius - place.radius) * eased
        place.plane += (goal.plane - place.plane) * eased
        place.turn = goal.turn
        place.galaxy = goal.galaxy; place.along = goal.along; place.spiral = goal.spiral; place.reach = goal.reach
        place.web = goal.web; place.webPlace = goal.webPlace; place.webTurn = goal.webTurn
    }
    private static func duration(_ base: Double, glyph: Glyph, home: CGPoint, from: CGPoint? = nil) -> Double {
        guard glyph.group != "home" else { return base / 1000 }
        let trip = CharacterCatalog.shared.remoteTrip, at = from ?? glyph.point
        let distance = hypot(at.x - home.x, at.y - home.y)
        let extra = (trip["acrossMs"]! - CharacterCatalog.shared.orbit["spawnMs"]!) * (distance - trip["homeDistancePx"]!) / (trip["acrossPx"]! - trip["homeDistancePx"]!)
        return (base + max(0, extra)) / 1000
    }
    static func travel(from a: CGPoint, to b: CGPoint, at t: Double) -> CGPoint {
        let dx = b.x - a.x, dy = b.y - a.y, q = 1 - t
        let first = CGPoint(x: a.x + (dx * cos(0.8) - dy * sin(0.8)) * 0.38, y: a.y + (dy * cos(0.8) + dx * sin(0.8)) * 0.38)
        let second = CGPoint(x: b.x - dx * 0.22 - dy * 0.1, y: b.y - dy * 0.22 + dx * 0.1)
        return CGPoint(x: q * q * q * a.x + 3 * q * q * t * first.x + 3 * q * t * t * second.x + t * t * t * b.x,
                       y: q * q * q * a.y + 3 * q * q * t * first.y + 3 * q * t * t * second.y + t * t * t * b.y)
    }
}

private extension Array where Element == Int { func max(default value: Int) -> Int { self.max() ?? value } }
