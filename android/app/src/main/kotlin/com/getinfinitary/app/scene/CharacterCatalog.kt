package com.getinfinitary.app.scene

import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.bool
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.numeric
import com.getinfinitary.kit.text
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * Geometry and timing generated from the desktop owners into `PhoneSceneData.generated.json`, the same file the iPhone
 * reads. Decoded once, never in a drawing callback: the app installs the asset's text before the scene first draws.
 */
class CharacterCatalog private constructor(json: JsonElement) {
    class Solid(val v: List<List<Double>>, val e: List<List<Int>>, val ink: List<Double>, val nodes: Int?)
    class Plane(val radius: Double, val capacity: Int, val inclination: Double, val node: Double, val speedDegPerSec: Double, val phase: Double)
    class Star(val x: Double, val y: Double, val mag: Double, val white: Boolean?, val nebula: Boolean?)
    class Constellation(
        val scale: Double, val offset: List<Double>, val stars: List<Star>, val slots: List<Int>, val order: List<Int>,
        val lines: List<List<Int>>, val gaze: List<Double>,
    )
    class Saturn(
        val q: Double, val tilt: Double, val globe: Double, val ringA: Double, val ringB: Double,
        val spinA: Double, val spinB: Double, val spinBelt: Double, val streamlines: List<List<Double>>,
    )

    /** The fixed stars (fixedStars.ts): the captain's staged look and the constellation's tables; PhoneFixedStars places them. */
    class FixedStars(json: JsonElement) {
        val clearOfOrbitPx = json.d("clearOfOrbitPx"); val edgePx = json.d("edgePx"); val rays = json.d("rays")
        val sideRay = json.d("sideRay"); val rayWidth = json.d("rayWidth"); val glow = json.d("glow"); val light = json.d("light")
        val twinkle = json.d("twinkle"); val twinkleLight = json.d("twinkleLight"); val twinkleLength = json.d("twinkleLength")
        val twinkleRate = json.d("twinkleRate"); val lift = json.d("lift")
        val joined = json["joined"].bool!!
        val joinLight = json.d("joinLight"); val joinGap = json.d("joinGap"); val depth = json.d("depth")
        val placeRate = json.d("placeRate"); val blendRate = json.d("blendRate")
        val corners = json["corners"].doubles(); val rho = json["rho"].doubles(); val jitter = json["jitter"].doubles()
        val stepDeg = json.d("stepDeg"); val narrowStepDeg = json.d("narrowStepDeg"); val roomPx = json.d("roomPx"); val reachDeg = json.d("reachDeg")
    }

    /** The large fleet's galaxy (orbitalPlanes.ts, LARGE_FLEET). */
    class LargeFleet(json: JsonElement) {
        class Dust(json: JsonElement) {
            val motes = json.i("motes"); val seed = json.i("seed")
            val spreadRad = json.d("spreadRad"); val spreadPx = json.d("spreadPx"); val spreadGrowPx = json.d("spreadGrowPx")
            val innerCutPx = json.d("innerCutPx")
        }
        val threshold = json.i("threshold"); val armSteps = json.i("armSteps")
        val innerRadiusPx = json.d("innerRadiusPx"); val outerRadiusPx = json.d("outerRadiusPx"); val sweepTurns = json.d("sweepTurns")
        val tiltDeg = json.d("tiltDeg"); val node = json.d("node"); val speedDegPerSec = json.d("speedDegPerSec")
        val armStarts = json["armStarts"].doubles()
        val minGlyphShare = json.d("minGlyphShare"); val roomGlyphs = json.d("roomGlyphs"); val glideInMs = json.d("glideInMs")
        val shimmer = json.d("shimmer"); val glideOutMs = json.d("glideOutMs")
        val dust = Dust(json["dust"]!!)
    }

