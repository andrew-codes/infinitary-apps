package com.getinfinitary.app

import android.app.Application
import com.getinfinitary.kit.PhoneFormats
import com.getinfinitary.kit.PhoneGlanceSaves
import com.getinfinitary.kit.PhoneWords
import kotlinx.coroutines.MainScope
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import java.util.concurrent.Executors

/**
 * The process: the kit reads its words from the app's resources and its dates' patterns from Android's, and one
 * PhoneHome and its card alerts outlive each activity.
 */
class PhoneApp : Application() {
    lateinit var home: PhoneHome
        private set
    lateinit var appearance: PhoneAppearance
        private set
    lateinit var alerts: CardAlerts
        private set
    /** The home screen widget's record, which the app and sealed pushes write (docs/android.md, "The home screen widget"). */
    lateinit var glance: PhoneGlanceWriter
        private set
    lateinit var foldPrefs: PhoneFoldPrefs
        private set
    /** The system's question before each Secrets approval, asked in whichever window is on screen. */
    val approvalPrompt = ApprovalPrompt()
    /** This phone's one Secrets approval key, which every computer it joined enrolls on its own. */
    val approvalKeys by lazy { KeystoreApprovalKeys(this, approvalPrompt) }

    override fun onCreate() {
        super.onCreate()
        PhoneWords.source = ResourceWords(resources, packageName)
        // Every copy an opened card file left when the app was last closed over its viewer.
        CardFileViewer.store(this).sweep()
        PhoneFormats.skeletons = { skeleton, locale -> android.text.format.DateFormat.getBestDateTimePattern(locale, skeleton) }
        appearance = PhoneAppearance(PreferencesSaved(this))
        foldPrefs = PhoneFoldPrefs(PreferencesSaved(this))
        alerts = CardAlerts(this)
        val scope = MainScope()
        // Each write of the widget's record redraws the widget and offers its waiting cards as app shortcuts.
        val line = Executors.newSingleThreadExecutor { work -> Thread(work, "widget-record") }
        glance = PhoneGlanceWriter(PhoneGlanceSaves(PhoneGlanceStore(noBackupFilesDir), run = { work -> line.execute(work) }, redraw = {
            scope.launch { InfinitaryWidget.redraw(this@PhoneApp) }
            scope.launch { CardShortcuts.follow(this@PhoneApp) }
        }))
        alerts.glanced = glance::pushed
        val colors = combine(appearance.look, appearance.ownThemes) { look, _ -> PhoneGlanceWriter.colors(appearance, look) }
            .stateIn(scope, SharingStarted.Eagerly, PhoneGlanceWriter.colors(appearance, appearance.look.value))
        val version = packageManager.getPackageInfo(packageName, 0).versionName
        scope.launch { InfinitaryWidget.publishPreview(this@PhoneApp, version) }
        home = PhoneHome(
            this, scope, version,
            alerts = alerts, prompt = approvalPrompt, approvals = approvalKeys, glance = glance, glanceColors = colors,
        )
    }
}
