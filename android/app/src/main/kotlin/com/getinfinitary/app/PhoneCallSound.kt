package com.getinfinitary.app

import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.AudioTimestamp
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import com.getinfinitary.kit.PhoneCallAudio
import com.getinfinitary.kit.PhoneCallOpening
import com.getinfinitary.kit.PhoneCallOutput
import com.getinfinitary.kit.PhoneCallPlayback
import com.getinfinitary.kit.PhoneCallPlayed
import com.getinfinitary.kit.PhoneCallTrack
import com.getinfinitary.kit.PhoneContract
import com.getinfinitary.kit.PhoneError
import com.getinfinitary.kit.PhoneSpeechGate
import kotlinx.coroutines.asCoroutineDispatcher
import kotlinx.coroutines.withContext
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * The phone's microphone and loudspeaker for a call with the first mate (docs/live-voice.md, "From a phone"), opened as a
 * voice call, so the phone's own echo canceller keeps the first mate's voice on the loudspeaker out of the microphone.
 * Opening and closing take a moment, so both run on one thread off the main one, in the order they were asked.
 */
class PhoneCallSound(context: Context, private val ask: suspend () -> Boolean) : PhoneCallAudio {
    private val app = context.applicationContext
    private val main = Handler(Looper.getMainLooper())
    /** The call's sound from the moment it starts to open, so `stop` reaches one that is still opening. */
    private var open: OpenSound? = null
    /** What has been queued so far, on the clock that runs since the phone started. */
    private val playback = PhoneCallPlayback()

    override suspend fun allowed(): Boolean = ask()

    override suspend fun start(hear: (FloatArray) -> Unit, lost: () -> Unit, played: (PhoneCallOutput) -> Unit) {
        val sound = OpenSound(app, main, hear, lost, played)
        open = sound
        try { withContext(opener) { sound.open() } } catch (error: Throwable) {
            // A cancelled wait too: the microphone may have opened by then.
            if (open === sound) stop()
            throw error
        }
    }

    override fun play(pcm: ByteArray, reply: String?) {
        playback.play(pcm, reply, SystemClock.elapsedRealtime())
        open?.play(pcm)
    }

    override fun played(reply: String): PhoneCallPlayed? = playback.played(reply, SystemClock.elapsedRealtime())

    override fun cut() { playback.cut(SystemClock.elapsedRealtime()); open?.cut() }

    override fun stop() {
        playback.clear()
        val sound = open ?: return
        open = null
        sound.silence()
        opener.executor.execute(sound::close)
    }

    override val speaking: Boolean get() = playback.speaking(SystemClock.elapsedRealtime())
    override val level: Double get() = open?.level ?: 0.0

    private companion object {
        /** One for the app: a call started right after another ends opens its sound after that one has closed. */
        val opener = Executors.newSingleThreadExecutor { Thread(it, "call sound") }.asCoroutineDispatcher()
    }
}

private val VOICE = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()

/** What plays a call's voice, as `PhoneCallOpening` waits for it. */
internal class PhoneCallPlayer : PhoneCallTrack {
    private val said = AudioFormat.Builder().setSampleRate(PhoneContract.callAudioOutRate).setEncoding(AudioFormat.ENCODING_PCM_16BIT)
        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build()
    // As small as the phone allows, so the drawn level and a cut are what is heard now.
    val track: AudioTrack = AudioTrack.Builder().setAudioAttributes(VOICE).setAudioFormat(said).setTransferMode(AudioTrack.MODE_STREAM)
        .setBufferSizeInBytes(AudioTrack.getMinBufferSize(said.sampleRate, said.channelMask, said.encoding)).build()
    private val stamp = AudioTimestamp()

    override fun write(pcm: ByteArray) = track.write(pcm, 0, pcm.size, AudioTrack.WRITE_NON_BLOCKING)
    override fun played() = if (track.getTimestamp(stamp)) stamp.framePosition else null
    override fun taken() = track.playbackHeadPosition.toLong()
}

