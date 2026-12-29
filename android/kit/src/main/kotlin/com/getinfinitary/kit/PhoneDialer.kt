package com.getinfinitary.kit

import kotlinx.coroutines.delay

/** Opens one connection to the computer at an address; a test's stand-in answers on the JVM. */
fun interface PhoneDialer {
    suspend fun open(address: String): PhoneSocket

    /** Opens one through the phone's own Tailscale device; a dialer that cannot has nothing there. */
    suspend fun open(address: String, tailscale: PhoneTailscaleProxy): PhoneSocket = throw PhoneError.Unavailable

    /** One pinned handshake to a computer holding `pin`, directly or through the phone's Tailscale device (`PhoneMoveReach`). */
    suspend fun reach(address: String, pin: String, tailscale: PhoneTailscaleProxy?, millis: Int): PhoneMoveReach.Why? = PhoneMoveReach.Why.NoAnswer
}

/** Whether a dial round may reach the computer through the phone's own Tailscale device, and its proxy then. */
interface PhoneTailscaleRoute {
    val enabled: Boolean

    /** Waits out the direct dials' lead: the round asks for the device's proxy once this returns. */
    suspend fun lead() = delay(PhoneTailscaleRoutePolicy.TAILSCALE_LEAD_MS)

    /** The device's proxy, waiting up to `waitMs` for a device still starting; nothing while it is off or not running. */
    suspend fun proxy(waitMs: Long): PhoneTailscaleProxy?
}

/** The dialer of a joined computer: a pinned transport per attempt, closed with the socket it opened. */
class PinnedDialer(private val pin: () -> String, private val phone: PhoneIdentity) : PhoneDialer {
    override suspend fun open(address: String): PhoneSocket = through(address, null)

    override suspend fun open(address: String, tailscale: PhoneTailscaleProxy): PhoneSocket = through(address, tailscale)

    override suspend fun reach(address: String, pin: String, tailscale: PhoneTailscaleProxy?, millis: Int): PhoneMoveReach.Why? {
        val transport = PinnedTransport(pin, phone, PinnedTransport.Purpose.Connection, tailscale = tailscale)
        return try { transport.dial(address, millis) } finally { transport.close() }
    }

    private suspend fun through(address: String, tailscale: PhoneTailscaleProxy?): PhoneSocket {
        val transport = PinnedTransport(pin(), phone, PinnedTransport.Purpose.Connection, tailscale = tailscale)
        return try {
            ClosingSocket(transport.socket(address), transport)
        } catch (error: Throwable) {
            transport.close()
            if (transport.pinRejected) throw PhoneError.WrongMac
            throw error
        }
    }

    private class ClosingSocket(private val inner: PhoneSocket, private val transport: PinnedTransport) : PhoneSocket by inner {
        override fun cancel(code: Int) { inner.cancel(code); transport.close() }
    }
}
