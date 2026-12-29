package com.getinfinitary.kit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * A merge card's status line as the card its second host draws (`PhoneCard.factsStrip`), as the iPhone's: the line its
 * body's page split off, with none of the card's choices or change marks, so the strip offers nothing to press and marks
 * nothing new.
 */
class PhoneCardFactsStripTest {
    @Test fun drawsOnlyTheLineWithNoChoicesOrMarks() {
        val merge = PhoneCard.read(PhoneJson.obj(
            "id" to JsonPrimitive("card-merge"), "author" to JsonPrimitive("crewmate"), "title" to JsonPrimitive("Merge the fix"),
            "body" to JsonPrimitive("<p>Why</p><div data-inf-settle-facts>Checks passed</div>"),
            "actions" to JsonArray(listOf(PhoneJson.obj("id" to JsonPrimitive("merge"), "label" to JsonPrimitive("Merge")))),
            "changes" to PhoneJson.obj("at" to JsonPrimitive(2), "marks" to JsonArray(listOf(JsonPrimitive(3)))),
            "risk" to PhoneJson.obj("blast" to JsonPrimitive("low")),
        ))
        val line = "<div data-inf-settle-facts>Checks passed · Review passed</div>"
        val strip = merge.factsStrip(line)
        assertEquals(line, strip.body)
        assertTrue(strip.actions.isEmpty())
        assertEquals(JsonNull, strip.value["changes"])
        assertEquals("card-merge", strip.id)
        assertEquals("Merge the fix", strip.title)
        // The card it came from is left as it was.
        assertEquals(1, merge.actions.size)
    }
}
