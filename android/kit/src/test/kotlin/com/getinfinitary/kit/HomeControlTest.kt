package com.getinfinitary.kit

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import java.net.URL
import java.util.concurrent.CopyOnWriteArrayList
import kotlin.concurrent.thread

/** A journey's ask when its connection breaks, as the emulator's network breaks it (INF-17321). */
class HomeControlTest {
    private val home = ServerSocket(0, 50, InetAddress.getByName("127.0.0.1"))
    private val asks = CopyOnWriteArrayList<String>()

    @After fun close() = home.close()

    /** Serves one connection with each of `turns`, in order, once it has read the request's head and its two-byte body. */
    private fun serve(vararg turns: (Socket) -> Unit) = thread(isDaemon = true) {
        for (turn in turns) home.accept().use { socket ->
            val reader = socket.getInputStream().bufferedReader()
            asks += generateSequence { reader.readLine().ifEmpty { null } }.toList().first { it.startsWith("X-Ask: ") }
            repeat(2) { reader.read() }
            turn(socket)
        }
    }

    private fun Socket.say(text: String) = getOutputStream().run { write(text.toByteArray()); flush() }

    private fun ask(budgetMs: Int = 10_000) =
        HomeControl.ask(URL("http://127.0.0.1:${home.localPort}/token/scene-drift-card"), "POST", "{}", budgetMs)

    @Test fun anAskWhoseConnectionBreaksGoesAgainUnderItsNameUntilAnswered() {
        val answer = "HTTP/1.1 200 OK\r\nContent-Length: 17\r\n\r\n{\"title\":\"Tíde\"}"
        serve(
            { },
            { it.setSoLinger(true, 0) },
            { it.say(answer.dropLast(4)) },
            { it.say(answer) },
        )
        val answered = ask()
        assertEquals(200, answered.status)
        assertEquals("{\"title\":\"Tíde\"}", answered.body)
        assertEquals(4, asks.size)
        assertEquals("Every ask carries one name", 1, asks.toSet().size)
    }

    @Test fun aRefusalIsAnAnswer() {
        serve({ it.say("HTTP/1.1 500 Internal Server Error\r\nContent-Length: 13\r\n\r\n{\"error\":\"x\"}") })
        val answered = ask()
        assertEquals(500, answered.status)
        assertEquals("{\"error\":\"x\"}", answered.body)
        assertEquals(1, asks.size)
    }

    @Test fun anAskNeverAnsweredNamesItsControlAndTheLastBreak() {
        home.close()
        val failure = assertThrows(IOException::class.java) { ask(budgetMs = 600) }
        assertTrue("${failure.message}", failure.message!!.startsWith("scene-drift-card got no answer"))
        assertTrue("${failure.cause}", failure.cause is IOException)
    }
}
