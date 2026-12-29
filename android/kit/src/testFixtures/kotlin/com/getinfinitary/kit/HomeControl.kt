package com.getinfinitary.kit

import java.io.IOException
import java.net.Socket
import java.net.URL
import java.util.UUID

/**
 * Asks a test home, or the runner's emulator control, for one of its controls. The emulator's network can drop under an
 * ask (INF-17321), which ends the connection with a reset, no answer or part of one. The ask then goes again under the
 * same name, and `controlListener` (tests/helpers/phoneControlBody.ts) answers a name it has run from that run, so a
 * control runs once however often its answer is lost.
 */
object HomeControl {
    class Answer(val status: Int, val body: String)

    private const val AGAIN_MS = 250L

    fun ask(target: URL, method: String, body: String, budgetMs: Int): Answer {
        val name = UUID.randomUUID().toString()
        val deadline = System.nanoTime() + budgetMs * 1_000_000L
        while (true) {
            val leftMs = ((deadline - System.nanoTime()) / 1_000_000).toInt().coerceAtLeast(1)
            try {
                return askOnce(target, method, body, name, leftMs)
            } catch (lost: IOException) {
                if (deadline - System.nanoTime() <= AGAIN_MS * 1_000_000) {
                    throw IOException("${target.path.substringAfterLast('/')} got no answer in $budgetMs ms", lost)
                }
            }
            Thread.sleep(AGAIN_MS)
        }
    }

    // A plain socket: the app's network policy, which a journey's process shares, refuses cleartext HTTP to 127.0.0.1.
    private fun askOnce(target: URL, method: String, body: String, name: String, timeoutMs: Int): Answer =
        Socket(target.host, target.port).use { socket ->
            socket.soTimeout = timeoutMs
            val payload = body.toByteArray()
            val request = "$method ${target.path} HTTP/1.1\r\nHost: ${target.host}:${target.port}\r\nConnection: close\r\n" +
                "X-Ask: $name\r\nContent-Type: application/json\r\nContent-Length: ${payload.size}\r\n\r\n"
            socket.getOutputStream().apply { write(request.toByteArray() + payload); flush() }
            val raw = socket.getInputStream().readBytes()
            // One character for each byte, so an index into the text is one into the bytes.
            val text = raw.toString(Charsets.ISO_8859_1)
            val split = text.indexOf("\r\n\r\n")
            if (split < 0) throw IOException("The connection ended after ${raw.size} bytes, before an answer")
            val head = text.substring(0, split).lines()
            val length = head.first { it.startsWith("Content-Length:", ignoreCase = true) }.substringAfter(':').trim().toInt()
            val said = raw.copyOfRange(split + 4, raw.size)
            if (said.size < length) throw IOException("The connection ended after ${said.size} of the answer's $length bytes")
            Answer(head.first().split(" ")[1].toInt(), said.toString(Charsets.UTF_8))
        }
}
