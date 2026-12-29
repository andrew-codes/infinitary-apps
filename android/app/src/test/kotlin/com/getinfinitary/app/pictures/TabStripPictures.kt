package com.getinfinitary.app.pictures

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.getinfinitary.app.LocalPalette
import com.getinfinitary.app.PhoneIcons
import com.getinfinitary.app.PhoneLook
import com.getinfinitary.app.PhoneTab
import com.getinfinitary.app.PhoneTheme
import com.getinfinitary.app.TabStrip
import com.getinfinitary.app.floating
import dev.chrisbanes.haze.HazeState

/**
 * The top bar's tab strip with all four tabs, Panels lit, between the bar's 48 dp Settings and filter buttons on
 * phones 320, 360 and 411 dp wide. A phone this narrow is one column, so the bar never adds Fold panels there.
 */
@Composable
fun TabStripPicture() = PhoneLook {
    Column(
        Modifier.fillMaxSize().background(LocalPalette.current.background).padding(vertical = PhoneTheme.space4),
        verticalArrangement = Arrangement.spacedBy(PhoneTheme.space4),
    ) {
        for (width in listOf(320.dp, 360.dp, 411.dp)) PhoneBar(width)
    }
}

@Composable
private fun PhoneBar(width: Dp) {
    val palette = LocalPalette.current
    val haze = remember { HazeState() }
    Column(Modifier.padding(horizontal = PhoneTheme.space2)) {
        Text("${width.value.toInt()} dp", color = palette.secondary)
        Row(Modifier.width(width).padding(horizontal = PhoneTheme.space2), verticalAlignment = Alignment.CenterVertically) {
            SideButton(haze) { Icon(PhoneIcons.settings, contentDescription = null, tint = palette.text, modifier = Modifier.size(20.dp)) }
            Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                TabStrip(PhoneTab.entries, PhoneTab.Panels, haze, frosted = false, over = null) {}
            }
            SideButton(haze) { Icon(PhoneIcons.filter, contentDescription = null, tint = palette.text, modifier = Modifier.size(20.dp)) }
        }
    }
}

@Composable
private fun SideButton(haze: HazeState, icon: @Composable () -> Unit) {
    Box(Modifier.size(48.dp).floating(haze, CircleShape, LocalPalette.current, frosted = false), contentAlignment = Alignment.Center) { icon() }
}
