package com.getinfinitary.kit

/**
 * A hosted emulator's own crash and ANR dialogs, read from `dumpsys window displays`' `mCurrentFocus=` lines: Android
 * titles those windows `Application Error: <process>` and `Application Not Responding: <process>`. The Play listing
 * capture presses [button] to go on past one, and stops at a dialog of any other process, the app it photographs above all.
 */
data class EmulatorDialog(val process: String, val button: String) {
    companion object {
        private val emulatorProcesses = setOf("com.android.systemui", "com.google.android.apps.nexuslauncher", "com.google.android.gms")

        // A not-responding process can recover once it is waited for; a crashed one is already gone, so its dialog only closes.
        private val buttons = listOf("Application Not Responding" to "aerr_wait", "Application Error" to "aerr_close")

        /** The dialog those focused windows show, or null when none shows a crash or ANR dialog. */
        fun inFront(focus: List<String>): EmulatorDialog? {
            val dialogs = focus.mapNotNull { window ->
                buttons.firstNotNullOfOrNull { (title, button) ->
                    window.substringAfter(" $title: ", "").trimEnd().removeSuffix("}").ifEmpty { null }?.let { EmulatorDialog(it, button) }
                }
            }
            if (dialogs.isEmpty()) return null
            check(dialogs.size == 1 && dialogs.single().process in emulatorProcesses) {
                "An unexpected crash or ANR dialog is in front: $focus"
            }
            return dialogs.single()
        }
    }
}
