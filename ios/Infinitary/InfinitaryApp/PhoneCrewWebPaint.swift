import SwiftUI

/// Painting the massive fleet's crew web (PhoneCrewWeb), as the desktop's crewWebPaint.ts: links in both ends' heat,
/// each crewmate a point of light whose solid folds away as the web comes in and opens again under the open summary,
/// and a finished request's flash running out along its links. On a dark stage the light adds up; on a light one it
/// paints over and runs darker, so it still reads.
extension PhoneCrewPainter {
    private typealias RGB = CharacterPainter.RGB
    private static let whiteHot = RGB(255, 244, 224)
    /// The ember a white-hot light runs on a light stage, where white would vanish.
    private static let lightStageHot = RGB(120, 70, 20)

    /// Whether the stage behind the crew is light.
    private static func lightStage(_ palette: CharacterPainter.Palette) -> Bool { (palette.bg.r + palette.bg.g + palette.bg.b) / 3 > 128 }

    /// A soft round glow, as the desktop's glow sprite: bright at its heart, a quarter of the way out a third as bright.
    private static func glow(_ color: RGB, at: CGPoint, radius r: Double, alpha: Double, in context: inout ScenePen) {
        guard alpha > 0.005, r > 0 else { return }
        let a = min(1, alpha)
        let gradient = PenGradient(stops: [.init(color: color.color(0.9 * a), location: 0), .init(color: color.color(0.35 * a), location: 0.25),
                                           .init(color: color.color(0), location: 1)])
        context.fill(circle(at, r), with: .radialGradient(gradient, center: at, startRadius: 0, endRadius: r))
    }

    /// A light's size against the orbits' glyph: a half-size cluster's lights are smaller.
    private static func lightScale(_ glyph: PhoneSceneMotion.Glyph) -> Double {
        max(0.5, min(1.3, glyph.size / glyphPx))
    }
    private static let glyphPx = CharacterCatalog.shared.ring["glyphPx"]!

    /// How bright a crewmate's state makes its links: working brightest, idle least.
    private static func linkWeight(_ glyph: PhoneSceneMotion.Glyph) -> Double {
        let working = 0.5 + 0.5 * (glyph.unknown ? 0 : glyph.work)
        let waiting = working + (0.6 - working) * glyph.wait
        return waiting + (0.85 - waiting) * glyph.captain
    }

    /// The web's links, batched by color and a few steps of light so hundreds of links are a few strokes; the inspected
    /// crewmate's own links are drawn brighter over the rest.
    static func webLinks(_ web: PhoneSceneMotion.Frame.Web, glyphs: [PhoneSceneMotion.Glyph], inspected: String?,
                         in context: inout ScenePen, palette: CharacterPainter.Palette) {
        let light = lightStage(palette), glowK = PhoneCrewWeb.tuning.nodes.glow
        let hues = [palette.acc, palette.acc.mix(palette.hot, 0.55), palette.hot, palette.acc.mix(palette.quiet, 0.4)]
        // Each crewmate ends several links, so its part in them is worked out once.
        let ends = glyphs.map { (point: $0.point, weight: linkWeight($0), work: $0.unknown ? 0 : $0.work, alpha: $0.alpha, scale: lightScale($0)) }
        let open = inspected.flatMap { id in glyphs.firstIndex { $0.mate.id == id } }
        var batches: [Int: Path] = [:], own: [(from: Int, to: Int)] = []
        var width = 0.6
        for link in web.links {
            if let open, link.from == open || link.to == open, link.kind == .mesh { own.append((link.from, link.to)); continue }
            let a = ends[link.from], b = ends[link.to]
            let alpha = (link.kind == .bridge ? 0.26 : 0.5) * glowK * (a.weight + b.weight) / 2 * link.light
                * min(a.alpha, b.alpha) * (light ? 1.35 : 1)
            guard alpha >= 0.01 else { continue }
            let heat = (a.work + b.work) / 2
            let hue = link.kind == .bridge ? 3 : Int((heat * 2 + 0.5).rounded(.down))
            let step = min(10, max(1, Int((alpha * 16 + 0.5).rounded(.down))))
            batches[hue * 16 + step, default: Path()].move(to: a.point)
            batches[hue * 16 + step]?.addLine(to: b.point)
            width = max(width, min(1, a.scale))
        }
        var pen = context
        pen.blendMode = light ? .normal : .plusLighter
        for (key, path) in batches.sorted(by: { $0.key < $1.key }) {
            pen.stroke(path, with: .color(hues[key / 16].color(min(1, Double(key % 16) / 16 * palette.boost))), lineWidth: width)
        }
        for (from, to) in own {
            let a = glyphs[from], b = glyphs[to], mine = from == open ? a : b
            let color = (mine.work > 0.5 ? palette.hot : palette.acc).mix(light ? lightStageHot : whiteHot, 0.3)
            context.stroke(Path { $0.move(to: a.point); $0.addLine(to: b.point) }, with: .color(color.color(0.75)), lineWidth: 1.1)
        }
    }

