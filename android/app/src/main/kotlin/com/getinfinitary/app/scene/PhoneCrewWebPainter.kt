package com.getinfinitary.app.scene

import com.getinfinitary.app.scene.CharacterPainter.Palette
import com.getinfinitary.app.scene.CharacterPainter.RGB
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin

/**
 * Painting the massive fleet's crew web (PhoneCrewWeb), the twin of the desktop's crewWebPaint.ts: links in both ends'
 * heat, each crewmate a point of light whose solid folds away as the web comes in and opens again while its summary is
 * open, and a finished request's flash running out along its links. On a dark stage the light adds up; on a light one it
 * paints over and runs darker, so it still reads.
 */
object PhoneCrewWebPainter {
    private val WHITE_HOT = RGB(255.0, 244.0, 224.0)

    /** The ember a white-hot light runs on a light stage, where white would vanish. */
    private val LIGHT_STAGE_HOT = RGB(120.0, 70.0, 20.0)

    private val tuning get() = PhoneCrewWeb.tuning
    private fun smooth(from: Double, to: Double, x: Double) = PhoneCrewWeb.smooth(from, to, x)

    /** Whether the stage behind the crew is light (its background is). */
    private fun lightStage(palette: Palette): Boolean = (palette.bg.r + palette.bg.g + palette.bg.b) / 3 > 128

    /** A pen that adds its light on a dark stage and paints over on a light one. */
    private fun lights(pen: ScenePen, palette: Palette): ScenePen =
        if (lightStage(palette)) pen else pen.copy().also { it.blend = PenBlend.ADDITIVE }

    /** A soft round glow, as the desktop's glow sprite: bright at its heart, a quarter of the way out a third as bright. */
    private fun glow(pen: ScenePen, color: RGB, at: Pt, r: Double, alpha: Double) {
        if (alpha <= 0.005 || r <= 0) return
        val a = min(1.0, alpha)
        val gradient = PenGradient(
            listOf(PenGradient.Stop(color.color(0.9 * a), 0.0), PenGradient.Stop(color.color(0.35 * a), 0.25), PenGradient.Stop(color.color(0.0), 1.0)),
        )
        pen.fill(circlePath(at.x, at.y, r), Shading.Radial(gradient, at, 0.0, r))
    }

    /** A light's size against the orbits' glyph: a half-size cluster's lights are smaller. */
    private fun lightScale(glyph: SceneGlyph) = max(0.5, min(1.3, glyph.size / CharacterCatalog.shared.ring["glyphPx"]!!))

    private fun work(glyph: SceneGlyph) = if (glyph.unknown) 0.0 else glyph.work
    private fun waiting(glyph: SceneGlyph) = if (glyph.unknown) 0.0 else glyph.wait

    /** How bright a crewmate's state makes its links: working brightest, idle least. */
    private fun linkWeight(glyph: SceneGlyph): Double {
        val working = 0.5 + 0.5 * work(glyph)
        val wait = working + (0.6 - working) * waiting(glyph)
        return wait + (0.85 - wait) * glyph.captain
    }

    /** JavaScript's `Math.round`. */
    private fun round(x: Double) = floor(x + 0.5).toInt()

