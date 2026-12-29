package com.getinfinitary.kit

import kotlinx.serialization.json.JsonElement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

/**
 * A call's turns as this phone draws them. The captain's ask, from the approved plan's ten rules
 * (docs/live-voice/the-words.md): one bubble and one line for each exchange, partial words in sight, the voice's words in
 * step with its sound. The first mate's computer's own turns and the window's own drawing of them are recorded by
 * `scripts/generate-phone-call-turns.ts`. The iPhone's `PhoneCallTurnsTests`, on the same recording.
 */
class PhoneCallTurnsTest {
    @Before fun words() = EnglishWords.use()

    private val reading = iosFixture("PhoneCallTurns.generated.json")

    private fun ids(value: JsonElement?) = value.list.map { it["id"].text }

    // Formal verification, bounded (the plan's rules 1, 3, 5, 8 and 9): after every order of up to three of a call's steps,
    // and of two after each start that makes them hard, the phone draws each exchange as one round that keeps its key and
    // place, every recorded message in one round, and the same words, line and strip as the window.
    @Test fun drawsEveryOrderOfACallAsTheWindowDoes() {
        val sent = reading["turns"].list.map { PhoneCallTurn.read(it)!! }
        val records = reading["records"].list.map { it.list.map(PhoneConversationRound::read) }
        val drawings = reading["drawings"].list
        val nodes = reading["orders"].list.map { it.list }
        assertTrue(nodes.size > 1_100)
        val live = mutableListOf<List<PhoneDrawnTurn>>()
        val keys = mutableListOf<List<String>>()
        for (node in nodes) {
            val parent = node[0].whole!!
            val step = node[1].text
            val at = generateSequence(node) { one -> one[0].whole!!.takeIf { it >= 0 }?.let(nodes::get) }.map { it[1].text }.toList().reversed().joinToString(" > ")
            val record = records[node[3].whole!!]
            var turns = if (parent < 0) emptyList() else live[parent]
            for (one in node[2].list) turns = PhoneCallTurns.taken(turns, sent[one.list[0].whole!!], recorded = one.list[1].numeric!!, at = 0.0)
            if (step == "recorded") turns = PhoneCallTurns.afterRecord(turns, recorded = record.maxOfOrNull { it.at } ?: 0.0)
            live += turns

            val shown = PhoneConversation.shown(record, turns).asReversed()
            val window = drawings[node[4].whole!!]
            keys += shown.map { it.id }
            assertEquals("$at: the rounds", ids(window["rounds"]), shown.map { it.id })
            assertEquals("$at: each key once", shown.size, shown.map { it.id }.toSet().size)
            assertEquals("$at: each message once", record.map { it.id }.sorted(), shown.flatMap { it.parts }.map { it.id }.sorted())
            if (step == "recorded" && parent >= 0 && record.first().callTurn != null) assertEquals("$at: a recorded request moves no row", keys[parent], keys.last())
            for ((one, expected) in shown.zip(window["rounds"].list)) {
                if (!one.isTurn) continue
                assertEquals("$at: ${one.id}'s messages", expected["parts"].list.map { it.text }, one.parts.map { it.id })
                val drawn = expected["live"].takeUnless { it.isNull }
                val words = one.live?.let { PhoneCallTurns.words(it.turn) }
                assertEquals("$at: ${one.id}'s words", drawn?.let { said -> said["parts"].list.map { PhoneTurnPart(it["text"].text!!, it["dim"].flag) } }, words?.parts)
                assertEquals("$at: ${one.id}'s words arriving", drawn?.let { it["arriving"].flag }, words?.arriving)
                val line = drawn["line"]
                assertEquals("$at: ${one.id}'s line", when (line["kind"].text) {
                    "answer" -> PhoneTurnLine.Answer(line["text"].text!!)
                    "working" -> PhoneTurnLine.Working
                    "voice" -> PhoneTurnLine.Said(line["text"].text!!, line["arriving"].flag)
                    else -> null
                }, one.live?.let(PhoneCallTurns::line))
            }
            assertEquals("$at: the strip", window["strip"].list.map { it["id"].text to it["press"].text },
                PhoneConversation.strip(record, turns).asReversed().map { it.id to it.press?.id })
        }
    }

    // Rule 6: the voice's words appear in step with the phone's playback, as the window paces them.
    @Test fun pacesTheVoicesWordsAsTheWindowDoes() {
        for (one in reading["heard"].list) {
            val voice = PhoneCallTurn.Voice("v", one["voice"]["text"].text!!, PhoneCallTurn.Voice.End.entries.firstOrNull { it.raw == one["voice"]["ended"].text })
            val played = PhoneCallPlayed(one["played"]["seconds"].numeric!!, one["played"]["queued"].numeric!!)
            assertEquals("$voice at $played", one["says"].text, PhoneCallTurns.heard(voice, played, before = ""))
        }
    }

