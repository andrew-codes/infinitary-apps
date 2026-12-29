package com.getinfinitary.app

import android.app.Application
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import com.getinfinitary.kit.PhoneCardAssets
import com.getinfinitary.kit.StandInComputer.Companion.json
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowMediaPlayer
import java.util.concurrent.TimeUnit

/**
 * A call with the first mate holds the phone's sound with its own request (`PhoneCallSound`), and ends when that request
 * loses the sound, to a request of this app's as to any other. So a card's sound clip pressed during the call plays
 * without asking for the sound, and asks again once the call is over.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [35])
class CardSoundCallTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val audio = context.getSystemService(AudioManager::class.java)
    private val clip = json(mapOf("src" to "app-frame://media/bell-0123456789abcdef0123456789abcdef.wav", "caption" to "The harbour bell", "durationMs" to 1000))
    // "UklGRg==" is a WAV's first four bytes; the system player here stands in for the decoder.
    private val assets = PhoneCardAssets(read = { _, _ -> json(mapOf("size" to 4, "data" to "UklGRg==", "contentType" to "audio/wav")) }, font = { null })
    private val callSound = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION).build()).build()

    @After fun stopTheClip() { CardSound.stop() }

    @Test fun aClipPressedDuringACallLeavesTheCallsSoundAndAsksOnceTheCallIsOver() {
        ShadowMediaPlayer.setMediaInfoProvider { ShadowMediaPlayer.MediaInfo(1000, 0) }
        var onCall = true
        audio.requestAudioFocus(callSound)

        CardSound.play(context, "card-1", clip, assets) { onCall }
        until("The clip never played during the call") { CardSound.state == CardSound.State.Playing }
        assertSame("The clip took the sound from the call", callSound, shadowOf(audio).lastAudioFocusRequest.audioFocusRequest)
        CardSound.pause()
        assertNull("The clip let go of a sound it never asked for", shadowOf(audio).lastAbandonedAudioFocusRequest)

        onCall = false
        CardSound.toggle()
        until("The clip never played on after the call") { CardSound.state == CardSound.State.Playing }
        val asked = shadowOf(audio).lastAudioFocusRequest.audioFocusRequest
        assertNotSame("The clip played on after the call without asking for the sound", callSound, asked)
        assertEquals(AudioAttributes.USAGE_MEDIA, asked.audioAttributes.usage)
    }

    private fun until(what: String, done: () -> Boolean) {
        val limit = System.nanoTime() + TimeUnit.SECONDS.toNanos(20)
        while (true) {
            shadowOf(Looper.getMainLooper()).idle()
            if (done()) return
            assertTrue(what, System.nanoTime() < limit)
            Thread.sleep(2)
        }
    }
}