    /** The massive fleet's crew web (orbitalPlanes.ts, MASSIVE_FLEET); PhoneCrewWeb places, links and switches it. */
    class MassiveFleet(json: JsonElement) {
        class Web(json: JsonElement) {
            val ringPx = json.d("ringPx"); val spreadPx = json.d("spreadPx"); val depthPx = json.d("depthPx")
            val smallShare = json.d("smallShare"); val fullCrew = json.i("fullCrew"); val clearPx = json.d("clearPx"); val outerPx = json.d("outerPx")
            val tiltDeg = json.d("tiltDeg"); val node = json.d("node"); val degPerSec = json.d("degPerSec")
            val startRad = json.d("startRad"); val gapRad = json.d("gapRad"); val knotShare = json.d("knotShare"); val knotCrew = json.d("knotCrew")
            val knotSpread = json.d("knotSpread"); val knotDepth = json.d("knotDepth"); val settleMs = json.d("settleMs")
        }
        class Nodes(json: JsonElement) {
            val workingCorePx = json.d("workingCorePx"); val captainCorePx = json.d("captainCorePx"); val idleCorePx = json.d("idleCorePx")
            val workingGlowPx = json.d("workingGlowPx"); val captainGlowPx = json.d("captainGlowPx"); val idleGlowPx = json.d("idleGlowPx")
            val glow = json.d("glow"); val captainRingPx = json.d("captainRingPx"); val waitRingPx = json.d("waitRingPx")
            val solidUnderPointerPx = json.d("solidUnderPointerPx"); val hitPx = json.d("hitPx")
        }
        class Links(json: JsonElement) {
            val reachPx = json.d("reachPx"); val perCrewmate = json.i("perCrewmate"); val betweenProjects = json["betweenProjects"].bool!!
            val bridges = json.i("bridges"); val bridgeReach = json.d("bridgeReach"); val fadeFrom = json.d("fadeFrom"); val fadeTo = json.d("fadeTo")
        }
        class Motion(json: JsonElement) {
            val driftPx = json.d("driftPx"); val signals = json["signals"].bool!!; val pulseMs = json.d("pulseMs")
            val programRingPx = json.d("programRingPx"); val reviewCirclePx = json.d("reviewCirclePx")
        }
        class Moment(json: JsonElement) {
            /** "wire": links light outward from the newcomer; "glide": a quiet blend. */
            val style: String = json["style"].text!!
            val durationMs = json.d("durationMs"); val foldShare = json.d("foldShare"); val wireFrom = json.d("wireFrom")
            val wireReachPx = json.d("wireReachPx"); val backMs = json.d("backMs")
        }
        val threshold = json.i("threshold")
        val web = Web(json["web"]!!); val nodes = Nodes(json["nodes"]!!); val links = Links(json["links"]!!)
        val motion = Motion(json["motion"]!!); val moment = Moment(json["moment"]!!)
    }

    val orbit = json["orbit"].doubleMap()
    val remoteTrip = json["remoteTrip"].doubleMap()
    val program = json["program"].doubleMap()
    val dependency = json["dependency"].doubleMap()
    val firstmateID: String = json["firstmateID"].text!!
    val targets: Map<String, CharacterTargets> = (json["targets"] as JsonObject).mapValues { (_, t) ->
        CharacterTargets(
            t.d("sa"), t.d("sb"), t.d("pulse"), t.d("glow"), t.d("shimmer"), t.d("breath"), t.d("flat"), t.d("scale"),
            t.d("lidBase"), t.d("eyeScale"), t.d("jitter"),
        )
    }
    val durations = json["durations"].doubleMap()
    val fidgets = json["fidgets"].doubleMap()
    val solids: Map<String, Solid> = (json["solids"] as JsonObject).mapValues { (_, s) ->
        Solid(s["v"].doubleLists(), s["e"].intLists(), s["ink"].doubles(), s["nodes"].numeric?.toInt())
    }