    /// A finished request's light running along its crewmate's links, and the little light it leaves on the neighbour
    /// it reaches.
    static func webPulses(_ web: PhoneSceneMotion.Frame.Web, glyphs: [PhoneSceneMotion.Glyph], in context: inout ScenePen,
                          palette: CharacterPainter.Palette) {
        let white = lightStage(palette) ? palette.hot : whiteHot
        for pulse in web.pulses {
            let a = glyphs[pulse.from], b = glyphs[pulse.to]
            let at = CGPoint(x: a.point.x + (b.point.x - a.point.x) * pulse.t, y: a.point.y + (b.point.y - a.point.y) * pulse.t)
            let alpha = 0.9 * pulse.strength * sin(.pi * min(1, pulse.t * 1.2)) * a.alpha
            glow(white, at: at, radius: 4, alpha: alpha, in: &context)
            context.fill(circle(at, 1.2), with: .color(white.color(min(1, max(0, alpha)))))
            // The neighbour lights a little as the pulse arrives.
            let arrive = PhoneCrewWeb.smooth(0.8, 1, pulse.t) * 0.35 * pulse.strength * b.alpha
            glow(white, at: b.point, radius: 7 * lightScale(b), alpha: arrive, in: &context)
        }
    }

    /// A program's spokes in the web: from its mark to each running part riding its ring, so the parts read as one
    /// task's among the lights.
    static func webSpokes(_ mark: PhoneSceneMotion.Mark, byID: [String: PhoneSceneMotion.Glyph], in context: inout ScenePen,
                          palette: CharacterPainter.Palette) {
        let k = PhoneCrewWeb.smooth(0.8, 1, mark.web)
        guard k > 0.02 else { return }
        let path = Path { path in
            for part in mark.parts {
                guard let glyph = byID[part] else { continue }
                path.move(to: mark.point); path.addLine(to: glyph.point)
            }
        }
        context.stroke(path, with: .color(palette.hot.color(min(1, 0.45 * k * PhoneCrewWeb.tuning.nodes.glow * palette.boost))), lineWidth: 0.8)
    }

