package com.getinfinitary.kit

/**
 * The computer's pushes a panel's page is not handed while nobody sees it (docs/ios.md, "Panels"), so pages out of sight
 * do no work for them. The iPhone's `PhonePanelHold` keeps the same rule.
 */
class PhonePanelHold {
    sealed class Due {
        data object Nothing : Due()
        /** Every push it missed that no later one replaces, in order. */
        data class Pushes(val list: List<PhonePanelPush>) : Due()
        /** What it missed was not kept: every read it made runs again. */
        data object Reread : Due()
    }

    private var held = mutableListOf<PhonePanelPush>()
    private var missed = false

    /** Its page did not hear these. Only a page handed them soon keeps them, so a page out of sight all day holds none. */
    fun miss(pushes: List<PhonePanelPush>, keep: Boolean) {
        if (!keep || missed) return missReload()
        for (push in pushes) {
            if (push.channel == PhonePanelPush.STORE) {
                // A store's change names its key and never the value, so the same change twice is one.
                held.removeAll { it == push }
            } else PhonePanelRequest.replacing[push.channel]?.let { replaced ->
                held.removeAll { it.channel in replaced }
            }
            held += push
        }
    }

    /** The phone reloaded what it held, which no push it kept brings. */
    fun missReload() { missed = true; held = mutableListOf() }

    /**
     * What its page is handed now, once: all it missed when it [hears] or [takesTurns], nothing otherwise. A reread waits
     * for the computer to be in reach: the page lists its store once and an ask out of reach is refused.
     */
    fun take(hears: Boolean, takesTurns: Boolean, inReach: Boolean): Due {
        if (!hears && !takesTurns) return Due.Nothing
        if (missed) {
            if (!inReach) return Due.Nothing
            missed = false
            return Due.Reread
        }
        val owed = held
        held = mutableListOf()
        return if (owed.isEmpty()) Due.Nothing else Due.Pushes(owed)
    }

    /** Its page reads everything anew. */
    fun clear() { missed = false; held = mutableListOf() }

    companion object {
        /**
         * The milliseconds between the turns in which pages out of view are handed what they missed: those that act there
         * ([PhonePanel.actsOutOfSight]) and those whose folded header shows their words. The iPhone's `turnSeconds`.
         */
        const val TURN_MS = 15_000L

        /**
         * Whether such a page is handed what it missed in this turn: one a minute, and every turn only where a person
         * waits for it: its own code keeps it off the column, or it is folded there.
         */
        fun handsOver(turn: Int, keepsItselfOff: Boolean, sight: PhonePanelStops.Sight): Boolean =
            keepsItselfOff || sight == PhonePanelStops.Sight.Header || turn % 4 == 0

        /** Whether a page that does not hear each push is still handed them in turns. */
        fun takesTurns(sight: PhonePanelStops.Sight, actsOutOfSight: Boolean): Boolean =
            actsOutOfSight || sight == PhonePanelStops.Sight.Header

        /** Whether a page hears each push as it lands: in view, or until its own code first says whether it shows. */
        fun hears(sight: PhonePanelStops.Sight, said: Boolean): Boolean =
            sight == PhonePanelStops.Sight.InView || sight == PhonePanelStops.Sight.Deciding && !said
    }
}