    /** The high solid's edges in the order a program's gem gains them as its parts finish. */
    val gemWires = json["gemWires"].intLists()
    val planes = json["planes"].list.map {
        Plane(it.d("radius"), it.i("capacity"), it.d("inclination"), it.d("node"), it.d("speedDegPerSec"), it.d("phase"))
    }

    /** The growing ring's lone-crewmate radius and a remote computer's share of home's size. */
    val ring = json["ring"].doubleMap()
    val constellations: Map<String, Constellation> = (json["constellations"] as JsonObject).mapValues { (_, c) ->
        Constellation(
            c.d("scale"), c["offset"].doubles(),
            c["stars"].list.map { Star(it.d("x"), it.d("y"), it.d("mag"), it["white"].bool, it["nebula"].bool) },
            c["slots"].ints(), c["order"].ints(), c["lines"].intLists(), c["gaze"].doubles(),
        )
    }
    val galaxy = json["galaxy"].doubleMap()
    val algol = json["algol"].doubleMap()
    val flicker = json["flicker"].doubleMap()

    /** The calm listening (calm.ts): its fade rates, slow breath and the rings' rest angles. */
    val calm = json["calm"].doubleMap()

    /** The cinch while the first mate shortens its conversation: the captain's settings and the look's constants. */
    val cinch = json["cinch"].doubleMap()

    /** The waiting-on-you beacon: ring share, breath light, swell, halo, wire strength and breath period. */
    val captain = json["captain"].doubleMap()

    /** The background-wait ring: banked strength, ring share, arc sweep and rate, and its dashes. */
    val wait = json["wait"].doubleMap()

    /** The paired arcs approved for a pending batch status, from the desktop owner. */
    val batch = json["batch"].doubleMap()

    /** The light a crewmate of another project keeps while one project is lit (focusLight.ts, OUT_OF_FOCUS_LIGHT). */
    val focus = json["focus"].doubleMap()
    val saturn = json["saturn"]!!.let {
        Saturn(
            it.d("q"), it.d("tilt"), it.d("globe"), it.d("ringA"), it.d("ringB"), it.d("spinA"), it.d("spinB"), it.d("spinBelt"),
            it["streamlines"].doubleLists(),
        )
    }
    val warp = CharacterWarp.Data(json["warp"]!!)
    val supernova = CharacterSupernova.Data(json["supernova"]!!)
    val meteors = CharacterMeteors.Data(json["meteors"]!!)
    val fixedStars = FixedStars(json["fixedStars"]!!)
    val largeFleet = LargeFleet(json["largeFleet"]!!)
    val massiveFleet = MassiveFleet(json["massiveFleet"]!!)

    companion object {
        @Volatile private var source: (() -> String)? = null

        /**
         * Names where the catalog's text comes from: the app reads its asset, a JVM test the file in the source tree.
         * It must run before the first read of `shared`, which decodes once and keeps the result.
         */
        fun install(text: () -> String) { source = text }

        val shared: CharacterCatalog by lazy {
            val text = source ?: error("CharacterCatalog.install was not called before the scene first read its catalog")
            CharacterCatalog(PhoneJson.parse(text()))
        }
    }
}

internal fun JsonElement?.d(key: String): Double = this[key].numeric ?: error("catalog field $key is not a number")
internal fun JsonElement?.i(key: String): Int = d(key).toInt()
internal fun JsonElement?.doubles(): List<Double> = list.map { it.numeric!! }
internal fun JsonElement?.ints(): List<Int> = list.map { it.numeric!!.toInt() }
internal fun JsonElement?.doubleLists(): List<List<Double>> = list.map { it.doubles() }
internal fun JsonElement?.intLists(): List<List<Int>> = list.map { it.ints() }
internal fun JsonElement?.doubleMap(): Map<String, Double> =
    (this as? JsonObject)?.mapValues { (k, v) -> v.numeric ?: error("catalog field $k is not a number") } ?: emptyMap()
