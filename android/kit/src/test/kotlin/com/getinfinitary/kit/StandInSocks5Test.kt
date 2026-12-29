package com.getinfinitary.kit

import java.net.InetAddress
import java.net.ServerSocket
import java.net.Socket
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * The stand-in device's record of what it carries, which `TailscaleJourney` reads to check that a link that also
 * answers directly keeps nothing connected through the device: a direct dial slower than the device's turn on a loaded
 * hosted emulator also dials through the device, and the phone then closes that connection (job 158476940176, where
 * counting every connection failed the journey with the direct connection in use).
 */
class StandInSocks5Test {
    private val computer = ServerSocket(0, 50, InetAddress.getByAddress(byteArrayOf(127, 0, 0, 1)))
    private val socks = StandInSocks5("start-password") { asked -> if (asked == "100.64.0.99:$PORT") computer.localPort else null }
    private val accepted = mutableListOf<Socket>()

    @After fun close() {
        socks.close()
        accepted.forEach(Socket::close)
        computer.close()
    }

    private fun dial(): Socket {
        val phone = PhoneSocks5Sockets(socks.proxy).createSocket("100.64.0.99", PORT)
        accepted += computer.accept()
        return phone
    }

    private fun heldAfter(count: Int, held: List<String>): List<String> {
        val deadline = System.currentTimeMillis() + 5_000
        while (socks.heldAfter(count) != held && System.currentTimeMillis() < deadline) Thread.sleep(20)
        return socks.heldAfter(count)
    }

    @Test fun aConnectionThePhoneClosedNoLongerCountsAsHeldThroughTheDevice() {
        val first = dial()
        assertEquals(listOf("100.64.0.99:$PORT"), heldAfter(0, listOf("100.64.0.99:$PORT")))
        first.close()
        assertEquals(emptyList<String>(), heldAfter(0, emptyList()))
        assertEquals(1, socks.forwarded)
    }

    @Test fun onlyConnectionsAfterTheCountAreRead() {
        dial().use {
            dial().close()
            assertEquals(emptyList<String>(), heldAfter(1, emptyList()))
            assertEquals(listOf("100.64.0.99:$PORT"), heldAfter(0, listOf("100.64.0.99:$PORT")))
            assertEquals(2, socks.forwarded)
        }
    }

    private companion object {
        const val PORT = 47623
    }
}