    /**
     * A formation's links, batched by color and a few steps of light so hundreds of links are a few strokes. The links of
     * the crewmate whose summary is open (`inspected`) are drawn brighter over the rest.
     */
    fun links(pen: ScenePen, web: PhoneSceneMotion.WebFrame, byId: Map<String, SceneGlyph>, palette: Palette, inspected: String?) {
        val light = lightStage(palette)
        val hues = listOf(palette.acc, palette.acc.mix(palette.hot, 0.55), palette.hot, palette.acc.mix(palette.quiet, 0.4))
        val batches = LinkedHashMap<Pair<Int, Int>, PenPath>()
        val own = ArrayList<Pair<SceneGlyph, SceneGlyph>>()
        var width = 0.6
        for (link in web.links) {
            val a = byId[link.fromId] ?: continue; val b = byId[link.toId] ?: continue
            if (inspected != null && (a.taskId == inspected || b.taskId == inspected) && !link.bridge) { own += a to b; continue }
            val alpha = (if (link.bridge) 0.26 else 0.5) * tuning.nodes.glow * ((linkWeight(a) + linkWeight(b)) / 2) * link.light *
                min(a.alpha, b.alpha) * (if (light) 1.35 else 1.0)
            if (alpha < 0.01) continue
            val hue = if (link.bridge) 3 else round((work(a) + work(b)) / 2 * 2)
            val step = min(10, max(1, round(alpha * 16)))
            batches.getOrPut(hue to step) { PenPath() }.moveTo(a.point).lineTo(b.point)
            width = max(width, min(1.0, lightScale(a)))
        }
        val adding = lights(pen, palette)
        for ((key, path) in batches) {
            adding.stroke(path, Shading.Color(hues[key.first].color(min(1.0, key.second / 16.0 * palette.boost))), width)
        }
        for ((a, b) in own) {
            val mine = if (a.taskId == inspected) a else b
            val color = (if (work(mine) > 0.5) palette.hot else palette.acc).mix(if (light) LIGHT_STAGE_HOT else WHITE_HOT, 0.3)
            pen.stroke(PenPath.line(a.point, b.point), Shading.Color(color.color(0.75)), 1.1)
        }
    }

    /** A finished request's light running along its crewmate's links, and the little light it leaves on the neighbour it reaches. */
    fun pulses(pen: ScenePen, web: PhoneSceneMotion.WebFrame, byId: Map<String, SceneGlyph>, palette: Palette) {
        if (web.pulses.isEmpty()) return
        val white = if (lightStage(palette)) palette.hot else WHITE_HOT
        val adding = lights(pen, palette)
        for (pulse in web.pulses) {
            val a = byId[pulse.fromId] ?: continue; val b = byId[pulse.toId] ?: continue
            val at = Pt(a.point.x + (b.point.x - a.point.x) * pulse.t, a.point.y + (b.point.y - a.point.y) * pulse.t)
            val alpha = 0.9 * pulse.strength * sin(PI * min(1.0, pulse.t * 1.2)) * a.alpha
            glow(adding, white, at, 4.0, alpha)
            if (alpha > 0.005) adding.fill(circlePath(at.x, at.y, 1.2), Shading.Color(white.color(min(1.0, alpha))))
            // The neighbour lights a little as the pulse arrives.
            glow(adding, white, b.point, 7 * lightScale(b), smooth(0.8, 1.0, pulse.t) * 0.35 * pulse.strength * b.alpha)
        }
    }

    /** A program's spokes in the web: from its mark to each running part riding its ring, so the parts read as one task's. */
    fun spokes(pen: ScenePen, mark: PhoneSceneMotion.Mark, byId: Map<String, SceneGlyph>, palette: Palette) {
        val k = smooth(0.8, 1.0, mark.web)
        if (k <= 0.02) return
        val path = PenPath()
        for (part in mark.parts) { val glyph = byId[part] ?: continue; path.moveTo(mark.point).lineTo(glyph.point) }
        if (path.elements.isEmpty()) return
        pen.stroke(path, Shading.Color(palette.hot.color(min(1.0, 0.45 * k * tuning.nodes.glow * palette.boost))), 0.8)
    }

