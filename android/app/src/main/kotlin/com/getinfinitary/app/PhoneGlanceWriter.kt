package com.getinfinitary.app

import androidx.compose.ui.graphics.Color
import com.getinfinitary.kit.PhoneGlance
import com.getinfinitary.kit.PhoneGlanceSaves
import com.getinfinitary.kit.PhoneGlanceSaves.Change
import com.getinfinitary.kit.PhoneLook as LookChoice
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import kotlin.math.roundToInt

/**
 * The app's slot of the home screen widget's record (docs/android.md, "The home screen widget"). While a computer shows
 * and its board is read, each change of what Home shows writes the slot and asks the widget to draw again; leaving or
 * forgetting the computer shown, or showing none, writes a record that names no computer, so the widget keeps no card of
 * a computer the phone let go of. The sample writes nothing. Used on the main thread, which it never keeps waiting: the
 * writes are made off it, in order (`PhoneGlanceSaves`).
 */
class PhoneGlanceWriter(private val saves: PhoneGlanceSaves, private val now: () -> Long = System::currentTimeMillis) {
    /** The colors last drawn, kept for a record that names no computer. */
    var colors: PhoneGlance.Colors? = null
        private set

    /**
     * Writes `facts`, what Home shows of the computer shown, stamped with when that computer was last heard (`heard`, in
     * ms since 1970): a write made while it is out of reach, or as the app leaves, never tells the widget old facts were
     * true just now. A board the session never heard has no time its facts were true, so the last record stays.
     */
    fun shown(facts: PhoneGlance, heard: Long?) {
        facts.colors?.let { colors = it }
        heard ?: return
        saves.add(Change.Shown(facts.copy(at = minOf(heard, now()).toDouble())))
    }

    /** No computer shows: the widget says to open Infinitary, and the push slot is emptied (`PhoneGlanceSlots.showNone`). */
    fun none() = saves.add(Change.None(PhoneGlance.none(now().toDouble(), colors)))

    /** A computer the app does not show was forgotten: the widget's record lets go of it (`PhoneGlanceSlots.forgot`). */
    fun forgot(pin: String) = saves.add(Change.Forgot(pin, PhoneGlance.none(now().toDouble(), colors)))

    /**
     * A sealed push's facts for the computer shown (`PhoneGlanceSlots.keepPushed`), drawn when they were kept. It returns
     * once they are, since Android may end the process as soon as the push's message is handled (`CardAlertService`).
     */
    suspend fun pushed(glance: PhoneGlance) = suspendCancellableCoroutine { waiter ->
        saves.add(Change.Pushed(glance)) { waiter.resume(Unit) }
    }

    companion object {
        /**
         * The app's colors in each base, as the window draws them under the phone's own look: a look that sets its base
         * draws in that base whatever the system's setting, so both of the record's palettes hold it.
         */
        fun colors(appearance: PhoneAppearance, look: LookChoice): PhoneGlance.Colors {
            fun palette(systemDark: Boolean): PhoneGlance.Palette {
                val p = appearance.palette(look, systemDark)
                return PhoneGlance.Palette(
                    background = hex(p.background), surface = hex(p.surface), line = hex(p.line), text = hex(p.text),
                    secondary = hex(p.secondary), muted = hex(p.muted), accent = hex(p.accent), hot = hex(p.hot),
                    wire = hex(p.wire), wireDim = hex(p.wireDim),
                )
            }
            return PhoneGlance.Colors(dark = palette(true), light = palette(false))
        }

        fun hex(color: Color): String {
            fun byte(x: Float) = "%02x".format((x.coerceIn(0f, 1f) * 255).roundToInt())
            return "#" + byte(color.red) + byte(color.green) + byte(color.blue) + byte(color.alpha)
        }
    }
}
