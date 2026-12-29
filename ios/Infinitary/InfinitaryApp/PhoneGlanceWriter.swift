import InfinitaryKit
import SwiftUI
import UIKit
import WidgetKit

/// INF-7417, piece 1 of INF-7404's approved plan (docs/ios.md, "The Home Screen widget"): the app's slot of the widget's
/// record. While a computer shows and its board is read, each change of what Home shows writes the slot and asks iOS
/// to draw the widget again; leaving or forgetting the computer shown, or showing none, writes a record that names no
/// computer, so the widget keeps no card of a computer the phone let go of.
@MainActor final class PhoneGlanceWriter {
    /// The colors last drawn, kept for a record that names no computer.
    private(set) var colors: PhoneGlance.Colors?
    /// The Keychain and iOS's widget service each answer another process's call, so both are asked off the main thread.
    private let saves: PhoneGlanceSaves

    init(saves: PhoneGlanceSaves? = nil) {
        let line = DispatchQueue(label: "infinitary.widget-record", qos: .utility)
        self.saves = saves ?? PhoneGlanceSaves(run: { line.async(execute: $0) }, redraw: { WidgetCenter.shared.reloadAllTimelines() })
    }

    /// Writes `facts`, what Home shows of the computer shown, stamped with when that computer was last heard: a write
    /// made while it is out of reach, or as the app leaves, never tells the widget old facts were true just now.
    /// `leaving` keeps the app awake until the record is written, since iOS may suspend it right after.
    func shown(_ facts: PhoneGlance, heard: Date?, now: Date = Date(), leaving: Bool = false) {
        if let colors = facts.colors { self.colors = colors }
        // A board the session never heard has no time its facts were true; the last record stays, with its own.
        guard let heard else { return }
        var record = facts
        record.at = min(heard, now).timeIntervalSince1970
        saves.add(.shown(record), done: leaving ? Self.awake() : nil)
    }

    /// No computer shows: the widget says to open Infinitary, and the push slot is emptied (`PhoneGlanceStore.showNone`).
    func none(now: Date = Date()) {
        saves.add(.none(.none(at: now.timeIntervalSince1970, colors: colors)), done: Self.awake())
    }

    /// A computer the app does not show was forgotten: the widget's record lets go of it (`PhoneGlanceStore.forgot`).
    /// A slot the Keychain cannot read or empty now is replaced by the next record of the computer shown or by `none`.
    func forgot(computer pin: String, now: Date = Date()) {
        saves.add(.forgot(pin, none: .none(at: now.timeIntervalSince1970, colors: colors)), done: Self.awake())
    }

    /// A withdrawal's facts for the computer shown (`PhoneGlanceStore.keepPushed`), in line with the app's own changes.
    func pushed(_ glance: PhoneGlance) { saves.add(.pushed(glance), done: Self.awake()) }

    /// Keeps iOS from suspending the app until the block it returns runs: a computer's titles must leave the record even
    /// when the person leaves the app at once, and a withdrawal may arrive while it is in the background.
    private static func awake() -> @Sendable () -> Void {
        let task = UIApplication.shared.beginBackgroundTask(withName: "Widget record") // i18n-exempt: iOS's own log only
        return { Task { @MainActor in UIApplication.shared.endBackgroundTask(task) } }
    }

    /// The app's colors in each base, as the window draws them under the phone's own Theme: a look that sets its base
    /// draws in that base whatever the device's appearance, so both of the record's palettes hold it.
    static func colors(_ look: PhoneLook) -> PhoneGlance.Colors {
        func palette(_ base: UIUserInterfaceStyle) -> PhoneGlance.Palette {
            let traits = UITraitCollection { traits in
                traits.userInterfaceStyle = look.style == .unspecified ? base : look.style
                traits[PhoneColorThemeTrait.self] = look.traitValue
            }
            let p = PhoneTheme.palette(traits)
            return PhoneGlance.Palette(background: hex(p.background), surface: hex(p.surface), line: hex(p.line), text: hex(p.text),
                                       secondary: hex(p.secondary), muted: hex(p.muted), accent: hex(p.accent), hot: hex(p.hot),
                                       wire: hex(p.wire), wireDim: hex(p.wireDim))
        }
        return PhoneGlance.Colors(dark: palette(.dark), light: palette(.light))
    }

    static func hex(_ color: UIColor) -> String {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        color.getRed(&r, green: &g, blue: &b, alpha: &a)
        func byte(_ x: CGFloat) -> String { String(format: "%02x", Int((min(max(x, 0), 1) * 255).rounded())) }
        return "#" + byte(r) + byte(g) + byte(b) + byte(a)
    }
}

/// Watches what the widget shows of the computer shown, apart from Home's own views, so a change of it redraws only
/// this empty view. Leaving the app writes the record again, stamped with the last time the computer was heard.
struct PhoneGlanceWatch: View {
    let session: ReadOnlySession
    let writer: PhoneGlanceWriter
    @Environment(PhoneAppearance.self) private var appearance: PhoneAppearance?
    @Environment(\.scenePhase) private var phase

    var body: some View {
        let facts = Self.facts(session, colors: appearance.map { PhoneGlanceWriter.colors($0.look) })
        Color.clear.frame(width: 0, height: 0).accessibilityHidden(true)
            .onChange(of: facts, initial: true) { _, facts in if let facts { writer.shown(facts, heard: session.heardAt) } }
            .onChange(of: phase) { _, phase in
                if phase == .background, let facts { writer.shown(facts, heard: session.heardAt, leaving: true) }
            }
    }

    /// What the widget shows of `session`'s computer, drawn in `colors`. It reads the session's record and never its
    /// board, which changes at every push while the crew works: a body reading the board would run again over every
    /// task at each one, on the main thread (docs/ios.md, "Smooth while the crew works").
    static func facts(_ session: ReadOnlySession, colors: PhoneGlance.Colors?) -> PhoneGlance? {
        guard var facts = session.glance else { return nil }
        facts.colors = colors
        return facts
    }
}

/// INF-7417: a widget tap that opens a place in the app rather than a card: a working task's record in Tasks, Home ready
/// to type, or Home. The workspace of the computer it names takes it once and lets the model drop it.
struct PhoneGlanceOpening: Equatable {
    enum Place: Equatable { case task(String), message, home }
    let place: Place
    let id = UUID()
    var taken: @MainActor () -> Void = {}
    static func == (a: Self, b: Self) -> Bool { a.id == b.id }
}

extension EnvironmentValues {
    @Entry var phoneGlanceOpening: PhoneGlanceOpening? = nil
}
