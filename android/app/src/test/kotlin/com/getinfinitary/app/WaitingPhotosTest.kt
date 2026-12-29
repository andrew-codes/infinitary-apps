package com.getinfinitary.app

import android.app.Application
import android.view.KeyEvent
import android.view.View
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertHeightIsEqualTo
import androidx.compose.ui.test.assertIsFocused
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.assertWidthIsEqualTo
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performScrollToNode
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.unit.dp
import com.getinfinitary.kit.PhoneRequest
import com.getinfinitary.kit.StandInComputer
import com.getinfinitary.kit.get
import com.getinfinitary.kit.list
import com.getinfinitary.kit.text
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * INF-14048's approved plan, after a user forgot which screenshot an unsent message held: a tap on a photo waiting in the
 * message box, a card's field or a task's steer box opens it full screen, and only the cross on its corner removes it.
 * The viewer pages that box's photos and takes the shown one out, and the chip opens with Enter or Space and closes with Escape.
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class WaitingPhotosTest : PhoneScreenFixture() {
    private fun shown(tag: String) = compose.onAllNodesWithTag(tag, useUnmergedTree = true).fetchSemanticsNodes().size

    private fun viewerIsOpen() = shown("card-picture-viewer") == 1

    // ---- The row itself

    private val photos = mutableStateListOf<PhonePhoto>()
    private lateinit var window: View

    /** A row holding [count] screenshots of this screen, as a person's message box would. */
    private fun row(count: Int) {
        compose.setContent {
            window = LocalView.current
            PhoneLook(dark = false) {
                Column(Modifier.fillMaxSize().background(LocalPalette.current.surface).padding(16.dp)) {
                    PhotoChips(photos, "photo-chip") { photos.remove(it) }
                    for (hour in 1..24) Text("Tide at the north entrance, hour $hour", color = LocalPalette.current.text)
                }
            }
        }
        val screenshot = compose.onRoot().captureToImage().asAndroidBitmap()
        compose.runOnIdle { repeat(count) { photos.add(PhonePhoto.of(screenshot)) } }
        compose.waitForIdle()
    }

    @Test fun aTapOpensThatPhotoAndDoneKeepsEveryPhoto() {
        row(3)
        val before = photos.map { it.id }
        compose.onAllNodesWithTag("photo-chip")[1].performClick()
        compose.onNodeWithTag("viewer-title").assertTextEquals("Pictures not sent yet")
        compose.onNodeWithTag("picture-position").assertTextEquals("2 of 3")
        compose.onNodeWithTag("picture-next").performClick()
        compose.onNodeWithTag("picture-position").assertTextEquals("3 of 3")
        compose.onNodeWithTag("viewer-done").performClick()
        assertEquals(0, shown("card-picture-viewer"))
        assertEquals(before, photos.map { it.id })
    }

    @Test fun theCrossIsItsOwnControlAndRemovesOnlyItsPhoto() {
        row(3)
        val (first, _, last) = photos.map { it.id }
        val cross = compose.onAllNodesWithTag("photo-chip-remove")[1]
        cross.assertContentDescriptionEquals("Remove photo").assertWidthIsEqualTo(48.dp).assertHeightIsEqualTo(48.dp)
        cross.performClick()
        assertEquals(listOf(first, last), photos.map { it.id })
        assertEquals(0, shown("card-picture-viewer"))
    }

    @Test fun removeFromMessageShowsTheNextPhotoThenTheOneBeforeAndClosesOnTheLast() {
        row(3)
        val (first, _, last) = photos.map { it.id }
        compose.onAllNodesWithTag("photo-chip")[1].performClick()
        compose.onNodeWithTag("picture-remove").assertTextEquals("Remove from message").performClick()
        assertEquals(listOf(first, last), photos.map { it.id })
        compose.onNodeWithTag("picture-position").assertTextEquals("2 of 2")
        compose.onNodeWithTag("picture-remove").performClick()
        assertEquals(listOf(first), photos.map { it.id })
        assertEquals("The one before shows at the end", 1, shown("card-picture-viewer"))
        compose.onNodeWithTag("picture-remove").performClick()
        assertEquals(emptyList<String>(), photos.map { it.id })
        assertEquals(0, shown("card-picture-viewer"))
    }

    @Test fun enterOrSpaceOpensTheFocusedPhotoAndEscapeGivesTheFocusBack() {
        row(3)
        leaveTouchMode(window)
        compose.onAllNodesWithTag("photo-chip")[2].performSemanticsAction(SemanticsActions.RequestFocus)
        press(window, KeyEvent.KEYCODE_ENTER)
        compose.onNodeWithTag("picture-position").assertTextEquals("3 of 3")
        press(viewerWindow(), KeyEvent.KEYCODE_ESCAPE)
        assertEquals(0, shown("card-picture-viewer"))
        compose.onAllNodesWithTag("photo-chip")[2].assertIsFocused()
        picture("waiting-photos-focused")
        press(window, KeyEvent.KEYCODE_TAB)
        compose.onAllNodesWithTag("photo-chip-remove")[2].assertIsFocused()
        press(window, KeyEvent.KEYCODE_TAB, KeyEvent.META_SHIFT_ON)

        // The photo that opened the viewer is gone, so the focus goes to the one shown as it closed.
        press(window, KeyEvent.KEYCODE_SPACE)
        leaveTouchMode(viewerWindow())
        compose.onNodeWithTag("picture-remove").performSemanticsAction(SemanticsActions.RequestFocus)
        press(viewerWindow(), KeyEvent.KEYCODE_ENTER)
        compose.onNodeWithTag("picture-position").assertTextEquals("2 of 2")
        press(viewerWindow(), KeyEvent.KEYCODE_ESCAPE)
        compose.onAllNodesWithTag("photo-chip")[1].assertIsFocused()
    }

    /** The viewer's own window, which the system hands its keys to while it is open. */
    private fun viewerWindow(): View = org.robolectric.shadows.ShadowDialog.getLatestDialog().window!!.decorView

    // ---- Each box that holds photos, pictured as docs/testing.md asks

    /** Two photos wait in a box: a tap on the second opens it there, Done keeps both, and its cross takes it out. */
    private fun tapLooksAndCrossRemoves(chip: String) {
        compose.onAllNodesWithTag(chip)[1].performClick()
        compose.onNodeWithTag("picture-position").assertTextEquals("2 of 2")
        compose.onNodeWithTag("viewer-done").performClick()
        assertEquals(2, shown(chip))
        compose.onAllNodesWithTag("$chip-remove")[1].performClick()
        compose.waitForIdle()
        assertEquals(1, shown(chip))
        assertEquals(false, viewerIsOpen())
    }

    /** The cross stands on a 20 dp disc at its touch area's start: the disc shows above the mark, whose strokes meet in its middle. */
    private fun crossIsDrawnIn(palette: PhonePalette) {
        val drawn = compose.onAllNodesWithTag("photo-chip-remove")[0].captureToImage().toPixelMap()
        val density = context.resources.displayMetrics.density
        fun at(x: Int, y: Int) = drawn[(x * density).toInt(), (y * density).toInt()].toArgb()
        assertEquals("the cross's disc", palette.surface.toArgb(), at(10, 3))
        assertEquals("the cross's mark", palette.text.toArgb(), at(10, 10))
    }

    private fun messageBox(dark: Boolean) {
        inReach(StandInComputer(), dark = dark)
        copyAScreenshot()
        compose.onNodeWithTag("message-input").performSemanticsAction(SemanticsActions.PasteText)
        until { shown("photo-chip") == 1 }
        compose.onNodeWithTag("tab-tasks").performClick()
        copyAScreenshot()
        compose.onNodeWithTag("tab-home").performClick()
        compose.onNodeWithTag("message-input").performSemanticsAction(SemanticsActions.PasteText)
        until { shown("photo-chip") == 2 }
        crossIsDrawnIn(if (dark) PhonePalette.Dark else PhonePalette.Light)
        picture("waiting-photos-message-" + if (dark) "dark" else "light")
        tapLooksAndCrossRemoves("photo-chip")
    }

    @Test fun theMessageBoxsPhotosOpenInLight() = messageBox(dark = false)

    @Test fun theMessageBoxsPhotosOpenInDark() = messageBox(dark = true)

    @Test fun aCardsFieldsPhotosOpen() {
        val computer = MergeCardFixture.computer()
        inReach(computer, cards = MergeCardFixture.cards)
        val reply = hasTestTag("card-reply") and hasAnyAncestor(hasTestTag("card-${MergeCardFixture.CARD_ID}"))
        until { computer.answer(MergeCardFixture.cards); compose.onAllNodes(reply).fetchSemanticsNodes().isNotEmpty() }
        for (count in 1..2) {
            copyAScreenshot()
            compose.onNode(reply).performScrollTo().performSemanticsAction(SemanticsActions.PasteText)
            until { shown("reply-photo-chip") == count }
        }
        picture("waiting-photos-card")
        tapLooksAndCrossRemoves("reply-photo-chip")
    }

    @Test fun aTasksSteerBoxsPhotosOpen() {
        val board = StandInComputer.recorded("PhoneTaskList.generated.json")["readings"].list.single { it["name"].text == "several projects" }["board"]!!
        val task = board["tasks"].list.first { it["activity"].text == "running" && it["waitingCardId"].text == null }
        val id = task["id"].text!!
        val computer = StandInComputer(mapOf(PhoneRequest.`board`.raw to board, PhoneRequest.`detail`.raw to task))
        inReach(computer)
        compose.onNodeWithTag("tab-tasks").performClick()
        compose.onNodeWithTag("tasks-list").performScrollToNode(hasTestTag("task-$id"))
        compose.onNodeWithTag("task-$id").performClick()
        compose.onNodeWithTag("record-tab-crewmate").performClick()
        until { computer.answer(); shown("steer-box") == 1 }
        for (count in 1..2) {
            copyAScreenshot()
            compose.onNodeWithTag("steer-box").performSemanticsAction(SemanticsActions.PasteText)
            until { shown("steer-photo-chip") == count }
        }
        picture("waiting-photos-steer")
        tapLooksAndCrossRemoves("steer-photo-chip")
    }
}
