package com.getinfinitary.app

import android.app.Application
import android.content.Intent
import android.media.AudioDeviceInfo
import android.media.AudioManager
import android.media.AudioTimestamp
import android.media.AudioTrack
import android.os.Build
import android.os.Looper
import androidx.test.core.app.ApplicationProvider
import com.getinfinitary.kit.PhoneCallOutput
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
import org.robolectric.shadow.api.Shadow
import org.robolectric.shadows.AudioDeviceInfoBuilder
import org.robolectric.shadows.ShadowAudioManager
import org.robolectric.shadows.ShadowAudioRecord
import org.robolectric.shadows.ShadowAudioTrack
import org.robolectric.util.ReflectionHelpers
import java.time.Duration
import java.util.concurrent.TimeUnit

/**
 * A call and a Bluetooth headset on Android 10 and 11, from the ask (INF-17484): the call "plays in a connected Bluetooth
 * headset and hears its microphone, or the app says truthfully where the call plays".
 */
@RunWith(RobolectricTestRunner::class)
@Config(application = Application::class, sdk = [35], shadows = [PhoneCallLinkTest.Phone::class, PhoneCallLinkTest.Output::class])
class PhoneCallLinkTest {
    /**
     * Where Android 10 and 11 play a voice call, as their own source has it: `AudioDeviceBroker` and `BtHelper` hold what
     * is forced, and STRATEGY_PHONE of `Engine.cpp` picks the device. The call's microphone follows the same force.
     */
    @Implements(AudioManager::class)
    class Phone : ShadowAudioManager() {
        private enum class Force { None, Speaker, Headset }
        private enum class Link { Down, Asked, Up }
        @Volatile private var force = Force.None
        @Volatile private var link = Link.Down
        /** Android 11 remembers that the app turned the loudspeaker on; Android 10 keeps only what is forced. */
        @Volatile private var speakerAsked = false
        private val there = mutableMapOf<Int, AudioDeviceInfo>()

        /** How often the app has looked whether the link is up: `route` once each time, a call that waits for it again and again. */
        @Volatile var looks = 0; private set

        val linkAsked get() = link == Link.Asked
        val linkDown get() = link == Link.Down
        fun has(type: Int) = type in there
        fun plays() = when {
            force == Force.Headset && has(HEADSET) -> PhoneCallOutput.Bluetooth
            force == Force.Speaker -> PhoneCallOutput.Loudspeaker
            has(HEARING_AID) -> PhoneCallOutput.Bluetooth
            has(WIRED) -> PhoneCallOutput.Wired
            else -> PhoneCallOutput.Earpiece
        }

        @Implementation override fun isBluetoothScoOn(): Boolean {
            looks++
            return force == Force.Headset
        }
        @Implementation override fun isSpeakerphoneOn() = force == Force.Speaker
        @Implementation override fun setSpeakerphoneOn(on: Boolean) {
            speakerAsked = on
            if (on) force = Force.Speaker
            else if (force == Force.Speaker) force = if (remembers && link == Link.Up) Force.Headset else Force.None
        }
        @Implementation fun startBluetoothSco() { if (link == Link.Down && has(HEADSET)) link = Link.Asked }
        @Implementation fun stopBluetoothSco() { if (link != Link.Down) linkGoes() }

        fun turn(type: Int) {
            val device = there.remove(type)
            if (device == null) {
                addOutputDevice(AudioDeviceInfoBuilder.newBuilder().setType(type).build().also { there[type] = it }, true)
            } else {
                if (type == HEADSET && link != Link.Down) linkGoes()
                removeOutputDevice(device, true)
            }
        }
        fun linkComes() { link = Link.Up; force = Force.Headset; say(AudioManager.SCO_AUDIO_STATE_CONNECTED) }
        fun linkGoes() {
            link = Link.Down
            if (force == Force.Headset) force = if (remembers && speakerAsked) Force.Speaker else Force.None
            say(AudioManager.SCO_AUDIO_STATE_DISCONNECTED)
        }
        private fun say(state: Int) = ApplicationProvider.getApplicationContext<Application>().sendBroadcast(
            Intent(AudioManager.ACTION_SCO_AUDIO_STATE_UPDATED).putExtra(AudioManager.EXTRA_SCO_AUDIO_STATE, state))

        private val remembers get() = Build.VERSION.SDK_INT == 30
    }

    /** An output that plays from the start. */
    @Implements(AudioTrack::class)
    class Output : ShadowAudioTrack() {
        private var frame = 0L
        @Implementation fun getTimestamp(stamp: AudioTimestamp): Boolean { stamp.framePosition = ++frame; return true }
    }

    private val application = ApplicationProvider.getApplicationContext<Application>()
    private val phone = Shadow.extract<Phone>(application.getSystemService(AudioManager::class.java))
    private val sound = PhoneCallSound(application) { true }
    private val scope = CoroutineScope(Dispatchers.Main + Job())
    private val built = Build.VERSION.SDK_INT
    private var said: PhoneCallOutput? = null
    private var opened = false

