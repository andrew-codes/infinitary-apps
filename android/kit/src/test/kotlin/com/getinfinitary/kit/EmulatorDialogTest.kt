package com.getinfinitary.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The Play listing capture goes on past the hosted emulator's own crash and ANR dialogs and stops at one of the app it
 * photographs: Play services' crash dialog failed the ru-RU medium tablet capture of Android run 51188043611.
 */
class EmulatorDialogTest {
    @Test fun closesPlayServicesCrashDialog() = assertEquals(
        EmulatorDialog("com.google.android.gms", "aerr_close"),
        // The focused window that run's capture reported when it gave up.
        EmulatorDialog.inFront(listOf("  mCurrentFocus=Window{67b327e u0 Application Error: com.google.android.gms}")),
    )

    @Test fun waitsOnSystemUiAnr() = assertEquals(
        EmulatorDialog("com.android.systemui", "aerr_wait"),
        // A Play medium tablet emulator's focused window soon after its cold start on a hosted runner.
        EmulatorDialog.inFront(listOf("  mCurrentFocus=Window{8518059 u0 Application Not Responding: com.android.systemui}")),
    )

    @Test fun stopsAtTheAppsOwnDialogs() {
        for (title in listOf("Application Error", "Application Not Responding")) {
            val window = "  mCurrentFocus=Window{67b327e u0 $title: com.getinfinitary.app}"
            val refusal = assertThrows(IllegalStateException::class.java) { EmulatorDialog.inFront(listOf(window)) }
            assertTrue(refusal.message, window in refusal.message.orEmpty())
        }
    }
}
