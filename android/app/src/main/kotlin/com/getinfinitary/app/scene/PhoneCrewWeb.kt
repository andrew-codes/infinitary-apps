package com.getinfinitary.app.scene

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min

/**
 * The massive fleet's crew web, the twin of the desktop's (orbitalPlanes.ts MASSIVE_FLEET, crewWeb.ts; docs/crew-orbits.md,
 * "The massive fleet"): past 96 crew each formation's crewmates become points of light in a slowly turning halo round the
 * first mate on the galaxy's tilt, placed by project and seeded by their ids, linked to their nearest same-project
 * neighbours. Distances are the desktop's scene px, and its integer and trigonometric arithmetic is JavaScript's
 * (`Math.imul`, `>>>`, and V8's fdlibm functions, which Java's `StrictMath` is), so the places and links are the desktop's.
 */
object PhoneCrewWeb {
    val tuning: CharacterCatalog.MassiveFleet get() = CharacterCatalog.shared.massiveFleet
    private const val TAU = 2 * PI

    /** Whether a formation holding `count` crew, none leaving, takes the web. */
    fun massive(count: Int): Boolean = count > tuning.threshold

    /** A crewmate or program mark the web places: its key, its project ("" for none named), whether it takes links, and whether it works. */
    data class Member(val key: String, val project: String, val linked: Boolean, val working: Boolean = false)

    /** A place on the halo's own plane, scene px: x and y round the ring, h across it. */
    data class Place(val x: Double, val y: Double, val h: Double)

    /** A link between two members: within a project, or a faint bridge to the next project. */
    data class Edge(val a: String, val b: String, val bridge: Boolean)

    /** A link as a frame draws it: how much of its light it has before its ends' own. */
    data class LinkFrame(val fromId: String, val toId: String, val bridge: Boolean, val light: Double)

    /** A finished request's light running along one link, `t` of the way from its crewmate. */
    data class Pulse(val fromId: String, val toId: String, val t: Double, val strength: Double)

    data class Point3(val x: Double, val y: Double, val z: Double)

    /** A stable 32-bit seed for a key (FNV-1a), unsigned. */
    fun seedOf(key: String): Long {
        var h = 2166136261L.toInt()
        for (c in key) {
            h = h xor c.code
            h *= 16777619
        }
        return h.toLong() and 0xffffffffL
    }

    /** A uniform 0..1 draw for `seed`, one per `salt`, fixed for that pair. */
    fun unit(seed: Long, salt: Int): Double {
        var e = (seed + 1).toInt() * 374761393 xor (salt + 7) * 668265263
        e = (e xor (e ushr 13)) * 1274126177
        e = e xor (e ushr 16)
        e = (e xor (e ushr 15)) * 2246822519L.toInt()
        e = e xor (e ushr 13)
        return (e.toLong() and 0xffffffffL).toDouble() / 4294967296.0
    }

    /** A normal draw for `seed`, cut at 2.4 deviations so no light strays far. */
    fun gauss(seed: Long, salt: Int): Double {
        val a = max(1e-7, unit(seed, salt))
        val b = unit(seed, salt + 101)
        val g = StrictMath.sqrt(-2 * StrictMath.log(a)) * StrictMath.cos(TAU * b)
        return max(-2.4, min(2.4, g))
    }

    internal fun smooth(from: Double, to: Double, x: Double): Double {
        val t = clamp01((x - from) / (to - from))
        return t * t * (3 - 2 * t)
    }

    /** JavaScript's `Math.round`: halves round up. */
    private fun jsRound(x: Double): Double = floor(x + 0.5)

    /** V8's `Math.hypot`: scaled by the largest, summed with Kahan's compensation. */
    internal fun hypot(vararg values: Double): Double {
        var most = 0.0
        for (v in values) most = max(most, abs(v))
        if (most == 0.0) return 0.0
        var sum = 0.0; var compensation = 0.0
        for (v in values) {
            val n = abs(v) / most; val summand = n * n - compensation; val preliminary = sum + summand
            compensation = (preliminary - sum) - summand; sum = preliminary
        }
        return StrictMath.sqrt(sum) * most
    }

    private fun distance(a: Place, b: Place) = hypot(a.x - b.x, a.y - b.y, a.h - b.h)

