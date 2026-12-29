package com.getinfinitary.app

import android.app.Application
import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTimestamp
import android.media.AudioTrack
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import com.getinfinitary.kit.PhoneCallOutput
import com.getinfinitary.kit.PhoneError
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.AudioDeviceInfoBuilder
import org.robolectric.shadows.ShadowAudioManager
import org.robolectric.shadows.ShadowAudioRecord
import org.robolectric.shadows.ShadowAudioTrack
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/**
 * What the phone's own microphone and loudspeaker do while a call's sound still opens (docs/live-voice.md, "Sound"): the
 * plan's rule that the microphone is open only while a call is on, the release note's that a call starts listening only
 * once its sound plays, and the captain's ask (INF-17105) that the audio "can actually be heard", in a headset too. How
 * long the sound waits is `PhoneCallOpeningTest`'s.
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [35], shadows = [PhoneCallSoundTest.Output::class, PhoneCallSoundTest.Devices::class])
class PhoneCallSoundTest {
    /** The phone's output, whose timestamp moves once a test lets it play. */
    @Implements(AudioTrack::class)
    class Output : ShadowAudioTrack() {
        @Implementation fun getTimestamp(stamp: AudioTimestamp): Boolean {
            if (plays) stamp.framePosition = ++frame
            return plays
        }
        companion object {
            @Volatile var plays = false
            @Volatile var frame = 0L
        }
    }

    /** The device the phone plays a call on, which a Bluetooth headset becomes only once its voice link is up. */
    @Implements(AudioManager::class)
    class Devices : ShadowAudioManager() {
        @Implementation override fun getCommunicationDevice(): AudioDeviceInfo? { looks++; return held }
        companion object {
            @Volatile var held: AudioDeviceInfo? = null
            @Volatile var looks = 0
        }
    }

    /** What the person says, a piece at a time. */
    private val said = LinkedBlockingQueue<Short>()
    @Volatile private var recorder: AudioRecord? = null
    private val sound = PhoneCallSound(ApplicationProvider.getApplicationContext<Context>()) { true }
    private val scope = CoroutineScope(Dispatchers.Main + Job())
    private val heard = mutableListOf<Float>()
    private val outputs = mutableListOf<PhoneCallOutput>()
    private var opened = false
    private var failed: PhoneError? = null

    @Before fun aPhoneThatPlaysNothingYet() {
        Output.plays = false
        Devices.held = null; Devices.looks = 0
        ShadowAudioRecord.setSourceProvider { record ->
            recorder = record
            object : ShadowAudioRecord.AudioRecordSource {
                override fun readInShortArray(audioData: ShortArray, offsetInShorts: Int, sizeInShorts: Int, isBlocking: Boolean): Int {
                    val piece = said.poll(5, TimeUnit.MILLISECONDS) ?: return 0
                    audioData.fill(piece, offsetInShorts, offsetInShorts + sizeInShorts)
                    return sizeInShorts
                }
            }
        }
    }
    @After fun close() { sound.stop(); scope.cancel() }

    private fun start() {
        scope.launch {
            try { sound.start({ heard += it.first() }, {}, { outputs += it }); opened = true } catch (error: PhoneError) { failed = error }
        }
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

    // The call drops what it is given before it is on, so a piece the recorder kept until then would be sent after all.
    @Test fun whatIsSaidWhileTheSoundOpensIsHandedOverThen() {
        start()
        said += 16_384
        until("What was said before the call was on is still to come") { heard.isNotEmpty() }
        assertFalse(opened)
        Output.plays = true
        until("The sound never opened") { opened }
        said += 8_192
        until("Nothing is heard on the call") { heard.size > 1 }
        assertEquals(listOf(0.5f, 0.25f), heard)
    }

    @Test fun aHangUpWhileTheSoundOpensTurnsTheMicrophoneOffAtOnce() {
        start()
        until("The microphone never came on") { recorder?.recordingState == AudioRecord.RECORDSTATE_RECORDING }
        sound.stop()
        assertEquals(AudioRecord.RECORDSTATE_STOPPED, recorder?.recordingState)
        until("The sound still opens after the hang-up") { failed != null }
        assertFalse(opened)
    }

    @Test fun aCallWaitsForItsBluetoothHeadsetAndThenSaysItPlaysThere() {
        val phone = AudioDeviceInfoBuilder.newBuilder().setType(AudioDeviceInfo.TYPE_BUILTIN_SPEAKER).build()
        val headset = AudioDeviceInfoBuilder.newBuilder().setType(AudioDeviceInfo.TYPE_BLUETOOTH_SCO).build()
        val manager = ApplicationProvider.getApplicationContext<Context>().getSystemService(AudioManager::class.java)
        shadowOf(manager).setAvailableCommunicationDevices(listOf(phone, headset))
        Devices.held = phone
        Output.plays = true
        start()
        until("The call neither waited for its headset nor opened") { opened || Devices.looks > 20 }
        assertFalse("The call came on while the phone itself played it", opened)
        Devices.held = headset
        until("The sound never opened") { opened }
        assertEquals(listOf(PhoneCallOutput.Loudspeaker, PhoneCallOutput.Bluetooth), outputs.distinct())
    }
}
