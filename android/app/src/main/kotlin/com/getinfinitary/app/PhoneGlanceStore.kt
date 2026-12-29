package com.getinfinitary.app

import com.getinfinitary.kit.PhoneGlance
import com.getinfinitary.kit.PhoneGlanceSaves
import java.io.File

/**
 * The home screen widget's record (docs/android.md, "The home screen widget"): the app's slot and the push slot, each
 * one file in the app's no-backup folder sealed with AES-256-GCM under a key Android Keystore makes and never lets out,
 * so neither a backup nor a move to a new phone carries a title along. Each file is written whole and renamed into
 * place, so the widget, drawn in this process, never reads half a record.
 */
class PhoneGlanceStore(private val folder: File, private val seal: Seal = KeystoreSeal(ALIAS)) : PhoneGlanceSaves.Slots {
    /** Seals and opens a slot's bytes; `open` is null for bytes the key no longer opens. */
    interface Seal {
        fun seal(plain: ByteArray): ByteArray
        fun open(sealed: ByteArray): ByteArray?
    }

    /**
     * A slot's record, or null when none is kept. A file the key no longer opens, such as after Android cleared the
     * app's keys, or one of another version, reads as none and is let go; the next write replaces it.
     */
    override fun read(slot: PhoneGlance.Slot): PhoneGlance? = synchronized(lock) {
        val file = file(slot)
        if (!file.exists()) return null
        val glance = seal.open(file.readBytes())?.let(PhoneGlance::decode)
        if (glance == null) file.delete()
        glance
    }

    override fun save(glance: PhoneGlance, slot: PhoneGlance.Slot): Unit = synchronized(lock) {
        val staged = File(folder, "${name(slot)}.new")
        staged.writeBytes(seal.seal(PhoneGlance.encode(glance)))
        if (!staged.renameTo(file(slot))) error("The widget's record could not be saved")
    }

    override fun forget(slot: PhoneGlance.Slot): Unit = synchronized(lock) {
        val file = file(slot)
        if (file.exists() && !file.delete()) error("The widget's record could not be emptied")
    }

    /** What the widget draws: the app's record, or the push's facts of the same computer when they are newer. */
    fun shown(): PhoneGlance? = synchronized(lock) {
        PhoneGlance.shown(runCatching { read(PhoneGlance.Slot.App) }.getOrNull(), runCatching { read(PhoneGlance.Slot.Push) }.getOrNull())
    }

    private fun file(slot: PhoneGlance.Slot) = File(folder, name(slot))

    private fun name(slot: PhoneGlance.Slot) = when (slot) {
        PhoneGlance.Slot.App -> "glance-app.sealed"
        PhoneGlance.Slot.Push -> "glance-push.sealed"
    }

    companion object {
        const val ALIAS = "infinitary-glance"
        /** One lock for every store in the process: the app's writes and the widget's reads hold separate stores. */
        private val lock = Any()
    }
}
