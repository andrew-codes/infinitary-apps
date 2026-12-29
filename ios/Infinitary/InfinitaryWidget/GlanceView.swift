import InfinitaryKit
import SwiftUI
import WidgetKit

/// The widget's three sizes, drawn as INF-7404's approved preview draws them. While cards wait each size lists them;
/// with none waiting it shows the first mate with its working crew; a phone that shows no computer says to open
/// Infinitary. Every size names the time its facts were true.
struct GlanceView: View {
    let glance: PhoneGlance?
    let now: Date
    @Environment(\.widgetFamily) private var family
    @Environment(\.colorScheme) private var scheme

    private var colors: GlanceColors { GlanceColors(glance?.colors, dark: scheme == .dark) }

    var body: some View {
        content
            .foregroundStyle(colors.text)
            .containerBackground(for: .widget) { colors.background }
            .environment(\.glanceColors, colors)
    }

    @ViewBuilder private var content: some View {
        if let glance, let computer = glance.computer {
            let facts = GlanceFacts(glance: glance, computer: computer, now: now)
            switch family {
            case .systemSmall: GlanceSmall(facts: facts)
            case .systemMedium: GlanceMedium(facts: facts)
            default: GlanceLarge(facts: facts)
            }
        } else {
            GlanceJoin()
        }
    }
}

/// The record read for drawing: its counts, rows and links, and the time its facts were true.
struct GlanceFacts {
    let glance: PhoneGlance
    let computer: PhoneGlance.Computer
    let now: Date

    var when: String { PhoneFormats.since(Date(timeIntervalSince1970: glance.at), now: now) }
    /// The large widget's corner: the computer's name and the time.
    var place: String { computer.name.isEmpty ? when : PhoneWords.row([computer.name, when]).joined() }
    /// Cards are listed while any task waits or any card is open, such as a first mate's note that waits with no task.
    var waiting: Bool { glance.waiting > 0 || !glance.cards.isEmpty }
    /// The headline is the Filter's total of tasks waiting on you, never the cards listed: one task can wait with
    /// several cards.
    var waitingCount: Int { glance.waiting }

    func link(_ card: PhoneGlance.Card) -> URL { PhoneGlanceLink.card(id: card.id, computer: computer.pin).url }
    func link(_ task: PhoneGlance.Task) -> URL { PhoneGlanceLink.task(id: task.id, computer: computer.pin).url }

    /// The cards a size shows and how many more Home holds open beyond them.
    func cards(_ limit: Int) -> (shown: [PhoneGlance.Card], more: Int) {
        let shown = Array(glance.cards.prefix(limit))
        return (shown, max(0, glance.open - shown.count))
    }
}

// MARK: - Sizes

/// Small: one tap target, the first waiting card or Home.
struct GlanceSmall: View {
    let facts: GlanceFacts
    @Environment(\.glanceColors) private var colors

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if facts.waiting {
                GlanceCount(count: facts.waitingCount)
                if let card = facts.glance.cards.first {
                    GlanceTitle(card: card, lines: 3).padding(.top, 8)
                }
            } else {
                GlanceFirstMate(working: facts.glance.working).frame(maxWidth: .infinity).frame(height: 72)
                Text(PhoneMessages.cardOverlayNothing()).font(GlanceFont.caption).foregroundStyle(colors.secondary)
                    .frame(maxWidth: .infinity).padding(.top, 6)
            }
            Spacer(minLength: 4)
            HStack(spacing: 6) {
                GlanceWorking(count: facts.glance.working)
                Spacer(minLength: 4)
                Text(facts.when).font(GlanceFont.micro).foregroundStyle(colors.muted).lineLimit(1)
            }
        }
        .modifier(GlanceURL(url: facts.glance.cards.first.map(facts.link) ?? PhoneGlanceLink.home.url))
    }
}

