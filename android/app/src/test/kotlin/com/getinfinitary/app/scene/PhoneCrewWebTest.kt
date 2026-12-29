package com.getinfinitary.app.scene

import com.getinfinitary.app.PhonePalette
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.numeric
import com.getinfinitary.kit.text
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * INF-16390's approved plan: past 96 crew in one formation the large fleet's galaxy gives way to the crew web, each
 * crewmate a point of light in a slowly turning halo, placed by project and linked to its nearest same-project
 * neighbours, on the phone as on the desktop. The desktop's own readings (scripts/generate-phone-scene.ts,
 * crewWebReadings) are read back through the phone's twin, PhoneCrewWeb.
 */
class PhoneCrewWebTest {
    init { SceneFixtures.install() }

    private val readings = SceneFixtures.readings("PhoneCrewWeb")

    /** INF-16390's approved plan: every crewmate's light is seeded by its id, with JavaScript's 32-bit integer arithmetic. */
    @Test
    fun seedsAreTheDesktops() {
        val seeds = readings["seeds"].list
        assertFalse(seeds.isEmpty())
        for (row in seeds) {
            val key = row.list[0].text!!; val seed = row.list[1].numeric!!.toLong()
            assertEquals(key, seed, PhoneCrewWeb.seedOf(key))
            assertEquals("$key unit 11", row.list[2].numeric!!, PhoneCrewWeb.unit(seed, 11), 1e-6)
            assertEquals("$key unit 15", row.list[3].numeric!!, PhoneCrewWeb.unit(seed, 15), 1e-6)
            assertEquals("$key gauss 13", row.list[4].numeric!!, PhoneCrewWeb.gauss(seed, 13), 1e-6)
            assertEquals("$key gauss 17", row.list[5].numeric!!, PhoneCrewWeb.gauss(seed, 17), 1e-6)
        }
    }

    /** INF-16390's approved plan: each project an arc of the ring, half its crew in knots, the links the desktop's, in its order. */
    @Test
    fun placesAndLinksAreTheDesktops() {
        val layouts = readings["layouts"].list
        assertEquals(3, layouts.size)
        for (layout in layouts) {
            val members = layout["members"].list.map {
                PhoneCrewWeb.Member(it.list[0].text!!, it.list[1].text!!, it.list[2].numeric!! == 1.0)
            }
            val places = PhoneCrewWeb.places(members)
            val desk = layout["places"] as JsonObject
            assertEquals("${members.size} members' places", desk.size, places.size)
            for ((key, at) in desk) {
                val place = places[key] ?: error("no place for $key among ${members.size}")
                val xyh = at.list.map { it.numeric!! }
                assertEquals("$key x of ${members.size}", xyh[0], place.x, 1e-4)
                assertEquals("$key y of ${members.size}", xyh[1], place.y, 1e-4)
                assertEquals("$key h of ${members.size}", xyh[2], place.h, 1e-4)
            }
            val links = PhoneCrewWeb.links(members, places).map { listOf(it.a, it.b, if (it.bridge) "bridge" else "mesh") }
            val want = layout["links"].list.map { row -> row.list.map { it.text!! } }
            assertFalse(want.isEmpty())
            assertEquals("${members.size} members' links", want, links)
        }
    }

    /** INF-16390's approved plan: the halo turns round the first mate on the galaxy's 40 degree tilt, and a warp opens it face-on. */
    @Test
    fun projectionIsTheDesktops() {
        val rows = readings["projection"].list
        assertFalse(rows.isEmpty())
        for (row in rows) {
            val r = row.list.map { it.numeric!! }
            val p = PhoneCrewWeb.project(PhoneCrewWeb.Place(r[0], r[1], r[2]), r[3], r[4])
            assertEquals("$r x", r[5], p.x, 1e-4)
            assertEquals("$r y", r[6], p.y, 1e-4)
            assertEquals("$r z", r[7], p.z, 1e-4)
        }
    }

    /**
     * INF-16390's approved plan: the wire-up waits for the crewmate over 96 to land, folds the solids by 55% of 1.8 s, and
     * falling back glides 0.6 s.
     */
    @Test
    fun switchIsTheDesktops() {
        val web = PhoneCrewWeb.Web()
        web.step(96, 96, null, 0.0, true)
        val rows = readings["switching"].list
        assertFalse(rows.isEmpty())
        for (row in rows) {
            val r = row.list.map { it.numeric!! }
            web.step(r[0].toInt(), r[1].toInt(), null, r[2] / 1000, false)
            assertEquals("blend at ${r[2]} ms", r[3], web.blend, 1e-4)
        }
    }