    /** The projects in the order their arcs run round the ring: by id, an unnamed project last. */
    fun projectOrder(members: List<Member>): List<String> =
        members.map { it.project }.distinct().sortedWith { a, b -> if (a == "") 1 else if (b == "") -1 else a.compareTo(b) }

    /**
     * Every member's place on the halo's plane. Each project takes an arc of the ring by its share of the members, a small
     * gap between arcs; half of its members gather in knots, the rest scatter along the arc. The halo opens from
     * `smallShare` of its radius at the threshold to its whole radius by `fullCrew`, and no light comes nearer the first
     * mate on screen than `clearPx`.
     */
    fun places(members: List<Member>): LinkedHashMap<String, Place> {
        val t = tuning; val w = t.web
        val places = LinkedHashMap<String, Place>()
        val n = members.size
        if (n == 0) return places
        val projects = projectOrder(members)
        val gap = if (projects.size > 1) w.gapRad else 0.0
        val grow = w.smallShare + (1 - w.smallShare) * clamp01((n - t.threshold).toDouble() / max(1, w.fullCrew - t.threshold))
        val span = TAU - projects.size * gap
        val ring = w.ringPx * grow
        val tilt = w.tiltDeg * (PI / 180)
        var start = w.startRad
        class Seeded(val key: String, val seed: Long)
        for (project in projects) {
            val group = members.filter { it.project == project }.map { Seeded(it.key, seedOf(it.key)) }
                .sortedWith(compareBy<Seeded>({ it.seed }, { it.key }))
            val arc = span * group.size / n
            val knots = max(1.0, jsRound(group.size / w.knotCrew)).toInt()
            val projectSeed = seedOf("project:$project")
            val scattered = group.filter { unit(it.seed, 15) >= w.knotShare }.sortedBy { unit(it.seed, 11) }
            val ranks = HashMap<String, Int>(); for ((i, m) in scattered.withIndex()) ranks[m.key] = i
            for (m in group) {
                val rank = ranks[m.key]
                var along: Double; var spread = 1.0; var depth = 1.0
                if (rank != null) along = (rank + 0.5 + 0.8 * (unit(m.seed, 12) - 0.5)) / scattered.size
                else {
                    val knot = floor(unit(m.seed, 16) * knots).toInt()
                    along = (knot + 0.5 + 0.5 * (unit(projectSeed, 40 + knot) - 0.5)) / knots +
                        (gauss(m.seed, 17) * 9) / max(40.0, arc * ring)
                    spread = w.knotSpread; depth = w.knotDepth
                }
                val angle = start + clamp01(along) * arc
                val h = gauss(m.seed, 14) * w.depthPx * depth
                // On the tilted plane a light at r and h is never nearer the first mate on screen than
                // r·cos(tilt) − |h|·sin(tilt), and a warp only opens the tilt; so this radius keeps it `clearPx` out.
                val inner = (w.clearPx + abs(h) * StrictMath.sin(tilt)) / StrictMath.cos(tilt)
                val r = max(inner, min(w.outerPx, ring + gauss(m.seed, 13) * w.spreadPx * grow * spread))
                places[m.key] = Place(r * StrictMath.cos(angle), r * StrictMath.sin(angle), h)
            }
            start += arc + gap
        }
        return places
    }

    /**
     * The web's links among `places`: each linked member to its up to `perCrewmate` nearest same-project neighbours within
     * the reach, a link counted once whichever end chose it, and up to `bridges` faint links between each project and the
     * next round the ring, the nearest pairs within `bridgeReach` reaches.
     */
    fun links(members: List<Member>, places: Map<String, Place>): List<Edge> {
        val l = tuning.links
        val edges = ArrayList<Edge>(); val seen = HashSet<String>()
        // A project with no linked member has no lights to bridge from: the next one round the ring takes its place.
        val groups = projectOrder(members).map { project -> members.filter { it.project == project && it.linked && it.key in places } }
            .filter { it.isNotEmpty() }
        class Near(val d: Double, val a: String, val b: String)
        for (group in groups) {
            for (m in group) {
                val at = places[m.key]!!
                val near = ArrayList<Near>()
                for (other in group) {
                    if (other.key == m.key) continue
                    val d = distance(at, places[other.key]!!)
                    if (d <= l.reachPx) near += Near(d, m.key, other.key)
                }
                near.sortWith(compareBy<Near>({ it.d }, { it.b }))
                for (pick in near.take(l.perCrewmate)) {
                    val key = pick.b
                    val id = if (m.key < key) "${m.key}\n$key" else "$key\n${m.key}"
                    if (!seen.add(id)) continue
                    edges += Edge(m.key, key, false)
                }
            }
        }
        if (!l.betweenProjects || groups.size < 2) return edges
        // Round the ring the last project's arc meets the first's; two projects meet once.
        val pairs = if (groups.size == 2) 1 else groups.size
        for (i in 0 until pairs) {
            val from = groups[i]; val to = groups[(i + 1) % groups.size]
            val near = ArrayList<Near>()
            for (a in from) for (b in to) {
                val d = distance(places[a.key]!!, places[b.key]!!)
                if (d <= l.reachPx * l.bridgeReach) near += Near(d, a.key, b.key)
            }
            near.sortBy { it.d }
            for (pick in near.take(l.bridges)) edges += Edge(pick.a, pick.b, true)
        }
        return edges
    }