/// Medium: the count on the left, up to two waiting cards on the right; with none waiting, the first mate beside the
/// working tasks.
struct GlanceMedium: View {
    let facts: GlanceFacts
    @Environment(\.glanceColors) private var colors

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            VStack(alignment: .leading, spacing: 0) {
                if facts.waiting { GlanceCount(count: facts.waitingCount) }
                else { GlanceFirstMate(working: facts.glance.working).frame(maxWidth: .infinity, maxHeight: .infinity) }
                Spacer(minLength: 4)
                if facts.waiting { GlanceWorking(count: facts.glance.working).padding(.bottom, 4) }
                Text(facts.when).font(GlanceFont.micro).foregroundStyle(colors.muted).lineLimit(1)
            }
            .frame(width: 104, alignment: .leading)
            Rectangle().fill(colors.line).frame(width: 1)
            VStack(alignment: .leading, spacing: 6) {
                if facts.waiting {
                    let (shown, more) = facts.cards(2)
                    ForEach(shown, id: \.id) { card in
                        GlanceLink(url: facts.link(card)) { GlanceCardRow(card: card, lines: 2) }
                    }
                    if more > 0 {
                        Text(PhoneMessages.phoneWidgetMore(count: more)).font(GlanceFont.micro).foregroundStyle(colors.muted)
                    }
                } else {
                    Text(PhoneMessages.cardOverlayNothing()).font(GlanceFont.body)
                    GlanceWorking(count: facts.glance.working)
                    ForEach(facts.glance.tasks.prefix(2), id: \.id) { task in
                        GlanceLink(url: facts.link(task)) { GlanceTaskRow(task: task) }
                    }
                }
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .modifier(GlanceURL(url: PhoneGlanceLink.home.url))
    }
}

/// Large: up to three waiting cards, up to three working tasks and the message box.
struct GlanceLarge: View {
    let facts: GlanceFacts
    @Environment(\.glanceColors) private var colors

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .firstTextBaseline, spacing: 8) {
                if facts.waiting {
                    Text(facts.waitingCount.formatted(.number.locale(PhoneFormats.locale))).font(GlanceFont.count)
                    Text(PhoneMessages.phoneWorkStateWaitingOnYou()).font(GlanceFont.body)
                        .foregroundStyle(colors.secondary).lineLimit(1)
                } else {
                    Text(PhoneMessages.cardOverlayNothing()).font(GlanceFont.headline).lineLimit(1)
                }
                Spacer(minLength: 4)
                Text(facts.place).font(GlanceFont.micro).foregroundStyle(colors.muted).lineLimit(1)
            }
            if facts.waiting {
                let (shown, more) = facts.cards(3)
                ForEach(shown, id: \.id) { card in
                    GlanceLink(url: facts.link(card)) { GlanceCardRow(card: card, lines: 1) }
                }
                if more > 0 {
                    Text(PhoneMessages.phoneWidgetMore(count: more)).font(GlanceFont.micro).foregroundStyle(colors.muted)
                }
            } else {
                GlanceFirstMate(working: facts.glance.working).frame(maxWidth: .infinity).frame(height: 96)
            }
            Rectangle().fill(colors.line).frame(height: 1)
            GlanceWorking(count: facts.glance.working)
            ForEach(facts.glance.tasks, id: \.id) { task in
                GlanceLink(url: facts.link(task)) { GlanceTaskRow(task: task) }
            }
            Spacer(minLength: 0)
            // The captain's pick on INF-7404's preview, {"v":1,"largeMessageBox":true}: the large widget carries the
            // message box, which only opens Home ready to type.
            GlanceLink(url: PhoneGlanceLink.message.url) { GlanceMessageBox() }
        }
        .modifier(GlanceURL(url: PhoneGlanceLink.home.url))
    }
}

/// No computer shown: the first mate and a line saying to open Infinitary.
struct GlanceJoin: View {
    @Environment(\.glanceColors) private var colors
    @Environment(\.widgetFamily) private var family

    var body: some View {
        VStack(spacing: 8) {
            GlanceFirstMate(working: 0).frame(height: family == .systemLarge ? 140 : 72)
            Text(PhoneMessages.phoneWidgetJoin()).font(GlanceFont.caption).foregroundStyle(colors.secondary)
                .multilineTextAlignment(.center)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .modifier(GlanceURL(url: PhoneGlanceLink.home.url))
    }
}

// MARK: - Parts

struct GlanceCount: View {
    let count: Int
    @Environment(\.glanceColors) private var colors
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(count.formatted(.number.locale(PhoneFormats.locale))).font(GlanceFont.count).lineLimit(1).minimumScaleFactor(0.6)
            Text(PhoneMessages.phoneWorkStateWaitingOnYou()).font(GlanceFont.caption).foregroundStyle(colors.secondary)
                .lineLimit(2)
        }
    }
}

