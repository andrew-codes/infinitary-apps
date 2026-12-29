package com.getinfinitary.kit

import com.getinfinitary.kit.PhoneSession.Companion.DIAL_LIMIT_MS
import com.getinfinitary.kit.PhoneSession.Companion.PRIVATE_LEAD_MS
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.channels.Channel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The dial rounds of [PhoneSession], which builds one and is its only caller, as the iPhone's `ReadOnlySession+Dial`.
 * Used on the session's one thread.
 */
internal class PhoneSessionDial(
    private val dialer: PhoneDialer,
    private val scope: CoroutineScope,
    private val sampleHome: PhoneSampleHome?,
    private val tailscale: PhoneTailscaleRoute?,
    private val alive: (Int) -> Boolean,
    private val recordDialFailure: (Int?) -> Boolean,
) {
    /**
     * One round: the private network's addresses dial at once, the rest `PRIVATE_LEAD_MS` later, and with Tailscale in
     * this app on, the computer's Tailscale addresses through the device `TAILSCALE_LEAD_MS` later, all within
     * `DIAL_LIMIT_MS`; the first to open wins and the others are closed. Two refusals in a row as a phone it no longer
     * lists (401) mean this phone was removed.
     */
    suspend fun dial(addresses: List<String>, current: Int): Dialed? {
        sampleHome?.let { return Dialed(it.address, it.connect(), overTailscale = false) }
        val route = tailscale?.takeIf { it.enabled }
        val tailnet = if (route == null) emptyList() else PhoneTailscaleRoutePolicy.tailscaleAddresses(addresses)
        if (addresses.isEmpty()) return null
        val outcome = Channel<Pair<Dialed?, Throwable?>>(Channel.UNLIMITED)
        fun deliver(address: String, through: Boolean, result: Result<PhoneSocket>) {
            val sent = outcome.trySend(result.fold({ Dialed(address, it, through) to null }, { null to it }))
            // The limit may close the channel while this dial was still opening: a socket nobody can receive is closed.
            if (sent.isFailure) result.getOrNull()?.cancel(1001)
        }
        val attempts = addresses.map { address ->
            scope.launch {
                if (!PhoneAddresses.isPrivate(address) && addresses.any(PhoneAddresses::isPrivate)) delay(PRIVATE_LEAD_MS)
                deliver(address, false, runCatching { dialer.open(address) })
            }
        } + if (route == null || tailnet.isEmpty()) emptyList() else listOf(scope.launch {
            route.lead()
            val proxy = route.proxy(DIAL_LIMIT_MS - PhoneTailscaleRoutePolicy.TAILSCALE_LEAD_MS)
            if (proxy == null) { tailnet.forEach { deliver(it, true, Result.failure(PhoneError.Unavailable)) }; return@launch }
            for (address in tailnet) launch { deliver(address, true, runCatching { dialer.open(address, proxy) }) }
        })
        val limit = scope.launch { delay(DIAL_LIMIT_MS); outcome.close() }
        var left = addresses.size + tailnet.size
        var won: Dialed? = null
        try {
            while (left > 0 && won == null) {
                val (dialed, error) = outcome.receiveCatching().getOrNull() ?: break
                left -= 1
                if (!alive(current)) break
                if (dialed != null) { won = dialed; continue }
                if (error is CancellationException) throw error
                if (recordDialFailure((error as? PhoneDialStatus)?.status)) return null
            }
        } finally {
            limit.cancel()
            attempts.forEach { it.cancel() }
            // A socket that opened after another won is closed, never kept.
            outcome.close()
            while (true) {
                val late = outcome.tryReceive().getOrNull() ?: break
                late.first?.socket?.takeIf { it !== won?.socket }?.cancel(1001)
            }
        }
        return won
    }

    /** The socket a round opened, its address, and whether it goes through the phone's own Tailscale device. */
    class Dialed(val address: String, val socket: PhoneSocket, val overTailscale: Boolean)
}