    /** A place on the halo's plane turned `turn` rad round the first mate and seen on the tilted plane, z toward the camera. */
    fun project(p: Place, turn: Double, flatten: Double = 0.0): Point3 {
        val w = tuning.web
        // The tunnel warp opens the halo toward face-on, as it does the galaxy.
        val tilt = w.tiltDeg * (PI / 180) * (1 - flatten)
        val ct = StrictMath.cos(turn); val st = StrictMath.sin(turn)
        val n = p.x * ct - p.y * st
        val o = p.x * st + p.y * ct
        val s = o * StrictMath.cos(tilt) - p.h * StrictMath.sin(tilt)
        val g = o * StrictMath.sin(tilt) + p.h * StrictMath.cos(tilt)
        val cn = StrictMath.cos(w.node); val sn = StrictMath.sin(w.node)
        return Point3(n * cn - s * sn, n * sn + s * cn, g)
    }

    /** How far the web has turned `seconds` into its formation's clock, rad: the galaxy's way, slower. */
    fun phase(seconds: Double): Double = -seconds * (PI / 180) * tuning.web.degPerSec

    /**
     * Where the web takes a place that sits at `point` (from its formation's center, on screen) and `depth` today: toward
     * its own light, `k` of the way, the glide turning round the first mate rather than cutting across. `to` and `toDepth`
     * are the light's place on screen and its depth.
     */
    fun blend(point: Pt, depth: Double, to: Pt, toDepth: Double, k: Double): Pair<Pt, Double> {
        if (k <= 0) return point to depth
        if (k >= 1) return to to toDepth
        val a0 = StrictMath.atan2(point.y, point.x)
        var turn = StrictMath.atan2(to.y, to.x) - a0
        while (turn > PI) turn -= TAU
        while (turn < -PI) turn += TAU
        val r0 = hypot(point.x, point.y)
        val r = r0 + (hypot(to.x, to.y) - r0) * k
        val a = a0 + turn * k
        return Pt(r * StrictMath.cos(a), r * StrictMath.sin(a)) to depth + (toDepth - depth) * k
    }

    private class Live(var x: Double, var y: Double, var h: Double, val seed: Long, var working: Boolean, val mark: Boolean)

    /**
     * One formation's crew web: its switch, each member's place easing to its target, its links and their light. Times are
     * seconds. The moment waits for the crewmate over the threshold to land and wires the links up from it; the way back
     * glides with no light; a settled frame shows the web as it will be. Out of reach it holds still, and its clock never
     * borrows the time it could not be seen.
     */
    class Web {
        /** How far the formation has come into the web, 0..1. */
        var blend = 0.0; private set
        private var on = false; private var from = 0.0; private var at = Double.NEGATIVE_INFINITY
        private var wire = false
        /** The crewmate over the threshold, whom the wire-up starts from. */
        private var origin: String? = null
        private var progress = 1.0
        var settled = true; private set
        /** The formation's clock, seconds: what turns the halo and drifts the lights. */
        private var time = 0.0
        private val live = HashMap<String, Live>()
        private var targets: Map<String, Place> = emptyMap()
        private var edges: List<Edge> = emptyList()
        private var layoutKey = ""
        /** The members as the last frame listed them: an unchanged roster skips building and sorting the layout key. */
        private var lastMembers: List<Member> = emptyList()
        /** The light a link's wire-up leaves on its ends, easing out. */
        private val flashes = HashMap<String, Double>()
        /** Each linked member's neighbours along links drawn this frame, for a request's pulses. */
        private val neighbours = HashMap<String, MutableList<String>>()
        private var previous: Double? = null; private var wasReachable = false; private var clock = 0.0