    /// A crewmate in the web: its solid folding into a point of light as the web comes in (and the spark of one
    /// arriving), or, with its summary open, its solid opened whole over a dark disc so it reads among the lights.
    /// Working is an ember with a white-hot core; idle a dim ice-cyan point; a background wait a turning hollow ring,
    /// cyan for checks and ember for local work; waiting on the captain a breathing ring round its light.
    static func webGlyph(_ glyph: PhoneSceneMotion.Glyph, now: Double, still: Bool, inspected: Bool, in context: inout ScenePen,
                         palette: CharacterPainter.Palette) {
        let n = PhoneCrewWeb.tuning.nodes, web = glyph.web, at = glyph.point, light = lightStage(palette)
        // A fixed star keeps its solid and glint at its sky place, as in the galaxy (INF-16390's plan keeps fixed stars as they are).
        if glyph.star > 0.5 {
            var plain = glyph
            plain.web = 0
            draw(plain, now: now, still: still, in: &context, palette: palette)
            return
        }
        if inspected && web > 0.5 && glyph.unfold > 0.5 {
            var opened = glyph
            opened.px *= n.solidUnderPointerPx / glyphPx
            context.fill(circle(at, opened.size * 0.62), with: .color(palette.bg.color(0.55)))
            draw(opened, now: now, still: still, in: &context, palette: palette)
            return
        }
        // The solid folds into the light over the first half of the moment.
        let fold = 1 - PhoneCrewWeb.smooth(0, PhoneCrewWeb.tuning.moment.foldShare, web)
        if fold > 0.01 {
            var folding = glyph
            folding.px *= 0.6 + 0.4 * fold; folding.unfold *= fold
            draw(folding, now: now, still: still, in: &context, palette: palette, spark: 1 - glyph.unfold)
        } else if glyph.unfold < 0.99 {
            context.fill(circle(at, 2.8 * (1 - glyph.unfold)), with: .color(palette.acc.color(glyph.alpha)))
        }
        let shown = PhoneCrewWeb.smooth(0.15, 0.7, web) * glyph.alpha * glyph.unfold * (glyph.unknown ? 0.45 : 1)
        guard shown > 0.01 else { return }
        let k = lightScale(glyph), work = glyph.unknown ? 0 : glyph.work, wait = glyph.unknown ? 0 : glyph.wait
        let captain = glyph.unknown ? 0 : glyph.captain
        let hue = palette.acc.mix(palette.hot, max(work, wait * glyph.job))
        let white = light ? lightStageHot : whiteHot, glowShare = n.glow * (light ? 0.6 : 1)
        var pen = context
        pen.blendMode = light ? .normal : .plusLighter
        if wait > 0.5 {
            let ring = glyph.job > 0.5 ? palette.hot : palette.acc
            glow(ring, at: at, radius: 7 * k, alpha: 0.5 * shown, in: &pen)
            // The hollow ring turns from the crewmate's own phase, as on the desktop and Android; a still frame holds it.
            let start = still ? 0 : now * CharacterCatalog.shared.wait["arcRate"]! + PhoneCrewWeb.unit(PhoneCrewWeb.seedOf(glyph.mate.id), 0) * 2 * .pi
            var arc = Path()
            arc.addArc(center: at, radius: n.waitRingPx * k, startAngle: .radians(start), endAngle: .radians(start + 2 * .pi * 0.78), clockwise: false)
            pen.stroke(arc, with: .color(ring.color(min(1, 0.85 * shown * palette.boost))), lineWidth: max(0.8, 1.1 * k))
        } else {
            let radius = (n.idleGlowPx + (n.workingGlowPx - n.idleGlowPx) * work) * (1 - captain) + n.captainGlowPx * captain
            let glowAlpha = (0.36 + 0.14 * max(work, captain)) * glowShare
            glow(hue, at: at, radius: radius * k * (0.85 + 0.3 * glowShare), alpha: glowAlpha * shown, in: &pen)
            let working = palette.hot.mix(white, light ? 0 : 0.35), waiting = palette.acc.mix(white, light ? 0 : 0.55)
            let core = hue.mix(working, work).mix(waiting, captain)
            let coreR = (n.idleCorePx + (n.workingCorePx - n.idleCorePx) * work) * (1 - captain) + n.captainCorePx * captain
            pen.fill(circle(at, max(0.7, coreR * k)), with: .color(core.color(min(1, (0.8 + 0.15 * max(work, captain)) * shown * (light ? 1.2 : 1)))))
        }
        if captain > 0.01 {
            let beacon = CharacterCatalog.shared.captain
            let breath = still ? 0.5 : 0.5 - 0.5 * cos(2 * .pi * (now - glyph.captainSince) / (beacon["breathMs"]! / 1000))
            let alpha = beacon["lo"]! + (beacon["hi"]! - beacon["lo"]!) * breath
            pen.stroke(circle(at, n.captainRingPx * k * (1 + 0.06 * (breath - 0.5))),
                       with: .color(palette.acc.color(min(1, alpha * captain * shown * palette.boost))), lineWidth: max(0.8, 1.1 * k))
        }
        let flash = max(glyph.flash, glyph.flicker, glyph.webFlash)
        if flash > 0.02 { glow(white, at: at, radius: (6 + 10 * flash) * k, alpha: flash * 0.9 * shown, in: &pen) }
    }
}