    /**
     * A crewmate in the web: its solid folding into a point of light as the web comes in (and the spark of one arriving),
     * or, while its summary is open, its solid opened whole over a dark disc so it reads among the lights. Working is an
     * ember with a white-hot core; idle a dim ice-cyan point; a background wait a turning hollow ring, cyan for checks and
     * ember for local work; waiting on the captain a breathing ring round its light. `solid` draws the crewmate's own
     * solid (PhoneCrewPainter), with the spark of one still arriving when asked.
     */
    fun crewmate(
        pen: ScenePen, glyph: SceneGlyph, now: Double, still: Boolean, palette: Palette, inspected: Boolean,
        solid: (SceneGlyph, Boolean) -> Unit,
    ) {
        val n = tuning.nodes; val web = glyph.web; val at = glyph.point; val light = lightStage(palette)
        // A fixed star keeps its solid and glint at its sky place, as in the galaxy (INF-16390's plan keeps fixed stars as they are).
        if (glyph.star > 0.5) {
            solid(glyph.copy().also { it.web = 0.0 }, false)
            return
        }
        if (inspected && web > 0.5 && glyph.unfold > 0.5) {
            val opened = glyph.copy().also { it.web = 0.0; it.px *= n.solidUnderPointerPx / CharacterCatalog.shared.ring["glyphPx"]!! }
            pen.fill(circlePath(at.x, at.y, opened.size * 0.62), Shading.Color(palette.bg.color(0.55)))
            solid(opened, true)
            return
        }
        // The solid folds into the light over the first half of the moment.
        val fold = 1 - smooth(0.0, tuning.moment.foldShare, web)
        if (fold > 0.01) solid(glyph.copy().also { it.web = 0.0; it.px *= 0.6 + 0.4 * fold; it.unfold *= fold }, false)
        if (glyph.unfold < 1) pen.fill(circlePath(at.x, at.y, 2.8 * (1 - glyph.unfold)), Shading.Color(palette.acc.color(glyph.alpha)))
        val shown = smooth(0.15, 0.7, web) * glyph.alpha * glyph.unfold * (if (glyph.unknown) 0.45 else 1.0)
        if (shown <= 0.01) return
        val k = lightScale(glyph); val heat = work(glyph); val wait = waiting(glyph); val job = if (glyph.unknown) 0.0 else glyph.job
        val hue = palette.acc.mix(palette.hot, max(heat, wait * job))
        val white = if (light) LIGHT_STAGE_HOT else WHITE_HOT
        val glowShare = n.glow * (if (light) 0.6 else 1.0)
        val captain = glyph.captain
        val adding = lights(pen, palette)
        if (wait > 0.5) {
            val ring = if (job > 0.5) palette.hot else palette.acc
            glow(adding, ring, at, 7 * k, 0.5 * shown)
            // The hollow ring turns from the crewmate's own phase; a still frame holds it.
            val start = if (still) 0.0 else now * CharacterCatalog.shared.wait["arcRate"]!! + PhoneCrewWeb.unit(PhoneCrewWeb.seedOf(glyph.taskId), 0) * 2 * PI
            adding.stroke(
                PenPath().addArc(at, n.waitRingPx * k, start, start + 2 * PI * 0.78, false),
                Shading.Color(ring.color(min(1.0, 0.85 * shown * palette.boost))), max(0.8, 1.1 * k),
            )
        } else {
            val radius = (n.idleGlowPx + (n.workingGlowPx - n.idleGlowPx) * heat) * (1 - captain) + n.captainGlowPx * captain
            val glowAlpha = (0.36 + 0.14 * max(heat, captain)) * glowShare
            glow(adding, hue, at, radius * k * (0.85 + 0.3 * glowShare), glowAlpha * shown)
            val working = palette.hot.mix(white, if (light) 0.0 else 0.35)
            val waitingOnYou = palette.acc.mix(white, if (light) 0.0 else 0.55)
            val core = hue.mix(working, heat).mix(waitingOnYou, captain)
            val coreR = (n.idleCorePx + (n.workingCorePx - n.idleCorePx) * heat) * (1 - captain) + n.captainCorePx * captain
            adding.fill(
                circlePath(at.x, at.y, max(0.7, coreR * k)),
                Shading.Color(core.color(min(1.0, (0.8 + 0.15 * max(heat, captain)) * shown * (if (light) 1.2 else 1.0)))),
            )
        }
        if (captain > 0.01) {
            val beacon = CharacterCatalog.shared.captain
            val breath = if (still) 0.5 else 0.5 - 0.5 * cos(2 * PI * (now - glyph.captainSince) / (beacon["breathMs"]!! / 1000))
            val alpha = beacon["lo"]!! + (beacon["hi"]!! - beacon["lo"]!!) * breath
            adding.stroke(
                circlePath(at.x, at.y, n.captainRingPx * k * (1 + 0.06 * (breath - 0.5))),
                Shading.Color(palette.acc.color(min(1.0, alpha * captain * shown * palette.boost))), max(0.8, 1.1 * k),
            )
        }
        val flash = max(glyph.flash, max(glyph.flicker, glyph.webFlash))
        if (flash > 0.02) glow(adding, white, at, (6 + 10 * flash) * k, flash * 0.9 * shown)
    }
}
