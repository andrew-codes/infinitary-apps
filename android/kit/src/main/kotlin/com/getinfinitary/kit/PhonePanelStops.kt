package com.getinfinitary.kit

/**
 * What a phone does as a panel's page ends or stops answering (docs/ios.md, "Panels"): one that stops in view draws
 * afresh once, then offers Retry, and one that ends out of sight is no failure of the panel's, so it only waits to be
 * drawn afresh. The iPhone's `PhonePanelStops` keeps the same rule.
 */
class PhonePanelStops {
    enum class Sight {
        /** The panel is on a tab that is not showing, or the app is not active. */
        Hidden,
        /** Nothing shows it, but its own code must run to say whether it shows (`rail.show`). */
        Deciding,
        /** It is folded in the column: nothing shows its page, whose words its header shows ([PhonePanelSaid]). */
        Header,
        InView,
    }

    enum class Next {
        Redraw,
        /** It draws afresh once [see] answers true. */
        Wait,
        OfferRetry,
    }

    var sight = Sight.Hidden
        private set
    /** Its page ended out of sight and none has been made since. */
    var waiting = false
        private set
    /** It drew afresh for a stop in view: the next one offers Retry. */
    private var redrawn = false
    /**
     * It drew afresh out of view since it last left [Sight.Hidden] or was last folded, so a page that keeps ending there
     * cannot draw in a loop.
     */
    private var redrawnUnseen = false
    /**
     * A page made before the panel left [Sight.Hidden] that has not answered since. iOS and Android can deliver the end
     * of a process they ended while the app was away only after the app is active again, so that end is not one in view.
     */
    private var unheard = false

    /** The panel's sight now, and whether its waiting page draws afresh for it. */
    fun see(next: Sight): Boolean {
        if (next == sight) return false
        val from = sight
        sight = next
        if (next == Sight.Hidden) { unheard = false; return false }
        if (from == Sight.Hidden) { redrawnUnseen = false; unheard = true }
        if (from == Sight.InView && next == Sight.Header) redrawnUnseen = false
        if (!waiting) return false
        made()
        return true
    }

    /** A new page was made for it. */
    fun made() { waiting = false; unheard = false }
    /** Its page answered native code. */
    fun answered() { unheard = false }
    /** Its page answered as many pings in a row as a stop misses. */
    fun steady() { redrawn = false; unheard = false }
    /** Its Retry was pressed. */
    fun retry() { redrawn = false; made() }

    /** Its page's process ended. */
    fun ended(): Next {
        if (sight == Sight.InView && unheard) { made(); return Next.Redraw }
        return stopped()
    }

    /** Its page stopped answering, or its process ended. */
    fun stopped(): Next = when {
        sight == Sight.InView && redrawn -> Next.OfferRetry
        sight == Sight.InView -> { redrawn = true; made(); Next.Redraw }
        sight != Sight.Hidden && !redrawnUnseen -> { redrawnUnseen = true; made(); Next.Redraw }
        else -> { waiting = true; Next.Wait }
    }
}
