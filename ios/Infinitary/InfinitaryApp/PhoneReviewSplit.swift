import InfinitaryKit
import SwiftUI
import UIKit

/// A review button with its model menu, the Mac's `ReviewModelSplit`: one pill whose border wraps the words and a chevron,
/// parted by a hairline. A tap on the words presses the button; the chevron, and a long press on the words, open the menu.
struct PhoneReviewSplit: View {
    let id: String
    let label: String
    let kind: PhoneChoiceStyle.Kind
    let armed: Bool
    let sending: Bool
    /// Whether the keyboard's chord opens this button's menu.
    let keys: Bool
    let pick: PhoneReviewPick?
    /// Reads what the menu lists, each time it opens.
    let read: @MainActor () async throws -> PhoneJSON
    let choose: @MainActor (PhoneReviewPick?) -> Void
    let press: @MainActor () -> Void
    @State private var pressed = false
    @State private var chevron = PhoneMenuPress.Handle()
    @Environment(\.isEnabled) private var enabled

    /// The chevron's drawn half, inside a touch area of 44 points.
    private static let chevronWidth: CGFloat = 34
    private static let hairlineInset: CGFloat = 8

    private var words: Text {
        guard let pick else { return Text(label) }
        let parts = pick.words(button: label)
        let name = Text(parts.name).foregroundStyle(kind == .secondary || kind == .danger ? PhoneTheme.accent : PhoneChoiceFace.words(kind))
        return Text("\(Text(parts.before))\(name)\(Text(parts.after))")
    }
    private var spoken: String {
        guard let pick else { return label }
        let parts = pick.words(button: label)
        return parts.before + parts.name + parts.after
    }

    var body: some View {
        let menu = PhoneReviewMenu(label: label, actionID: id, pick: pick, read: read, choose: choose)
        HStack(spacing: 0) {
            HStack(spacing: 6) {
                words
                if sending { ProgressView().controlSize(.mini) }
            }
            .padding(.leading, PhoneTheme.space4).padding(.trailing, PhoneTheme.space3).padding(.vertical, PhoneTheme.space2)
            Image(systemName: "chevron.down").font(.system(size: 11, weight: .semibold))
                .foregroundStyle(kind == .secondary ? PhoneTheme.secondary : PhoneChoiceFace.words(kind))
                .frame(width: Self.chevronWidth).frame(maxHeight: .infinity)
                .overlay(alignment: .leading) {
                    Rectangle().fill(kind == .primary ? PhoneTheme.onAccent.opacity(0.35) : PhoneTheme.line)
                        .frame(width: 1).padding(.vertical, Self.hairlineInset)
                }
        }
        .fixedSize(horizontal: false, vertical: true)
        .modifier(PhoneChoiceFace(kind: kind, armed: armed, pressed: pressed))
        .accessibilityHidden(true)
        .overlay {
            HStack(spacing: 0) {
                PhoneMenuPress(label: spoken, value: armed ? PhoneMessages.uiCallArmed() : sending ? PhoneMessages.phoneCommonSending() : nil,
                               identifier: "card-action-\(id)", menu: menu, press: press) { pressed = $0 }
                PhoneMenuPress(label: PhoneMessages.cardReviewModelChevron(button: label), value: pick?.shown ?? PhoneMessages.recordModelMenuAuto(),
                               identifier: "review-model-\(id)", menu: menu, handle: chevron) { _ in }
                    .frame(width: 44)
            }
        }
        .background {
            if keys && enabled {
                Button(PhoneMessages.commandCardsReviewModel()) { chevron.open() }
                    .keyboardShortcut("2", modifiers: [.command, .option]).hidden()
            }
        }
    }
}

/// The menu's rows as UIKit draws them: Auto, then each level opening its Auto and its models. The levels are read from
/// the computer each time the menu opens.
struct PhoneReviewMenu {
    let label: String
    let actionID: String
    let pick: PhoneReviewPick?
    let read: @MainActor () async throws -> PhoneJSON
    let choose: @MainActor (PhoneReviewPick?) -> Void

    @MainActor func built() -> UIMenu {
        let levels = UIDeferredMenuElement.uncached { done in
            Task { @MainActor in done(await listed()) }
        }
        return UIMenu(title: PhoneMessages.cardReviewModelHead(button: label), children: [
            row(PhoneReviewModels.auto(pick)), UIMenu(options: .displayInline, children: [levels]),
        ])
    }

