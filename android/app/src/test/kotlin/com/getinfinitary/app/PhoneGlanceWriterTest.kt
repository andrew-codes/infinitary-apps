package com.getinfinitary.app

import com.getinfinitary.kit.PhoneBoard
import com.getinfinitary.kit.PhoneCard
import com.getinfinitary.kit.PhoneGlance
import com.getinfinitary.kit.PhoneGlanceSaves
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * The widget's record as the app writes it (docs/android.md, "The home screen widget"): sealed in the no-backup folder,
 * stamped with when the computer was last heard, redrawn only when it changed, and naming no computer once none shows.
 * The record's facts come from the iPhone kit's Home fixture, as the kit's own glance tests read them.
 */
class PhoneGlanceWriterTest {
    @get:Rule val folder = TemporaryFolder()

    /** AES-256-GCM under a software key, as `KeystoreSeal` seals under its Keystore key, which the JVM has no store for. */
    private class SoftwareSeal(var key: SecretKey = fresh()) : PhoneGlanceStore.Seal {
        override fun seal(plain: ByteArray): ByteArray {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key) }
            return cipher.iv + cipher.doFinal(plain)
        }

        override fun open(sealed: ByteArray): ByteArray? = try {
            Cipher.getInstance("AES/GCM/NoPadding").run {
                init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, sealed, 0, 12))
                doFinal(sealed, 12, sealed.size - 12)
            }
        } catch (_: AEADBadTagException) { null }

        companion object {
            fun fresh(): SecretKey = KeyGenerator.getInstance("AES").apply { init(256) }.generateKey()
        }
    }

    private val home = PhoneJson.parse(File(System.getProperty("infinitary.iosFixtures"), "PhoneProjectFocus.generated.json").readText())
    private val studio = PhoneGlance.Computer("c2VwYXJhdGUtc3R1ZGlvLXBpbg", "Studio")
    private val facts = PhoneGlance.of(studio, PhoneBoard.read(home["board"]!!), home["cards"].list.map(PhoneCard::read), at = 0.0, colors = null)
    private val seal = SoftwareSeal()
    private val store by lazy { PhoneGlanceStore(folder.root, seal) }
    private var redraws = 0
    private var now = 1_793_984_460_000L
    private val writer by lazy {
        // Each save runs at once here; the order of saves that wait is `PhoneGlanceSavesTest`'s.
        PhoneGlanceWriter(PhoneGlanceSaves(store, run = { it() }, redraw = { redraws += 1 }), now = { now })
    }

    // The brief: the record stays out of backups and is sealed, so no card title sits readable in the app's files.
    @Test fun theRecordIsSealedInTheNoBackupFolder() {
        writer.shown(facts, heard = 1_793_984_400_000L)
        val file = File(folder.root, "glance-app.sealed")
        assertTrue(file.exists())
        assertFalse(String(file.readBytes(), Charsets.ISO_8859_1).contains("Answer the harbour master"))
        assertEquals(facts.copy(at = 1_793_984_400_000.0), store.read(PhoneGlance.Slot.App))
    }

    // A record the key no longer opens, as after Android cleared the app's keys, reads as none and is let go.
    @Test fun aRecordTheKeyNoLongerOpensReadsAsNone() {
        writer.shown(facts, heard = 1_793_984_400_000L)
        seal.key = SoftwareSeal.fresh()
        assertNull(store.read(PhoneGlance.Slot.App))
        assertFalse(File(folder.root, "glance-app.sealed").exists())
    }

    // iOS's PhoneGlanceWriter: the stamp is when the computer was last heard, never later than now, and a board the
    // session never heard writes nothing.
    @Test fun theStampIsWhenTheComputerWasLastHeard() {
        writer.shown(facts, heard = null)
        assertNull(store.read(PhoneGlance.Slot.App))
        assertEquals(0, redraws)
        writer.shown(facts, heard = 1_793_984_400_000L)
        assertEquals(1_793_984_400_000.0, store.read(PhoneGlance.Slot.App)!!.at, 0.0)
        // A clock that ran back behind the last hearing stamps now.
        now = 1_793_984_300_000L
        writer.shown(facts, heard = 1_793_984_400_000L)
        assertEquals(1_793_984_300_000.0, store.read(PhoneGlance.Slot.App)!!.at, 0.0)
    }

    // The brief's battery rule: the widget redraws on changes, so the same facts at the same time redraw it once.
    @Test fun theSameFactsRedrawOnce() {
        writer.shown(facts, heard = 1_793_984_400_000L)
        writer.shown(facts, heard = 1_793_984_400_000L)
        assertEquals(1, redraws)
        writer.shown(facts.copy(waiting = facts.waiting - 1), heard = 1_793_984_400_000L)
        assertEquals(2, redraws)
    }

    // The brief: leaving or forgetting the computer shown clears the record, the push slot with it.
    @Test fun noneNamesNoComputerAndEmptiesThePushSlot() {
        writer.shown(facts, heard = 1_793_984_400_000L)
        runBlocking { writer.pushed(facts.copy(at = 1_793_984_450_000.0)) }
        assertEquals(1_793_984_450_000.0, store.read(PhoneGlance.Slot.Push)!!.at, 0.0)
        writer.none()
        val app = store.read(PhoneGlance.Slot.App)!!
        assertNull(app.computer)
        assertEquals(emptyList<PhoneGlance.Card>(), app.cards)
        assertNull(store.read(PhoneGlance.Slot.Push))
        assertNull(store.shown()?.computer)
    }

    // Forgetting a computer the app does not show keeps the record of the one it shows.
    @Test fun forgettingAnotherComputerKeepsTheOneShown() {
        writer.shown(facts, heard = 1_793_984_400_000L)
        writer.forgot("b3RoZXItY29tcHV0ZXItcGlu")
        assertEquals(studio, store.read(PhoneGlance.Slot.App)!!.computer)
        writer.forgot(studio.pin)
        assertNull(store.read(PhoneGlance.Slot.App)!!.computer)
    }

    // docs/phone-push.md, "What the widget is told": a push's newer facts of the computer shown are drawn.
    @Test fun aPushesNewerFactsAreDrawn() {
        writer.shown(facts, heard = 1_793_984_400_000L)
        val pushed = facts.copy(at = 1_793_984_450_000.0, waiting = facts.waiting + 1)
        runBlocking { writer.pushed(pushed) }
        assertEquals(2, redraws)
        assertEquals(facts.waiting + 1, store.shown()!!.waiting)
    }
}