    /** INF-16390's approved plan: at 96 working crew the home stage has no web; at 97 it is wholly in it, with the desktop's links. */
    @Test
    fun homeTakesTheWebPast96() {
        val home = readings["home"] as JsonObject
        for (count in listOf(96, 97)) {
            val want = home[count.toString()]!!
            val tasks = (0 until count).map { i -> SceneBoards.task("crew-$i", project = "", createdAt = i.toDouble()) }
            val roster = PhoneSceneRoster(SceneBoards.board(1, tasks), emptyList(), "Mac", true, 1)
            val frame = PhoneSceneMotion().frame(roster, 0.0, true)
            val webs = frame.webs.filter { it.group == "home" }
            if (want["web"].numeric!! == 0.0) {
                assertTrue("$count crew draw no web", webs.isEmpty())
                assertTrue("$count crew draw no lights", frame.glyphs.all { it.web == 0.0 })
            } else {
                assertEquals("$count crew", 1, webs.size)
                assertEquals("$count crew's web", want["web"].numeric!!, webs[0].blend, 1e-4)
                assertEquals("$count crew's links", want["links"].numeric!!.toInt(), webs[0].links.size)
                assertTrue("$count crew draw lights", frame.glyphs.all { it.web == 1.0 })
            }
        }
    }

    /** A settled idle light of a 97-crew home web, as the scene draws it. */
    private fun webLight(): SceneGlyph {
        val tasks = (0 until 97).map { i -> SceneBoards.task("crew-$i", project = "", createdAt = i.toDouble()) }
        val roster = PhoneSceneRoster(SceneBoards.board(1, tasks), emptyList(), "Mac", true, 1)
        return PhoneSceneMotion().frame(roster, 0.0, true).glyphs.first().copy().also {
            assertEquals(1.0, it.web, 0.0)
            it.work = 0.0; it.flicker = 0.0; it.flash = 0.0; it.webFlash = 0.0
        }
    }

    /** Every float the pen records for one web light on the dark theme. */
    private fun recorded(glyph: SceneGlyph): List<Float> {
        val batch = PenBatch()
        batch.reset(280, 280, 1.0)
        val palette = CharacterPainter.Palette.of(PhonePalette.Dark, dark = true)
        PhoneCrewWebPainter.crewmate(ScenePen(batch), glyph, 0.0, true, palette, false) { _, _ -> }
        val out = ArrayList<Float>()
        for (index in 0 until batch.targetCount) {
            val target = batch.target(index)
            out += target.count.toFloat()
            for (i in 0 until target.count * PenBatch.FLOATS) out += target.data[i]
        }
        return out
    }

    /** INF-16390's approved plan keeps fixed stars as they are: a pinned crewmate past 96 draws its own solid, glint and all. */
    @Test
    fun aFixedStarKeepsItsSolidInTheWeb() {
        val star = webLight().also { it.star = 1.0 }
        val solids = ArrayList<SceneGlyph>()
        val batch = PenBatch()
        batch.reset(280, 280, 1.0)
        val palette = CharacterPainter.Palette.of(PhonePalette.Dark, dark = true)
        PhoneCrewWebPainter.crewmate(ScenePen(batch), star, 0.0, true, palette, false) { solid, _ -> solids += solid }
        assertEquals("the star draws one solid", 1, solids.size)
        assertEquals("its solid is drawn outside the web, where the glint lives", 0.0, solids[0].web, 0.0)
        assertEquals("its solid keeps the star", 1.0, solids[0].star, 0.0)
        assertEquals("it adds no light of its own", 0, batch.target(0).count)
    }

    /** As the desktop and the iPhone: a light on a computer out of reach keeps 0.45 of its light, as its solid does. */
    @Test
    fun anUnreachableComputersLightIsDimmed() {
        val unreachable = webLight().also { it.unknown = true }
        val dimmed = webLight().also { it.alpha = 0.45 }
        assertEquals(recorded(dimmed), recorded(unreachable))
    }
}