    @MainActor private func listed() async -> [UIMenuElement] {
        let listing: PhoneReviewModels.Listing
        do { listing = PhoneReviewModels.listing(try await read(), actionID: actionID, pick: pick) }
        catch { listing = .unread(error.localizedDescription) }
        switch listing {
        case .unread(let why):
            let unread = UIAction(title: PhoneMessages.recordModelMenuUnread(), subtitle: why, attributes: .disabled) { _ in }
            unread.accessibilityIdentifier = "review-model-unread"
            return [unread]
        case .levels(let levels):
            return levels.map { level in
                let models = UIMenu(options: .displayInline, children: level.models.map(row))
                let menu = UIMenu(title: level.title, subtitle: level.chosenTitle, image: Self.bars(level.id),
                                  children: [row(level.auto)] + (level.models.isEmpty ? [] : [models]))
                menu.accessibilityIdentifier = "review-model-level-\(level.id)"
                return menu
            }
        }
    }

    @MainActor private func row(_ row: PhoneReviewModels.Row) -> UIAction {
        // A tagged model that cannot take the run says both, its tag first.
        let under = row.detail.map { row.tagged ? "\(row.side ?? "")\n\($0)" : $0 } ?? row.side
        let action = UIAction(title: row.title, subtitle: under, attributes: row.enabled ? [] : .disabled,
                              state: row.chosen ? .on : .off) { _ in choose(row.pick) }
        action.accessibilityIdentifier = "review-model-\(row.id)"
        return action
    }

    /// A level's bars, in its color.
    @MainActor private static func bars(_ level: String) -> UIImage? {
        let drawing = ImageRenderer(content: PhoneSlotBars(slot: level)
            .environment(\.colorScheme, UITraitCollection.current.userInterfaceStyle == .dark ? .dark : .light))
        drawing.scale = UITraitCollection.current.displayScale
        return drawing.uiImage?.withRenderingMode(.alwaysOriginal)
    }
}

/// One half of a split button's touch area, over its drawing: a UIKit button, whose menu opens at once or, with a `press`,
/// on a long press, which then never presses. UIKit's own menu, since SwiftUI rebuilds an open one with the views around
/// it (`PhoneCardPagerButton`).
struct PhoneMenuPress: UIViewRepresentable {
    /// Opens the menu from the keyboard.
    @MainActor final class Handle {
        fileprivate weak var button: Button?
        func open() { button?.performPrimaryAction() }
    }

    let label: String
    let value: String?
    let identifier: String
    let menu: PhoneReviewMenu
    var press: (@MainActor () -> Void)?
    var handle: Handle?
    let highlighted: @MainActor (Bool) -> Void

    func makeUIView(context: Context) -> Button { Button() }

    func updateUIView(_ button: Button, context: Context) {
        handle?.button = button
        button.isEnabled = context.environment.isEnabled
        button.accessibilityIdentifier = identifier
        button.accessibilityLabel = label
        button.accessibilityValue = value
        button.press = press
        button.onHighlight = highlighted
        button.showsMenuAsPrimaryAction = press == nil
        button.show(menu)
    }

    func sizeThatFits(_ proposal: ProposedViewSize, uiView button: Button, context: Context) -> CGSize? {
        proposal.replacingUnspecifiedDimensions(by: CGSize(width: 44, height: 44))
    }

    final class Button: UIButton {
        var press: (@MainActor () -> Void)?
        var onHighlight: @MainActor (Bool) -> Void = { _ in }
        private var latest: PhoneReviewMenu?
        private var drawn: (label: String, pick: PhoneReviewPick?)?

        init() {
            super.init(frame: .zero)
            isPointerInteractionEnabled = true
            addAction(UIAction { [weak self] _ in self?.press?() }, for: .primaryActionTriggered)
        }

        @available(*, unavailable) required init?(coder: NSCoder) { nil }

        override var isHighlighted: Bool {
            didSet { if isHighlighted != oldValue { onHighlight(isHighlighted) } }
        }

        /// Sets a new menu only when what it draws changes, so a redraw around an open menu leaves it open.
        func show(_ next: PhoneReviewMenu) {
            latest = next
            guard drawn == nil || drawn?.label != next.label || drawn?.pick != next.pick else { return }
            drawn = (next.label, next.pick)
            menu = PhoneReviewMenu(label: next.label, actionID: next.actionID, pick: next.pick,
                                   read: { [weak self] in try await self?.latest?.read() ?? .null },
                                   choose: { [weak self] in self?.latest?.choose($0) }).built()
        }
    }
}