    // Formal verification, bounded (rule 6): over every split of a reply's sound into up to three pieces of four lengths,
    // each coming none, half a second or two seconds before the last ran out, and uncut or cut a quarter second in or a
    // third or two thirds of the sound after that, the line shows whole words, none before a sound, that only grow, stop
    // at the last word played on a cut and end whole on the last of the sound.
    @Test fun theVoicesWordsOnlyGrowAndStopWhereTheCaptainCutsIn() {
        val lengths = listOf(500L, 1_000L, 2_000L, 4_000L)
        val splits = lengths.map { listOf(it) } + lengths.flatMap { a -> lengths.map { listOf(a, it) } } +
            lengths.flatMap { a -> lengths.flatMap { b -> lengths.map { listOf(a, b, it) } } }
        for (text in listOf("All calm here. Three tasks are running, and two wait on you.", "すべて順調です。三つの作業が進んでいます。")) {
            val whole = PhoneCallTurns.wordEnds(text).map { text.substring(0, it) }.toSet() + "" + text
            for (split in splits) for (ahead in listOf(0L, 500L, 2_000L)) {
                val total = split.sum()
                for (cutAt in listOf(null, 250L, 250 + total / 3, 250 + total * 2 / 3)) {
                    val playback = PhoneCallPlayback()
                    val waiting = ArrayDeque(split)
                    var queued = 0L
                    var shown = ""
                    var atCut: String? = null
                    for (now in 0..total + 500 step 250) {
                        while (atCut == null && waiting.isNotEmpty() && (queued == 0L || queued - ahead <= now)) {
                            val piece = waiting.removeFirst()
                            playback.play(ByteArray((piece * 24 * 2).toInt()), "v", now)
                            queued += piece
                        }
                        val last = shown
                        shown = PhoneCallTurns.heard(PhoneCallTurn.Voice("v", text), playback.played("v", now), last)
                        val at = "$split ahead $ahead cut $cutAt at $now: \"$last\" then \"$shown\""
                        assertTrue("$at: whole words", shown in whole)
                        assertTrue("$at: only grows", shown.startsWith(last))
                        if (now == 0L) assertEquals("$at: nothing before a sound", "", shown)
                        atCut?.let { assertEquals("$at: nothing after a cut", it, shown) }
                        if (cutAt != null && atCut == null && now >= cutAt) { playback.cut(now); atCut = shown }
                    }
                    val ended = if (cutAt == null) PhoneCallTurn.Voice.End.Done else PhoneCallTurn.Voice.End.Cut
                    assertEquals("$split ahead $ahead cut $cutAt: its end", atCut ?: text,
                        PhoneCallTurns.heard(PhoneCallTurn.Voice("v", text, ended), playback.played("v", total + 1_000), shown))
                }
            }
        }
    }

    // The plan's rule 5 with a message taken back (docs/task-capture.md): a request the captain took back says nothing beside
    // one that stands.
    @Test fun aRequestTakenBackSaysNothingBesideOneThatStands() {
        fun round(id: String, you: String, back: Boolean) = PhoneConversationRound.read(PhoneJson.parse(
            """{"id":"$id","at":${if (id == "a") 100 else 200},"kind":"message","you":"$you","reply":null,"callTurn":"c.1","spoken":true${if (back) ""","takenBack":true""" else ""}}""",
        ))
        val turn = PhoneCallTurn("c.1", requests = listOf(
            PhoneCallTurn.Request("1", text = "Start the footer fix", open = false), PhoneCallTurn.Request("2", text = "and tell me when", open = true),
        ), working = true)
        val live = PhoneDrawnTurn(turn, after = 0.0, openedAt = 0.0, heard = true)
        val both = PhoneConversation.strip(listOf(round("b", "and tell me when", back = true), round("a", "Start the footer fix", back = false)), listOf(live)).single()
        assertEquals("call:c.1", both.id)
        assertEquals("Start the footer fix", both.words?.text)
        assertEquals("Start the footer fix", both.round?.you)
        assertEquals(false, both.live?.turn?.working)
        val none = PhoneConversation.strip(listOf(round("b", "and tell me when", back = true), round("a", "Start the footer fix", back = true)), emptyList()).single()
        assertEquals(true, none.round?.takenBack)
        assertEquals("and tell me when", none.round?.you)
    }

    // The captain's full-screen cards (docs/android/reading-nearly-full-screen.md): beside a card the last turn waits for the
    // box's focus, and only the exchange of a call that is on stays, a card answered by hand since or not.
    @Test fun besideACardOnlyALiveCallsExchangeStays() {
        fun typed(id: String, at: Int) = PhoneConversationRound.read(PhoneJson.parse("""{"id":"$id","at":$at,"kind":"message","you":"Start the footer fix","reply":null}"""))
        val pressed = PhoneConversationRound.read(PhoneJson.parse(
            """{"id":"p","at":300,"kind":"choice","label":"Merge","card":{"id":"card","title":"Merge the footer fix?","presentation":"decision","taskKey":null,"open":true}}""",
        ))
        val live = PhoneDrawnTurn(PhoneCallTurn("c.1", words = listOf(PhoneCallTurn.Word("1", "Show me the next", settled = false, sent = false))),
            after = 200.0, openedAt = 200.0, heard = true)
        fun beside(rounds: List<PhoneConversationRound>, turns: List<PhoneDrawnTurn>, onCall: Boolean = true) =
            PhoneConversation.besideCard(rounds, turns, onCall).map { it.id }
        val before = typed("t", 100)
        assertEquals(listOf("call:c.1"), beside(listOf(before), listOf(live)))
        assertEquals(listOf("call:c.1"), beside(listOf(pressed, before), listOf(live)))
        assertEquals(emptyList<String>(), beside(listOf(typed("n", 400), pressed, before), listOf(live)))
        assertEquals(emptyList<String>(), beside(listOf(before), listOf(live), onCall = false))
        assertEquals(emptyList<String>(), beside(listOf(before), emptyList()))
    }

    // Rule 10: "Screen readers hear a turn's words once, when they settle."
    @Test fun aScreenReaderHearsALineOnceAndThenOnlyWhatIsNew() {
        val readOut = PhoneTurnReadOut()
        assertEquals("Start the fix", readOut.unread("you", "Start the fix"))
        assertNull(readOut.unread("you", "Start the fix"))
        assertEquals("Started.", readOut.unread("mate", "Started."))
        assertEquals("and tell me", readOut.unread("you", "Start the fix and tell me"))
    }
}