        /** How far the halo has turned this frame. */
        val turn: Double get() = if (settled) phase(0.0) else phase(time)

        /**
         * Advance the switch and the places: `members` are the formation's crew not leaving and its program marks, `count`
         * its crew not leaving, `landed` how many of those have landed, `newest` the crewmate who arrived last, `time` the
         * formation's own clock and `dt` this frame's step.
         */
        fun advance(
            members: List<Member>, count: Int, landed: Int, newest: String?, now: Double, settled: Boolean, dt: Double, time: Double,
            reachable: Boolean = true,
        ) {
            // Out of reach the web holds its last frame, as the galaxy does; the first frame back borrows no time.
            try {
                val previous = previous
                if (previous != null) {
                    if (!reachable) return
                    if (wasReachable) clock += max(0.0, now - previous)
                } else clock = now
                this.settled = settled; this.time = time
                step(count, landed, newest, clock, settled)
                if (!on && blend <= 0) {
                    if (live.isNotEmpty() || edges.isNotEmpty()) {
                        live.clear(); targets = emptyMap(); edges = emptyList(); layoutKey = ""; lastMembers = emptyList(); flashes.clear(); neighbours.clear()
                    }
                    return
                }
                val same = members.size == lastMembers.size && members.indices.all {
                    val a = members[it]; val b = lastMembers[it]
                    a.key == b.key && a.project == b.project && a.linked == b.linked
                }
                if (!same) {
                    lastMembers = members.toList()
                    // The layout follows who is in which project, never the order they are listed in.
                    val key = members.map { "${it.key}\t${it.project}\t${if (it.linked) 1 else 0}" }.sorted().joinToString("\n")
                    if (key != layoutKey) {
                        layoutKey = key; targets = PhoneCrewWeb.places(members); edges = PhoneCrewWeb.links(members, targets)
                    }
                }
                val ease = if (settled) 1.0 else 1 - StrictMath.exp(-dt / (tuning.web.settleMs / 1000))
                val present = HashSet<String>()
                for (m in members) {
                    val target = targets[m.key] ?: continue
                    present += m.key
                    val had = live[m.key]
                    if (had == null) {
                        live[m.key] = Live(target.x, target.y, target.h, seedOf(m.key), m.working, m.key.startsWith("mark:"))
                        continue
                    }
                    had.working = m.working
                    had.x += (target.x - had.x) * ease; had.y += (target.y - had.y) * ease; had.h += (target.h - had.h) * ease
                }
                // One gone leaves the web: its departure flies from where it was drawn.
                live.keys.retainAll(present); flashes.keys.retainAll(present)
                // Falling back plays no light, so a wire-up's last flashes go with it.
                val fade = if (settled || !on) 0.0 else StrictMath.exp(-dt / 0.35)
                val iterator = flashes.entries.iterator()
                while (iterator.hasNext()) {
                    val entry = iterator.next(); val next = entry.value * fade
                    if (next < 0.01) iterator.remove() else entry.setValue(next)
                }
            } finally {
                previous = now; wasReachable = reachable
            }
        }

        /** Advance the switch alone, `now` in seconds (PhoneCrewWebTest drives it directly). */
        fun step(count: Int, landed: Int, newest: String?, now: Double, settled: Boolean) {
            val want = massive(count); val m = tuning.moment
            if (settled) {
                on = want; blend = if (want) 1.0 else 0.0; from = blend; at = Double.NEGATIVE_INFINITY; progress = 1.0; origin = null
                return
            }
            val awaitingLanding = want && !on && !massive(landed)
            if (want != on && !awaitingLanding) {
                on = want; from = blend; at = now
                wire = want && m.style == "wire"
                origin = if (want) newest else null
            }
            val duration = if (on) m.durationMs else m.backMs
            progress = clamp01((now - at) * 1000 / duration)
            val to = if (on) 1.0 else 0.0
            val share = if (on && wire) clamp01(progress / m.foldShare) else progress
            blend = from + (to - from) * share
        }

