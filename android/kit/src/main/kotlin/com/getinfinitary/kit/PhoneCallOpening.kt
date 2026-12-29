package com.getinfinitary.kit

/** The phone's output under a call's sound, as `PhoneCallOpening` reads it: the app's is an `AudioTrack` (PhoneCallSound.kt). */
interface PhoneCallTrack {
    /** Writes what fits of `pcm` without waiting and returns how many bytes that was, below zero once the track failed. */
    fun write(pcm: ByteArray): Int
    /** The newest frame the output says it played, null while its route gives no timestamp. */
    fun played(): Long?
    /** How many frames the phone took from the track, whether or not its output has played them. */
    fun taken(): Long
}

/** The wait that opens a call's sound on Android (docs/live-voice.md, "Sound"), as `PhoneCallSoundKeeper` holds it on iOS. */
object PhoneCallOpening {
    /** A phone that plays nothing within this opens no call. */
    const val SOUND_LIMIT_MS = 5_000L
    /** A second of silence, which a phone whose timestamp has not moved by then is taken to have played. */
    const val UNTIMED_FRAMES = PhoneContract.callAudioOutRate
    /** As long as Android's own phone calls give a Bluetooth headset to join. */
    const val HEADSET_LIMIT_MS = 5_000L
    const val LOOK_MS = 10L

    /**
     * Returns once the phone holds the device the call asked it for, or after `HEADSET_LIMIT_MS` without it, when the
     * call goes on with the one it holds. Throws when the call is `over`.
     *
     * A Bluetooth headset joins only once its voice link is up, and Android plays the call on the phone itself until
     * then, so its output plays where the person wearing the headset may not hear it.
     */
    fun awaitDevice(there: () -> Boolean, over: () -> Boolean, now: () -> Long, rest: (Long) -> Unit) {
        val until = now() + HEADSET_LIMIT_MS
        while (!there() && now() < until) {
            if (over()) throw PhoneError.Unavailable
            rest(LOOK_MS)
        }
    }

    /**
     * Returns once the phone's output plays, so the call comes on only when its first reply can be heard: once the
     * output's timestamp moves, or, where it gives none or one that stands still, once the phone has taken
     * `UNTIMED_FRAMES`, which it does only as its output uses them. Throws when neither came in time, the track failed,
     * or the call is `over`.
     *
     * Silence is written until then, however much it takes: Android starts a track only once its whole buffer is full,
     * and a route such as Bluetooth may have a long one.
     */
    fun awaitSound(track: PhoneCallTrack, over: () -> Boolean, now: () -> Long, rest: (Long) -> Unit) {
        val silence = ByteArray(PhoneContract.callAudioOutRate / 10 * 2)
        val until = now() + SOUND_LIMIT_MS
        var first: Long? = null
        while (now() < until) {
            if (over() || track.write(silence) < 0) throw PhoneError.Unavailable
            val played = track.played()
            if (played != null) {
                val before = first ?: played.also { first = it }
                if (played > before) return
            }
            if (track.taken() >= UNTIMED_FRAMES) return
            rest(LOOK_MS)
        }
        throw PhoneError.Unavailable
    }
}
