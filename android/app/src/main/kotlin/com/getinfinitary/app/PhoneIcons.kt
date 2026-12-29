package com.getinfinitary.app

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.addPathNodes
import androidx.compose.ui.unit.dp

/** The Lucide symbols the app draws, as the design skill names them: 24-unit strokes, 2 wide, round caps and joins. */
object PhoneIcons {
    private fun lucide(name: String, vararg paths: String, mirrored: Boolean = false): ImageVector {
        val builder = ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f, autoMirror = mirrored)
        for (path in paths) {
            builder.addPath(
                pathData = addPathNodes(path), fill = null, stroke = SolidColor(Color.Black), strokeLineWidth = 2f,
                strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round,
            )
        }
        return builder.build()
    }

    val scan = lucide("scan", "M3 7V5a2 2 0 0 1 2-2h2", "M17 3h2a2 2 0 0 1 2 2v2", "M21 17v2a2 2 0 0 1-2 2h-2", "M7 21H5a2 2 0 0 1-2-2v-2")
    val clipboard = lucide(
        "clipboard", "M9 2h6a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1z",
        "M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2",
    )
    val chevronRight = lucide("chevron-right", "m9 18 6-6-6-6")
    /**
     * A row's arrow to the page it opens points the way a line reads, so a right-to-left language turns it over, as the
     * iPhone's `PhoneSymbol.rowChevron` does; [chevronRight] never turns over by itself.
     */
    val rowChevron = lucide("chevron-right", "m9 18 6-6-6-6", mirrored = true)
    /** Point at's outline pointer, the Mac's own (`AnnotationControls.tsx`). */
    val pointer = lucide("mouse-pointer", "m4 4 7.07 17 2.51-7.39L21 11.07 4 4z")
    val chevronLeft = lucide("chevron-left", "m15 18-6-6 6-6")
    /**
     * A way back's arrow points toward the side it returns to, so a right-to-left language turns it over, as the iPhone's
     * `chevron.backward` and Settings' turned-over row chevron do; [chevronLeft] never turns over by itself.
     */
    val backChevron = lucide("chevron-left", "m15 18-6-6 6-6", mirrored = true)
    val settings = lucide("settings-2", "M20 7h-9", "M14 17H5", "M20 17a3 3 0 1 1-6 0a3 3 0 1 1 6 0z", "M10 7a3 3 0 1 1-6 0a3 3 0 1 1 6 0z")
    val info = lucide("info", "M22 12a10 10 0 1 1-20 0a10 10 0 1 1 20 0z", "M12 16v-4", "M12 8h.01")
    val minus = lucide("minus", "M5 12h14")
    val plus = lucide("plus", "M5 12h14", "M12 5v14")
    val handset = lucide(
        "phone",
        "M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z",
    )
    val handsetOff = lucide(
        "phone-off",
        "M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91",
        "M22 2 2 22",
    )
    val microphone = lucide("mic", "M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z", "M19 10v2a7 7 0 0 1-14 0v-2", "M12 19v3")
    val microphoneOff = lucide(
        "mic-off", "m2 2 20 20", "M18.89 13.23A7.12 7.12 0 0 0 19 12v-2", "M5 10v2a7 7 0 0 0 12 5",
        "M15 9.34V5a3 3 0 0 0-5.68-1.33", "M9 9v3a3 3 0 0 0 5.12 2.12", "M12 19v3",
    )
    val spoken = lucide("audio-lines", "M2 10v3", "M6 6v11", "M10 3v18", "M14 8v7", "M18 5v13", "M22 10v3")
    val send = lucide("arrow-up", "m5 12 7-7 7 7", "M12 19V5")
    // Lucide has no keyboard-down symbol: its keyboard, shortened to leave room under it for its chevron-down, stands in
    // for the iPhone's keyboard.chevron.compact.down.
    val keyboardDown = lucide(
        "keyboard-down", "M4 2h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z",
        "M6 6h.01", "M10 6h.01", "M14 6h.01", "M18 6h.01", "M8 11h8", "m8 19 4 3 4-3",
    )
    val play = lucide("play", "M6 3l14 9-14 9V3z")
    val pause = lucide("pause", "M6 4h4v16H6z", "M14 4h4v16h-4z")
    val replay = lucide("rotate-ccw", "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", "M3 3v5h5")
    val computer = lucide("monitor", "M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z", "M8 21h8", "M12 17v4")
    val close = lucide("x", "M18 6 6 18", "m6 6 12 12")
    val undo = lucide("undo-2", "M9 14 4 9l5-5", "M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11")
    val pencil = lucide(
        "pencil",
        "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z",
        "m15 5 4 4",
    )
    val at = lucide("at-sign", "M16 12a4 4 0 1 1-8 0a4 4 0 1 1 8 0z", "M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8")
    val copy = lucide(
        "copy", "M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2z",
        "M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2",
    )
    val search = lucide("search", "m21 21-4.34-4.34", "M19 11a8 8 0 1 1-16 0a8 8 0 1 1 16 0z")
    val filter = lucide("list-filter", "M3 6h18", "M7 12h10", "M10 18h4")
    val image = lucide(
        "image", "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z",
        "M11 9a2 2 0 1 1-4 0a2 2 0 1 1 4 0z", "m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21",
    )
    val check = lucide("check", "M20 6 9 17l-5-5")
    val fileText = lucide(
        "file-text", "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z", "M14 2v4a2 2 0 0 0 2 2h4", "M10 9H8", "M16 13H8", "M16 17H8",
    )
    val square = lucide("square", "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z")
    val squareCheck = lucide("square-check", "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z", "m9 12 2 2 4-4")
    val chevronDown = lucide("chevron-down", "m6 9 6 6 6-6")
    val chevronUp = lucide("chevron-up", "m18 15-6-6-6 6")
    val pin = lucide("pin", "M12 17v5", "M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z")
    val card = lucide("card", "M4.5 4h15a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-15a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z", "M7 10h10", "M7 14.5h5.5")
    val home = lucide(
        "house", "M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8",
        "M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z",
    )
    val tasks = lucide("list-checks", "m3 17 2 2 4-4", "m3 7 2 2 4-4", "M13 6h8", "M13 12h8", "M13 18h8")
    val activity = lucide("activity", "M22 12h-2.48a2 2 0 0 0-1.93 1.46l-2.35 8.36a.25.25 0 0 1-.48 0L9.24 2.18a.25.25 0 0 0-.48 0l-2.35 8.36A2 2 0 0 1 4.49 12H2")
    val panels = lucide("panels-top-left", "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z", "M3 9h18", "M9 21V9")
    val open = lucide("maximize-2", "M15 3h6v6", "M9 21H3v-6", "M21 3l-7 7", "M3 21l7-7")
    val restore = lucide("minimize-2", "m14 10 7-7", "M20 10h-6V4", "m3 21 7-7", "M4 14h6v6")
    // The panel stands on the leading side, so a right-to-left language draws these two from the right.
    val panelClose = lucide("panel-left-close", "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z", "M9 3v18", "m16 15-3-3 3-3", mirrored = true)
    val panelOpen = lucide("panel-left-open", "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z", "M9 3v18", "m14 9 3 3-3 3", mirrored = true)
    val list = lucide("list", "M3 12h.01", "M3 18h.01", "M3 6h.01", "M8 12h13", "M8 18h13", "M8 6h13")
    val clock = lucide("clock", "M22 12a10 10 0 1 1-20 0a10 10 0 1 1 20 0z", "M12 6v6l4 2")
    val chart = lucide("chart-column", "M3 3v16a2 2 0 0 0 2 2h16", "M18 17V9", "M13 17V5", "M8 17v-3")
    val dot = lucide("dot", "M13 12a1 1 0 1 1-2 0a1 1 0 1 1 2 0z")
    val ellipsis = lucide("ellipsis", "M13 12a1 1 0 1 1-2 0a1 1 0 1 1 2 0z", "M20 12a1 1 0 1 1-2 0a1 1 0 1 1 2 0z", "M6 12a1 1 0 1 1-2 0a1 1 0 1 1 2 0z")
    val flag = lucide("flag", "M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z", "M4 22v-7")

    /** A panel's header button's icon, the one nearest each desktop icon (`PhonePanelWords.headerIcons`). */
    fun panelHeader(icon: String) = when (icon) {
        "open" -> open
        "search" -> search
        "add" -> plus
        "list" -> list
        "note" -> fileText
        "filter" -> filter
        "clock" -> clock
        "chart" -> chart
        else -> dot
    }
}
