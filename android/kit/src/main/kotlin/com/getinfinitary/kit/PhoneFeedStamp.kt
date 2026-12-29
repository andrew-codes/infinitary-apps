package com.getinfinitary.kit

import kotlinx.serialization.json.JsonObject

/** When a numbered push makes Activity read again (`feed-push-stamp`); the computer's rule owns it, read from its stamp. */
internal object PhoneFeedStamp {
    /**
     * The event types that changed Activity when computers began stamping pushes (`feed-push-stamp`), read only for
     * a computer from before then. Frozen: a later kind of Activity line comes with the stamp.
     */
    internal val FEED_EVENTS_BEFORE_STAMP = setOf(
        "task_event", "firstmate_note", "memory_noted", "personalized", "user_turn", "repo_setup", "repo_configured",
        "repo_runs_on", "repo_unregistered", "device_joined", "device_setup", "device_update", "device_connection",
        "device_left", "device_ability", "device_scheduler", "device_reset_removal", "device_signed_in", "device_signed_out",
        "turn_failed",
    )

    /**
     * Whether a numbered push makes Activity read again: the computer's stamp, or for a computer from before the
     * stamp the event types it changed Activity on.
     */
    internal fun changesFeed(frame: JsonObject, stamped: Boolean): Boolean {
        if (stamped) return frame["changesFeed"].flag
        if (frame["channel"].text != "inf:event") return false
        val event = frame["payload"]
        val type = event["type"].text ?: return false
        return type in FEED_EVENTS_BEFORE_STAMP && (type != "task_event" || event["feed"].flag)
    }
}