    @Before fun android11() {
        runs(30)
        // A read waits for the microphone, as a phone's does: one that returned at once would fill the memory with pieces.
        ShadowAudioRecord.setSourceProvider {
            object : ShadowAudioRecord.AudioRecordSource {
                override fun readInShortArray(audioData: ShortArray, offsetInShorts: Int, sizeInShorts: Int, isBlocking: Boolean): Int {
                    Thread.sleep(5)
                    return sizeInShorts
                }
            }
        }
    }
    @After fun close() { hangUp(); scope.cancel(); runs(built) }

    /** The app and the phone here both go by this number alone, so no older Android has to be fetched for these tests. */
    private fun runs(sdk: Int) = ReflectionHelpers.setStaticField(Build.VERSION::class.java, "SDK_INT", sdk)
    private fun settle() = shadowOf(Looper.getMainLooper()).idle()
    private fun until(what: String, done: () -> Boolean) {
        val limit = System.nanoTime() + TimeUnit.SECONDS.toNanos(20)
        while (true) {
            settle()
            if (done()) return
            assertTrue(what, System.nanoTime() < limit)
            Thread.sleep(1)
        }
    }
    private fun call() {
        opened = false; said = null
        scope.launch { sound.start({}, {}, { said = it }); opened = true }
    }
    /** Not once the link is asked for: the 5 seconds start with the wait, so a clock moved before it would leave it waiting. */
    private fun untilItWaits() = until("The call neither waited for its headset nor came on") { opened || phone.looks > 20 }
    private fun hangUp() {
        sound.stop()
        until("The phone was not given its sound back") { application.getSystemService(AudioManager::class.java).mode == AudioManager.MODE_NORMAL }
    }

    @Test fun aCallWaitsForTheHeadsetsVoiceLinkAndPlaysThere() {
        phone.turn(HEADSET)
        call()
        untilItWaits()
        assertFalse("The call came on before its headset joined", opened)
        phone.linkComes()
        until("The call never came on") { opened }
        settle()
        assertEquals(PhoneCallOutput.Bluetooth, phone.plays())
        assertEquals(PhoneCallOutput.Bluetooth, said)
        hangUp()
        assertTrue("The headset's voice link outlives the call", phone.linkDown)
    }

    @Test fun aCallWhoseHeadsetNeverJoinsPlaysOnTheLoudspeakerAndSaysSo() {
        phone.turn(HEADSET)
        call()
        untilItWaits()
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(5))
        until("The call never came on") { opened }
        settle()
        assertEquals(PhoneCallOutput.Loudspeaker, phone.plays())
        assertEquals(PhoneCallOutput.Loudspeaker, said)
    }

    /** What can happen to a call's sound: a device comes or goes, or the voice link the app asked for comes, fails or drops. */
    private enum class Event(val happens: (Phone) -> Unit) {
        Headset({ it.turn(HEADSET) }),
        Wired({ it.turn(WIRED) }),
        HearingAid({ it.turn(HEARING_AID) }),
        LinkComes({ if (it.linkAsked) it.linkComes() }),
        LinkGoes({ if (!it.linkDown) it.linkGoes() }),
    }

    /** The rule: whatever comes and goes during a call, the app says where the phone plays it, and that is never the earpiece. */
    @Test fun aCallAlwaysSaysWhereItPlays() {
        var tried = 0
        for (sdk in listOf(29, 30)) {
            runs(sdk)
            for (order in orders(4)) {
                call()
                until("The call never came on") { opened }
                order.forEachIndexed { at, event ->
                    val hadHeadset = phone.has(HEADSET)
                    event.happens(phone); settle()
                    val when_ = "on Android ${sdk - 19} after ${order.take(at + 1)}"
                    assertEquals("Said and played $when_", phone.plays(), said)
                    assertTrue("On the earpiece $when_", phone.plays() != PhoneCallOutput.Earpiece)
                    if (!hadHeadset && phone.has(HEADSET) && !phone.has(WIRED) && !phone.has(HEARING_AID))
                        assertTrue("No voice link asked for $when_", phone.linkAsked)
                }
                hangUp()
                assertTrue("The voice link outlives the call after $order", phone.linkDown)
                listOf(HEADSET, WIRED, HEARING_AID).filter(phone::has).forEach(phone::turn)
                tried++
            }
        }
        assertEquals(2 * 5 * 5 * 5 * 5, tried)
    }

    private fun orders(length: Int): List<List<Event>> =
        if (length == 0) listOf(emptyList()) else orders(length - 1).flatMap { order -> Event.entries.map { order + it } }

    private companion object {
        const val HEADSET = AudioDeviceInfo.TYPE_BLUETOOTH_SCO
        const val WIRED = AudioDeviceInfo.TYPE_WIRED_HEADSET
        const val HEARING_AID = AudioDeviceInfo.TYPE_HEARING_AID
    }
}
