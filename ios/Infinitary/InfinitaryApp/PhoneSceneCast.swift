import Foundation
import InfinitaryKit

/// What the scene reads of the board on every frame, worked out once when the board is read. A task is kilobytes of
/// fields and hundreds of crew are drawn up to 120 times a second, so a frame holds references to these and never copies
/// a task or works a board fact out again.
extension PhoneSceneRoster {
    /// One crewmate or program as the scene draws it.
    final class Crewmate: Sendable {
        let task: PhoneTask
        let id: String, key: String
        let reviewOf: String?, blockedBy: [String]
        /// Working on its own, not banked in a background wait.
        let hot: Bool
        /// In a background wait (`PhoneSceneRoster.wait`), and which.
        let waits: Bool, job: Bool, batch: Bool, batchRunning: Bool
        let waitsOnCaptain: Bool
        let solid: CharacterCatalog.Solid

        init(_ task: PhoneTask) {
            self.task = task; id = task.id; key = task.key; reviewOf = task.reviewOf; blockedBy = task.blockedBy
            let wait = PhoneSceneRoster.wait(task)
            hot = wait == nil && PhoneSceneRoster.working(task)
            waits = wait != nil; job = wait == "job"
            batch = wait == "batch" || wait == "batch-running"; batchRunning = wait == "batch-running"
            waitsOnCaptain = task.group == .waiting
            solid = CharacterCatalog.shared.solids[task.tier ?? "low"] ?? CharacterCatalog.shared.solids["low"]!
        }
    }

    /// One computer's crew, by place in its `tasks`. A new board read makes a new one, so its identity tells the motion
    /// whether anything the board decides has changed since the last frame.
    final class Cast: Sendable {
        /// A crewmate the board lets circle another, both by place: the motion decides whether it does yet.
        struct Circle: Sendable { let mate: Int; let blocker: Int; let cue: PhoneSceneCompanions.Cue }
        let crew: [Crewmate]
        /// Whether each runs as a part of a program drawn here.
        let parts: [Bool]
        let circles: [Circle]
        /// Each fixed star and its place on screen from the computer's center, and the neighbours joined, by task id.
        let stars: [(mate: Int, at: CGPoint)]
        let joins: [(from: String, to: String)]
        /// The radius of each orbit on screen.
        let radii: [Double]

        init(crew: [Crewmate] = [], parts: [Bool] = [], circles: [Circle] = [], stars: [(mate: Int, at: CGPoint)] = [],
             joins: [(from: String, to: String)] = [], radii: [Double] = []) {
            self.crew = crew; self.parts = parts; self.circles = circles; self.stars = stars; self.joins = joins; self.radii = radii
        }

        convenience init(_ computer: Computer, cues: [String: PhoneSceneCompanions.Cue]) {
            let places = Dictionary(uniqueKeysWithValues: computer.tasks.enumerated().map { ($0.element.id, $0.offset) })
            let pinned = Set(computer.pinned), scale = PhoneSceneRoster.ringScale * computer.share, counts = computer.book.counts
            self.init(
                crew: computer.tasks.map(Crewmate.init),
                parts: computer.tasks.map { computer.programParts.contains($0.id) },
                // A fixed star neither circles nor is circled: a wait on one, or by one, keeps its slot and its arrow.
                circles: computer.tasks.enumerated().compactMap { place, task in
                    guard let cue = cues[task.id], cue.circles, let blocker = places[cue.blocker],
                          !pinned.contains(task.id), !pinned.contains(cue.blocker) else { return nil }
                    return Circle(mate: place, blocker: blocker, cue: cue)
                },
                stars: computer.pinned.enumerated().compactMap { index, id in
                    places[id].map { ($0, CGPoint(x: computer.sky.points[index].x * scale, y: computer.sky.points[index].y * scale)) }
                },
                joins: CharacterCatalog.shared.fixedStars.joined
                    ? computer.sky.joins.map { (from: computer.pinned[$0.0], to: computer.pinned[$0.1]) } : [],
                radii: CharacterCatalog.shared.planes.indices.map { PhoneSceneRoster.planeRadius($0, counts: counts) * computer.share })
        }
    }
}
