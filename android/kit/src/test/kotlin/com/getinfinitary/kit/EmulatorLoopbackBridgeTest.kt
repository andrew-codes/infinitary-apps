package com.getinfinitary.kit

import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import kotlin.concurrent.thread

/**
 * The bridge that carries the emulator's loopback ports to the test home over the emulator's network instead of
 * `adb reverse`, so a journey keeps reaching its home through an adb drop (INF-16480's answer, "let journeys run through
 * a drop"). The computer here listens at `::1`, standing in for the emulator's 10.0.2.2, so the bridge can listen at
 * 127.0.0.1 on the same port numbers, as it does on the emulator.
 */
class EmulatorLoopbackBridgeTest {
    private val computer: InetAddress = InetAddress.getByName("::1")
    private val bridge = EmulatorLoopbackBridge("::1")
    private val servers = CopyOnWriteArrayList<ServerSocket>()

    @After fun close() {
        bridge.close()
        servers.forEach { it.close() }
    }

    private fun listen(): ServerSocket = ServerSocket().apply { bind(InetSocketAddress(computer, 0)); servers.add(this) }

    private fun phone(port: Int) = Socket("127.0.0.1", port).apply { soTimeout = 10_000 }

    @Test fun aPhoneConnectionReachesTheComputerBothWays() {
        val home = listen()
        val at = bridge.carry(home.localPort, 0)
        val answered = thread {
            home.accept().use { socket ->
                val asked = socket.getInputStream().readBytes().decodeToString()
                socket.getOutputStream().write("heard $asked".toByteArray())
            }
        }
        phone(at).use { socket ->
            socket.getOutputStream().write("hello".toByteArray())
            socket.shutdownOutput()
            assertEquals("heard hello", socket.getInputStream().readBytes().decodeToString())
        }
        answered.join(10_000)
    }

    /** The relay's drop control closes the computer's side of each pair; the phone's side must end with it. */
    @Test fun theComputerClosingEndsThePhonesSide() {
        val home = listen()
        val at = bridge.carry(home.localPort, 0)
        thread { home.accept().close() }
        phone(at).use { socket -> assertEquals(-1, socket.getInputStream().read()) }
    }

    @Test fun aDialTheComputerRefusesClosesThePhonesSide() {
        val refusing = listen().also { it.close() }.localPort
        val at = bridge.carry(refusing, 0)
        phone(at).use { socket -> assertEquals(-1, socket.getInputStream().read()) }
    }

    /**
     * The move-reach home lists each port it opens mid-journey in `reach-listens` (tests/helpers/phoneMoveReach.ts) and
     * lets the phone dial it once told `reach-forwarded-<port>`.
     */
    @Test fun aPortTheHomeListsMidJourneyIsCarriedAndTheHomeTold() {
        val opened = listen()
        val told = AtomicInteger()
        val control = listen()
        thread {
            while (!control.isClosed) {
                val socket = runCatching { control.accept() }.getOrNull() ?: return@thread
                socket.use {
                    val head = it.getInputStream().bufferedReader().readLine() ?: return@use
                    val body = when {
                        head.startsWith("GET /token/reach-listens ") -> """{"listens":["127.0.0.1:${opened.localPort}"]}"""
                        head.startsWith("POST /token/reach-forwarded-${opened.localPort} ") -> {
                            told.incrementAndGet()
                            """{"forwarded":[${opened.localPort}]}"""
                        }
                        else -> null
                    }
                    val answer = if (body == null) "HTTP/1.1 404 Not Found\r\n\r\n" else "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n$body"
                    it.getOutputStream().write(answer.toByteArray())
                }
            }
        }
        bridge.follow("http://127.0.0.1:${control.localPort}/token", "reach-listens")
        val deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10)
        while (told.get() == 0 && System.nanoTime() < deadline) Thread.sleep(50)
        assertEquals("The home is told once", 1, told.get())
        thread { opened.accept().use { it.getOutputStream().write("reached".toByteArray()) } }
        phone(opened.localPort).use { socket ->
            assertEquals("reached", socket.getInputStream().readBytes().decodeToString())
        }
    }

    @Test fun readsTheListedPortsOfEachAnswerShape() {
        assertEquals(listOf(52311, 52312), EmulatorLoopbackBridge.listedPorts("""{"listens":["127.0.0.1:52311","localhost:52312"]}"""))
        assertTrue(EmulatorLoopbackBridge.listedPorts("""{"listens":[]}""").isEmpty())
        assertTrue(EmulatorLoopbackBridge.listedPorts("""{"running":false}""").isEmpty())
    }
}