private class OpenSound(
    private val app: Context,
    private val main: Handler,
    private val hear: (FloatArray) -> Unit,
    private val lost: () -> Unit,
    private val played: (PhoneCallOutput) -> Unit,
) {
    private val manager = app.getSystemService(AudioManager::class.java)
    @Volatile var level = 0.0; private set
    @Volatile private var over = false
    private val queue = LinkedBlockingQueue<ByteArray>()
    /** Counts the cuts, so a piece half played when the captain talks over it stops there. */
    @Volatile private var cuts = 0
    /** Both are made on the opening thread, and a hang-up may stop them from the main one before they are open. */
    @Volatile private var record: AudioRecord? = null
    @Volatile private var track: AudioTrack? = null
    private var echo: AcousticEchoCanceler? = null
    private var modeBefore: Int? = null
    private var workers = emptyList<Thread>()

    /** The kind of device `route` last asked the phone for and has to wait for, null when there is none or the phone refused it. */
    @Volatile private var asked: Int? = null
    /** The Bluetooth headset whose voice link `routeByLink` last asked for, by its id. */
    private var linked: Int? = null

    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT).setAudioAttributes(VOICE)
        .setOnAudioFocusChangeListener({ change ->
            // A phone call or another app took the sound.
            if (change == AudioManager.AUDIOFOCUS_LOSS || change == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) gone()
        }, main).build()
    private val devices = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(added: Array<out AudioDeviceInfo>) = route()
        override fun onAudioDevicesRemoved(removed: Array<out AudioDeviceInfo>) = route()
    }
    /** Hears a Bluetooth headset's voice link come and go; there only on Android 10 and 11. */
    private var links: BroadcastReceiver? = null

    // A call asks for the microphone (`PhoneCallAudio.allowed`) before it opens its sound.
    @SuppressLint("MissingPermission")
    fun open() {
        if (manager.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) throw PhoneError.Unavailable
        modeBefore = manager.mode
        manager.mode = AudioManager.MODE_IN_COMMUNICATION
        route()
        manager.registerAudioDeviceCallback(devices, main)
        if (Build.VERSION.SDK_INT < 31) {
            links = object : BroadcastReceiver() { override fun onReceive(context: Context, intent: Intent) = route() }
                .also { app.registerReceiver(it, IntentFilter(AudioManager.ACTION_SCO_AUDIO_STATE_UPDATED), null, main) }
        }

        val heard = AudioFormat.Builder().setSampleRate(PhoneContract.callAudioInRate).setEncoding(AudioFormat.ENCODING_PCM_16BIT)
            .setChannelMask(AudioFormat.CHANNEL_IN_MONO).build()
        val room = AudioRecord.getMinBufferSize(heard.sampleRate, heard.channelMask, heard.encoding)
        if (room <= 0) throw PhoneError.Unavailable
        val record = AudioRecord.Builder().setAudioSource(MediaRecorder.AudioSource.VOICE_COMMUNICATION).setAudioFormat(heard)
            .setBufferSizeInBytes(maxOf(room, PhoneContract.callAudioInRate / 2)).build()
        this.record = record
        // The source asks for the phone's canceller by itself; a phone that also offers it as an effect has it turned on.
        if (AcousticEchoCanceler.isAvailable()) echo = AcousticEchoCanceler.create(record.audioSessionId)?.apply { enabled = true }

        val player = PhoneCallPlayer()
        val track = player.track
        this.track = track

        record.startRecording()
        if (record.recordingState != AudioRecord.RECORDSTATE_RECORDING) throw PhoneError.Unavailable
        // The recorder keeps what nobody reads, so it is read while the sound opens too: the call drops those pieces, where
        // kept ones would be sent once it is on.
        workers += thread(name = "call microphone") { listen(record) }
        // Once the recorder runs: Android 15 drops the device an app asked for after 6 seconds without recording or playing.
        PhoneCallOpening.awaitDevice(::onAskedDevice, over = { over }, now = SystemClock::elapsedRealtime, rest = Thread::sleep)
        // While the headset was still to join, `route` said the phone's own output.
        route()
        track.play()
        PhoneCallOpening.awaitSound(player, over = { over }, now = SystemClock::elapsedRealtime, rest = Thread::sleep)
        workers += thread(name = "call voice") { speak(track) }
    }

    private fun onAskedDevice(): Boolean {
        val asked = asked ?: return true
        return if (Build.VERSION.SDK_INT >= 31) manager.communicationDevice?.type == asked
        else @Suppress("DEPRECATION") manager.isBluetoothScoOn
    }

    fun play(pcm: ByteArray) { queue.add(pcm) }

    fun cut() {
        cuts++
        queue.clear()
        runCatching { track?.run { pause(); flush(); play() } }
        level = 0.0
    }

    /** Nothing more is heard or played from here on; `close` gives the phone its sound back. */
    fun silence() {
        over = true
        queue.clear()
        runCatching { track?.run { pause(); flush() } }
        runCatching { record?.stop() }
    }

    fun close() {
        silence()
        manager.unregisterAudioDeviceCallback(devices)
        // A read or write still in the phone's audio service ends once both are stopped, and neither may outlive its track.
        workers.forEach { it.join() }
        echo?.release(); echo = null
        record?.release(); record = null
        track?.release(); track = null
        links?.let(app::unregisterReceiver); links = null
        if (Build.VERSION.SDK_INT >= 31) manager.clearCommunicationDevice()
        else @Suppress("DEPRECATION") run {
            if (linked != null) manager.stopBluetoothSco()
            manager.isSpeakerphoneOn = false
        }
        modeBefore?.let { manager.mode = it }
        manager.abandonAudioFocusRequest(focus)
    }

    private fun gone() { if (!over) lost() }

    private fun listen(record: AudioRecord) {
        val samples = ShortArray(PhoneContract.callAudioInRate / 50)
        while (!over) {
            val count = runCatching { record.read(samples, 0, samples.size) }.getOrDefault(AudioRecord.ERROR)
            if (count < 0) { main.post(::gone); return }
            if (count == 0) continue
            val piece = FloatArray(count) { samples[it] / 32_768f }
            main.post { if (!over) hear(piece) }
        }
    }

    private fun speak(track: AudioTrack) {
        val step = PhoneContract.callAudioOutRate / 50 * 2
        while (!over) {
            val pcm = queue.poll(STEP_MS, TimeUnit.MILLISECONDS)
            if (pcm == null) { level = 0.0; continue }
            val cut = cuts
            for (from in pcm.indices step step) {
                if (over || cut != cuts) break
                val size = minOf(step, pcm.size - from)
                level = PhoneSpeechGate.loudness(FloatArray(size / 2) { at ->
                    ((pcm[from + at * 2 + 1].toInt() shl 8) or (pcm[from + at * 2].toInt() and 0xff)) / 32_768f
                })
                if (runCatching { track.write(pcm, from, size) }.getOrDefault(AudioTrack.ERROR) < 0) break
            }
        }
    }

    /**
     * The captain's headset while one is connected, else the loudspeaker: a call with the first mate is held at arm's length.
     * Says where the voice plays then, on the main thread.
     */
    @Synchronized private fun route() {
        if (over) return
        val type = if (Build.VERSION.SDK_INT >= 31) {
            val found = manager.availableCommunicationDevices
            val device = HEADSETS.firstNotNullOfOrNull { type -> found.firstOrNull { it.type == type } }
                ?: found.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER } ?: return
            val taken = manager.communicationDevice?.id == device.id || manager.setCommunicationDevice(device)
            asked = device.type.takeIf { taken }
            // The phone may refuse the device it was given, so the one it holds is what plays.
            manager.communicationDevice?.type ?: device.type
        } else {
            routeByLink()
        }
        val output = outputOf(type)
        main.post { if (!over) played(output) }
    }

    /**
     * `route` on Android 10 and 11, where an app cannot name a device: returns the kind of device the call plays on.
     *
     * A call there plays on a Bluetooth headset only while its voice link is up, which the app has to ask for, and on the
     * loudspeaker only while that is turned on. Otherwise it plays on a hearing aid, then a wired headset, then the earpiece.
     */
    @Suppress("DEPRECATION")
    private fun routeByLink(): Int {
        val found = manager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
        val device = found.firstOrNull { it.type == AudioDeviceInfo.TYPE_HEARING_AID }
            ?: HEADSETS.firstNotNullOfOrNull { type -> found.firstOrNull { it.type == type } }
        val headset = device?.takeIf { it.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO }
        // A headset whose link is not up, or dropped, leaves the call on the loudspeaker rather than the earpiece.
        val speaker = device == null || headset != null && !manager.isBluetoothScoOn
        // Turned on again just as the link comes up, the loudspeaker would take the call back from the headset.
        if (!speaker || !manager.isSpeakerphoneOn) manager.isSpeakerphoneOn = speaker
        if (headset?.id != linked) {
            if (linked != null) manager.stopBluetoothSco()
            linked = headset?.id
            if (headset != null) manager.startBluetoothSco()
        }
        asked = headset?.type
        return if (speaker) AudioDeviceInfo.TYPE_BUILTIN_SPEAKER else device.type
    }

    private companion object {
        const val STEP_MS = 20L
        /** The kind of output a device is, never its name. */
        fun outputOf(type: Int) = when (type) {
            AudioDeviceInfo.TYPE_BUILTIN_SPEAKER -> PhoneCallOutput.Loudspeaker
            AudioDeviceInfo.TYPE_BUILTIN_EARPIECE -> PhoneCallOutput.Earpiece
            AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_USB_HEADSET,
            AudioDeviceInfo.TYPE_USB_DEVICE -> PhoneCallOutput.Wired
            AudioDeviceInfo.TYPE_BLE_HEADSET, AudioDeviceInfo.TYPE_HEARING_AID, AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_BLUETOOTH_A2DP -> PhoneCallOutput.Bluetooth
            else -> PhoneCallOutput.Other
        }
        val HEADSETS = listOf(
            AudioDeviceInfo.TYPE_WIRED_HEADSET, AudioDeviceInfo.TYPE_WIRED_HEADPHONES, AudioDeviceInfo.TYPE_USB_HEADSET,
            AudioDeviceInfo.TYPE_BLE_HEADSET, AudioDeviceInfo.TYPE_HEARING_AID, AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
        )
    }
}