        private val wiring get() = on && wire && progress < 1

        /** Where `key`'s light sits on the halo's plane this frame, drifting, scene px; null outside the web. */
        fun place(key: String): Place? {
            val live = live[key] ?: return null
            val drift = if (settled) 0.0 else tuning.motion.driftPx * (if (live.mark) 0.5 else 1.0)
            val pace = if (live.working || live.mark) 0.32 else 0.14
            fun wobble(axis: Int) =
                drift * StrictMath.sin(time * pace * (0.6 + unit(live.seed, 23 + axis) * 0.8) + unit(live.seed, 20 + axis) * TAU)
            return Place(live.x + wobble(0), live.y + wobble(1), live.h + wobble(2))
        }

        /** Where `key` sits in the web on screen axes, turned, scene px from the formation's center. */
        fun scene(key: String): Point3? = place(key)?.let { project(it, turn) }

        /** How far `key` has come into the web: the members leave the galaxy a little apart. */
        fun share(key: String): Double {
            val live = live[key]
            if (live == null || blend <= 0) return 0.0
            if (blend >= 1) return 1.0
            return clamp01((blend - 0.25 * unit(live.seed, 31)) / 0.75)
        }

        /** The light a link wiring up has left on `key`. */
        fun flash(key: String): Double = flashes[key] ?: 0.0

        /**
         * The links as this frame draws them: each fades as the drift stretches it past its reach, comes in with the web,
         * and while the moment wires up, lights as the front running out from the newcomer reaches it, flashing its ends.
         */
        fun links(): List<LinkFrame> {
            neighbours.clear()
            if (blend <= 0.02) return emptyList()
            val l = tuning.links; val m = tuning.moment
            val origin = if (wiring) this.origin?.let { scene(it) } else null
            val front = smooth(m.wireFrom, 1.0, progress) * m.wireReachPx
            val arriving = on && progress < 1
            val comeIn = smooth(0.8, 1.0, blend)
            val out = ArrayList<LinkFrame>()
            // Each light is projected once a frame, however many links it ends.
            val projected = HashMap<String, Point3?>()
            fun at(key: String): Point3? = if (projected.containsKey(key)) projected[key] else scene(key).also { projected[key] = it }
            for (edge in edges) {
                val a = at(edge.a) ?: continue; val b = at(edge.b) ?: continue
                val reach = if (edge.bridge) l.reachPx * l.bridgeReach else l.reachPx
                val stretch = 1 - smooth(reach * l.fadeFrom, reach * l.fadeTo, hypot(a.x - b.x, a.y - b.y, a.z - b.z))
                if (stretch <= 0.01) continue
                var light = stretch * comeIn
                if (origin != null) {
                    val mid = hypot((a.x + b.x) / 2 - origin.x, (a.y + b.y) / 2 - origin.y, (a.z + b.z) / 2 - origin.z)
                    light *= smooth(mid - 24, mid + 24, front)
                    if (abs(front - mid) < 20) {
                        flashes[edge.a] = max(flashes[edge.a] ?: 0.0, 0.75)
                        flashes[edge.b] = max(flashes[edge.b] ?: 0.0, 0.75)
                    }
                } else light *= if (arriving) smooth(0.6, 1.0, progress) else blend
                if (light < 0.01) continue
                if (!edge.bridge && stretch > 0.5) {
                    neighbours.getOrPut(edge.a) { ArrayList() } += edge.b
                    neighbours.getOrPut(edge.b) { ArrayList() } += edge.a
                }
                out += LinkFrame(edge.a, edge.b, edge.bridge, light)
            }
            return out
        }

        /**
         * A finished request's light running out along `key`'s links, `since` seconds after it finished, at `strength`:
         * none once it has run its course, while the web is still coming in, or on a settled frame. Read after [links].
         */
        fun pulses(key: String, since: Double, strength: Double): List<Pulse> {
            val motion = tuning.motion
            if (!motion.signals || settled || blend < 0.9) return emptyList()
            if (since < 0 || since * 1000 >= motion.pulseMs || strength <= 0) return emptyList()
            val t = since * 1000 / motion.pulseMs
            return neighbours[key].orEmpty().map { Pulse(key, it, t, strength) }
        }

        /** Every link the web keeps now, for the tests. */
        fun edgeList(): List<Edge> = edges
    }
}