/// The working count beside the crew's ember dot, as Home's crew summary marks working.
struct GlanceWorking: View {
    let count: Int
    @Environment(\.glanceColors) private var colors
    var body: some View {
        HStack(spacing: 5) {
            Circle().fill(colors.hot).frame(width: 6, height: 6)
            Text(PhoneMessages.phoneWidgetWorking(count: count)).font(GlanceFont.micro).foregroundStyle(colors.secondary)
                .lineLimit(1)
        }
    }
}

struct GlanceTitle: View {
    let card: PhoneGlance.Card
    let lines: Int
    @Environment(\.glanceColors) private var colors
    var body: some View {
        (Text(card.key.map { $0 + " " } ?? "").font(GlanceFont.micro).foregroundStyle(colors.muted)
            + Text(card.title).font(GlanceFont.body).foregroundStyle(colors.text))
            .lineLimit(lines)
            // Card titles hide where iOS hides private facts, such as a widget on a locked phone's StandBy.
            .privacySensitive()
    }
}

struct GlanceCardRow: View {
    let card: PhoneGlance.Card
    let lines: Int
    @Environment(\.glanceColors) private var colors
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Circle().stroke(colors.accent, lineWidth: 1.5).frame(width: 7, height: 7)
            VStack(alignment: .leading, spacing: 1) {
                GlanceTitle(card: card, lines: lines)
                Text(asked).font(GlanceFont.micro).foregroundStyle(colors.muted).lineLimit(1)
            }
            Spacer(minLength: 0)
        }
        .contentShape(Rectangle())
    }

    private var asked: String {
        let ask = switch card.ask {
        case .merge: PhoneMessages.noticeReadyToMerge()
        case .decision: PhoneMessages.phoneRecordCardDecision()
        case .note: PhoneMessages.phoneRecordCardNote()
        }
        return card.project.map { "\(ask) · \($0)" } ?? ask
    }
}

struct GlanceTaskRow: View {
    let task: PhoneGlance.Task
    @Environment(\.glanceColors) private var colors
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
            Circle().fill(colors.hot).frame(width: 6, height: 6)
            let said = PhoneWords.row(key: task.key, title: task.title)
            (Text(said[0]).font(GlanceFont.micro).foregroundStyle(colors.muted)
                + Text(said[1]).font(GlanceFont.body).foregroundStyle(colors.text))
                .lineLimit(1).privacySensitive()
            Spacer(minLength: 0)
        }
        .contentShape(Rectangle())
    }
}

/// The message box as Home draws it; a tap opens Home ready to type, and the widget itself takes no words.
struct GlanceMessageBox: View {
    @Environment(\.glanceColors) private var colors
    var body: some View {
        HStack {
            Text(PhoneMessages.phoneComposerPlaceholder()).font(GlanceFont.body).foregroundStyle(colors.muted).lineLimit(1)
            Spacer(minLength: 4)
            Image(systemName: "arrow.up").font(.system(size: 12, weight: .semibold)).foregroundStyle(colors.secondary)
                .frame(width: 26, height: 26).background(colors.surface, in: Circle())
        }
        .padding(.leading, 14).padding(.trailing, 6).frame(height: 40)
        .overlay(Capsule().stroke(colors.line, lineWidth: 1))
    }
}

/// The app's type, the design skill's vendored faces, which the widget part carries in its own bundle.
enum GlanceFont {
    static let count = Font.custom("SpaceGrotesk-Light", size: 34)
    static let headline = Font.custom("SpaceGrotesk-Light", size: 17).weight(.semibold)
    static let body = Font.custom("SpaceGrotesk-Light", size: 14)
    static let caption = Font.custom("SpaceGrotesk-Light", size: 13)
    static let micro = Font.custom("JetBrainsMono-Regular", size: 10)
}
