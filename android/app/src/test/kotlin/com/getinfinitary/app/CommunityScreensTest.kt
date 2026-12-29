package com.getinfinitary.app

import android.app.Application
import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import com.getinfinitary.kit.CommunityHome
import com.getinfinitary.kit.PhoneCommunity
import com.getinfinitary.kit.PhoneCommunityPage
import com.getinfinitary.kit.PhoneJson
import com.getinfinitary.kit.PhoneRequest
import kotlinx.serialization.json.JsonElement
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * INF-17153's approved plan, "Community on the phone apps": "A phone that may only read, or is out of reach, sends no
 * add; the link rows work without the computer." PhoneCommunityTest owns what is sent; this owns what the page offers.
 * Fixture: the page the Settings script answers for the phone check's shared list (tests/helpers/phoneSettings.ts).
 */
@RunWith(RobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(application = Application::class, sdk = [35], qualifiers = "w411dp-h891dp-xxhdpi")
class CommunityScreensTest : PhoneScreenFixture() {
    private val asked = mutableListOf<String>()

    private fun show(changes: Boolean, dark: Boolean = false) {
        val page = PhoneJson.format.decodeFromString(PhoneCommunityPage.serializer(), SHARED_PAGE)
        val home = object : CommunityHome {
            override suspend fun ask(channel: PhoneRequest, args: List<JsonElement>, waits: Boolean): JsonElement = error("Nothing is asked")
            override val canChange = changes
            override val name = mac.name
            override val reach = PhoneCommunity.Reach.Ready
        }
        val community = PhoneCommunity(home, script = null)
        compose.setContent {
            PhoneLook(dark = dark) {
                Column(
                    Modifier.fillMaxSize().background(LocalPalette.current.panel).verticalScroll(rememberScrollState()).padding(PhoneTheme.space4),
                ) { CommunityPage(page, community, changes) { asked += it } }
            }
        }
    }

    @Test fun addAsksForItsOwnItem() {
        show(changes = true)
        picture("settings-community-light")
        compose.onNodeWithTag("community-add-standup-notes").performClick()
        assertEquals(listOf("standup-notes"), asked)
    }

    @Test @Config(qualifiers = "+night") fun communityInDark() {
        show(changes = true, dark = true)
        picture("settings-community-dark")
        compose.onNodeWithTag("community-add-world-clocks").assertIsEnabled()
    }

    @Test @Config(qualifiers = WIDE) fun communityOnAWideTablet() {
        show(changes = true)
        picture("settings-community-wide")
        compose.onNodeWithTag("community-add-world-clocks").assertIsEnabled()
    }

    @Test fun addIsOffWhereNothingMayChangeAndALinkStillOpens() {
        show(changes = false)
        picture("settings-community-read-only")
        for (id in listOf("standup-notes", "world-clocks")) compose.onNodeWithTag("community-add-$id").assertIsNotEnabled()
        compose.onNodeWithTag("community-github").performScrollTo().performClick()
        val opened = shadowOf(context).nextStartedActivity
        assertEquals(Intent.ACTION_VIEW, opened?.action)
        // src/shared/releaseTracking.ts, STAR_PAGE_URL.
        assertEquals("https://github.com/infinitary-labs/infinitary-apps", opened?.dataString)
    }
}

private val SHARED_PAGE = """
{
  "summary": "Runbooks and panels people share",
  "shared": {
    "find": "Find a runbook or panel",
    "sections": [
      {
        "id": "runbook",
        "label": "Runbooks",
        "items": [
          {
            "id": "standup-notes",
            "name": "Standup notes",
            "by": "by ana-r · v1.0.0",
            "description": "Gathers what each task did yesterday into one morning note.",
            "add": {
              "label": "Add",
              "name": "Add Standup notes"
            }
          }
        ]
      },
      {
        "id": "panel",
        "label": "Panels",
        "items": [
          {
            "id": "tokyo-clock",
            "name": "Tokyo clock",
            "by": "by ana-r · v1.0.0",
            "description": "The time in Tokyo, in one quiet line.",
            "state": "Added"
          },
          {
            "id": "world-clocks",
            "name": "World clocks",
            "by": "by ana-r · v1.0.0",
            "description": "Four cities in one row.",
            "add": {
              "label": "Add",
              "name": "Add World clocks"
            },
            "error": "Its files could not be fetched. Try again later."
          }
        ]
      }
    ]
  },
  "links": {
    "label": "GitHub, Discord and X",
    "open": "Open",
    "rows": [
      {
        "id": "github",
        "title": "Infinitary on GitHub",
        "line": "Star the project to help other people find it.",
        "url": "https://github.com/infinitary-labs/infinitary-apps",
        "name": "Open GitHub"
      },
      {
        "id": "discord",
        "title": "Discord",
        "line": "Join to ask questions and see what people build.",
        "url": "https://discord.gg/Wsy2NpnZDu",
        "name": "Open Discord"
      },
      {
        "id": "x",
        "title": "X",
        "line": "Follow for news and new releases.",
        "url": "https://x.com/getinfinitary",
        "name": "Open X"
      }
    ]
  }
}
"""
