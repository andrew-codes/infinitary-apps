import InfinitaryKit
import SwiftUI
import UIKit

/// One keyboard stop of a Settings page (docs/ios.md, "Settings pages in the computer's words"): a row or a control
/// the ring rests on. Return or Space presses it; the left and right arrows step it where it holds a choice.
struct PhoneStop {
    let id: String
    var press: (() -> Void)?
    var step: ((Int) -> Void)?
}

/// Where the ring is, handed to a page's rows; nowhere until a key is pressed.
struct PhoneStopRing: Equatable {
    let at: String?
}

/// A Settings page with its keys: the up and down arrows and Tab walk its stops in order and keep the one under the
/// ring in view, Return or Space presses it, the left and right arrows step it, and Esc goes back one page.
/// `active` is false while a text field on the page holds the keyboard.
/// `uncovered` names a stop the person's own choice on the page has just uncovered: the page brings it into view as
/// it appears, the way the arrows do, since a sheet shorter than the page would uncover it out of sight.
struct PhoneStopsPage<Content: View>: View {
    let stops: [PhoneStop]
    var active = true
    var uncovered: String?
    let back: () -> Void
    @ViewBuilder let content: (PhoneStopRing) -> Content
    @State private var at: String?
    @State private var browsing = false

    var body: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: PhoneTheme.space5) { content(PhoneStopRing(at: browsing ? at : nil)) }
                    .padding(PhoneTheme.space5).frame(maxWidth: .infinity, alignment: .leading)
            }
            // The page reuses the scene's native keyboard owner, as the Settings list does.
            .background(PhoneBrowsingKeys(active: active, returnOpens: true) { key in
                switch key {
                case .up: move(-1, proxy)
                case .down, .next: move(1, proxy)
                case .open: if browsing { current?.press?() }
                case .left: if browsing { current?.step?(-1) }
                case .right: if browsing { current?.step?(1) }
                case .stop: back()
                }
            })
            .onChange(of: uncovered) { _, stop in if let stop { show(stop, proxy) } }
        }
    }

    private var current: PhoneStop? { stops.first { $0.id == at } }

    private func move(_ offset: Int, _ proxy: ScrollViewProxy) {
        guard !stops.isEmpty else { return }
        let index = stops.firstIndex { $0.id == at }
        let next = browsing ? min(max((index ?? -1) + offset, 0), stops.count - 1) : index ?? 0
        browsing = true
        at = stops[next].id
        show(stops[next].id, proxy)
    }

    private func show(_ stop: String, _ proxy: ScrollViewProxy) {
        withAnimation(.easeOut(duration: PhoneTheme.fadeSeconds)) { proxy.scrollTo(stop, anchor: .center) }
    }
}

extension View {
    /// Marks a keyboard stop: the ring is drawn around it while the keyboard rests there, and arrows bring it into view.
    func phoneStop(_ id: String, _ ring: PhoneStopRing, outset: CGFloat = 0) -> some View {
        overlay {
            if ring.at == id {
                RoundedRectangle(cornerRadius: PhoneTheme.controlRadius)
                    .strokeBorder(PhoneTheme.accent, lineWidth: 1.5).padding(-outset)
                    .accessibilityIdentifier("phone-settings-ring-\(id)")
            }
        }
        .id(id)
    }
}

/// The computer's status dot (the design skill's StatusDot): one small dot a row, a hollow ring for nothing read yet.
struct PhoneDot: View {
    let tone: PhoneDotTone

    var body: some View {
        Circle().fill(tone == .ring ? Color.clear : Self.color(tone))
            .overlay { if tone == .ring { Circle().strokeBorder(PhoneTheme.secondary, lineWidth: 1) } }
            .frame(width: 8, height: 8).accessibilityHidden(true)
    }

    static func color(_ tone: PhoneDotTone) -> Color {
        switch tone {
        case .ok: PhoneTheme.ok
        case .warn: PhoneTheme.warning
        case .danger: PhoneTheme.danger
        case .idle, .ring: PhoneTheme.idle
        case .busy: PhoneTheme.hot
        case .captain: PhoneTheme.captain
        }
    }
}

struct PhoneSectionLabel: View {
    let words: String
    init(_ words: String) { self.words = words }
    var body: some View {
        Text(words).font(PhoneFont.micro).textCase(.uppercase).tracking(PhoneFont.labelTracking).foregroundStyle(PhoneTheme.secondary)
            .accessibilityAddTraits(.isHeader)
    }
}

/// A quiet line under a page or a group: what it is, or where the rest is done.
struct PhoneNoteLine: View {
    let words: String
    var color = PhoneTheme.secondary
    init(_ words: String, color: Color = PhoneTheme.secondary) { self.words = words; self.color = color }
    var body: some View {
        Text(words).font(PhoneFont.callout).foregroundStyle(color).fixedSize(horizontal: false, vertical: true)
    }
}

/// The name a page under a section leads with: a rule's, a project's, or a review's question. It wraps, so a long
/// name is read whole where the top bar would cut it short.
struct PhonePageName: View {
    let words: String
    init(_ words: String) { self.words = words }
    var body: some View {
        Text(words).font(PhoneFont.title).foregroundStyle(PhoneTheme.text).fixedSize(horizontal: false, vertical: true)
            .accessibilityIdentifier("phone-settings-page-name")
    }
}

/// A page's facts as the computer lists them: each term over its value, the prompt in its own box, and a value that
/// is a list one entry a line.
struct PhoneFacts: View {
    let facts: [PhoneFact]
    var name = "fact"

    var body: some View {
        PhoneList {
            ForEach(facts) { fact in
                VStack(alignment: .leading, spacing: PhoneTheme.space2 / 2) {
                    Text(fact.term).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                    if fact.prompt == true {
                        Text(fact.value).font(PhoneFont.data).foregroundStyle(PhoneTheme.text)
                            .fixedSize(horizontal: false, vertical: true).textSelection(.enabled)
                            .padding(PhoneTheme.space3).frame(maxWidth: .infinity, alignment: .leading)
                            .background(PhoneTheme.surface, in: RoundedRectangle(cornerRadius: PhoneTheme.controlRadius))
                    } else {
                        ForEach(fact.lines ?? [fact.value], id: \.self) { line in
                            Text(line).font(PhoneFont.body).foregroundStyle(PhoneTheme.text)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
                .padding(.horizontal, PhoneTheme.space4).padding(.vertical, PhoneTheme.space3)
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier(fact.prompt == true ? "\(name)-prompt" : "")
            }
        }
    }
}

/// A short set of choices in Apple's segmented control (`PhoneSegmentedControl`): the computer's pills on a phone.
struct PhonePills: View {
    let name: String
    let choices: [PhoneChoice]
    let value: String
    var enabled = true
    let choose: (String) -> Void

    var body: some View {
        PhoneSegmentedControl(name: name, choices: choices.map(\.label), selected: choices.firstIndex { $0.value == value },
                              enabled: enabled) { index in
            if choices[index].value != value { choose(choices[index].value) }
        }
    }

    /// The choice one step along, for the left and right arrows; the ends hold.
    static func step(_ choices: [PhoneChoice], from value: String, by offset: Int) -> String? {
        guard let index = choices.firstIndex(where: { $0.value == value }), choices.indices.contains(index + offset) else { return nil }
        return choices[index + offset].value
    }
}

/// One segment of `PhoneSegmentedControl`: words, or an SF Symbol drawn in their place.
enum PhoneSegment: Equatable {
    case words(String)
    /// VoiceOver reads the segment by `title`, and the journeys find it by `identifier`.
    case symbol(String, title: String, identifier: String)
    /// Words VoiceOver reads as `spoken`, such as a marked computer's name and why it is marked, and the journeys find
    /// by `identifier`.
    case named(String, spoken: String, identifier: String)
}

/// Apple's segmented control drawn through UIKit, for every segmented choice on the phone. SwiftUI's segmented Picker
/// reports a press a moment after the finger lifts, and a redraw anywhere in the window in that moment, such as a
/// computer's cards arriving, makes it report its old choice instead, so the press is lost (INF-15275, INF-16280). This
/// control writes its choice only when the choice it is given changes, so a redraw leaves a press alone until UIKit
/// reports it.
struct PhoneSegmentedControl: UIViewRepresentable {
    let name: String
    let segments: [PhoneSegment]
    /// The lit segment, or none when the choice it is given is not among them.
    let selected: Int?
    var enabled = true
    let choose: (Int) -> Void

    init(name: String, segments: [PhoneSegment], selected: Int?, enabled: Bool = true, choose: @escaping (Int) -> Void) {
        self.name = name; self.segments = segments; self.selected = selected; self.enabled = enabled; self.choose = choose
    }

    init(name: String, choices: [String], selected: Int?, enabled: Bool = true, choose: @escaping (Int) -> Void) {
        self.init(name: name, segments: choices.map(PhoneSegment.words), selected: selected, enabled: enabled, choose: choose)
    }

    func makeCoordinator() -> Coordinator { Coordinator() }

    func makeUIView(context: Context) -> PhoneSegmentedUIControl {
        let control = PhoneSegmentedUIControl()
        control.addTarget(context.coordinator, action: #selector(Coordinator.changed(_:)), for: .valueChanged)
        updateUIView(control, context: context)
        return control
    }

    /// The width it is offered, as the Picker it stands in for fills its row, at the control's own height.
    func sizeThatFits(_ proposal: ProposedViewSize, uiView: PhoneSegmentedUIControl, context: Context) -> CGSize? {
        let own = uiView.intrinsicContentSize
        guard let width = proposal.width, width.isFinite else { return own }
        return CGSize(width: width, height: own.height)
    }

    func updateUIView(_ control: PhoneSegmentedUIControl, context: Context) {
        let coordinator = context.coordinator
        coordinator.choose = choose
        control.accessibilityLabel = name
        control.isEnabled = enabled && context.environment.isEnabled
        if coordinator.segments != segments, let retitled = Self.retitled(from: coordinator.segments, to: segments) {
            // Only a named segment's words changed, as when a computer turns out of reach: retitled in place, each
            // segment keeps its view, so VoiceOver's focus and a journey's element stay on it. Rebuilt, every
            // segment's view went away while it was read.
            coordinator.segments = segments
            for (index, title) in retitled.enumerated() { control.setTitle(title, forSegmentAt: index) }
            control.names = Self.names(segments, after: control.names)
            control.setNeedsLayout()
        } else if coordinator.segments != segments {
            // Segments come and go, as Panels does with the computer's panels; rebuilt, the control shows no choice
            // until the one it is given is written below.
            coordinator.segments = segments
            control.removeAllSegments()
            control.names = [:]
            for (index, segment) in segments.enumerated() {
                switch segment {
                case .words(let title): control.insertSegment(withTitle: title, at: index, animated: false)
                case .symbol(let symbol, let title, let identifier):
                    control.insertSegment(with: Self.image(symbol, title: title), at: index, animated: false)
                    control.names[title] = .init(identifier: identifier, spoken: nil)
                case .named(let title, let spoken, let identifier):
                    control.insertSegment(withTitle: title, at: index, animated: false)
                    let naming = PhoneSegmentedUIControl.Naming(identifier: identifier, spoken: spoken)
                    control.names[title] = naming
                    control.names[spoken] = naming
                }
            }
            control.setNeedsLayout()
            coordinator.drawn = nil
        }
        let shown = selected ?? UISegmentedControl.noSegment
        if coordinator.drawn != shown {
            coordinator.drawn = shown
            control.selectedSegmentIndex = shown
        }
    }

    /// The new titles when the segments differ only in their named segments' words, one for one; otherwise none.
    private static func retitled(from old: [PhoneSegment], to new: [PhoneSegment]) -> [String]? {
        guard old.count == new.count, !new.isEmpty else { return nil }
        var titles: [String] = []
        for (was, now) in zip(old, new) {
            guard case .named = was, case .named(let title, _, _) = now else { return nil }
            titles.append(title)
        }
        return titles
    }

    /// Each named segment's naming by its new title and spoken words, and by the words its view still reads from
    /// before, which the next layout replaces.
    private static func names(_ segments: [PhoneSegment], after before: [String: PhoneSegmentedUIControl.Naming])
        -> [String: PhoneSegmentedUIControl.Naming] {
        var names: [String: PhoneSegmentedUIControl.Naming] = [:]
        for segment in segments {
            guard case .named(let title, let spoken, let identifier) = segment else { continue }
            let naming = PhoneSegmentedUIControl.Naming(identifier: identifier, spoken: spoken)
            for (words, was) in before where was.identifier == identifier { names[words] = naming }
            names[title] = naming
            names[spoken] = naming
        }
        return names
    }

    /// A symbol segment's image at the size SwiftUI's segmented Picker drew it: the system's own for the default
    /// type size, whatever the person's, so the tab strip's icons keep their size (INF-1334). UIKit reads the
    /// segment's words from the image, so it is made for this segment alone and must not reach another view.
    private static func image(_ symbol: String, title: String) -> UIImage? {
        guard let image = UIImage(systemName: symbol, compatibleWith: UITraitCollection(preferredContentSizeCategory: .large))
        else { return nil }
        image.accessibilityLabel = title
        return image
    }

    @MainActor final class Coordinator: NSObject {
        var segments: [PhoneSegment] = []
        /// The choice last given to the control, rather than the one it shows, which a press may already have moved;
        /// none after the segments are rebuilt.
        var drawn: Int?
        var choose: (Int) -> Void = { _ in }
        @objc func changed(_ control: UISegmentedControl) {
            if control.selectedSegmentIndex != UISegmentedControl.noSegment { choose(control.selectedSegmentIndex) }
        }
    }
}

/// The segmented control `PhoneSegmentedControl` draws. VoiceOver and the journeys read each segment's own view, a
/// button UIKit labels with its image's words or its title but gives no identifier; so once laid out, each such view
/// takes the identifier its words stand for, as SwiftUI's segmented Picker named it, and a named segment's view the
/// words VoiceOver reads in place of its title. An identifier on the image names another element instead, which the
/// journeys find but never see lit.
final class PhoneSegmentedUIControl: UISegmentedControl {
    struct Naming {
        let identifier: String
        let spoken: String?
    }

    /// Each symbol or named segment's naming, by the words UIKit labels its view with, and a named segment's also by
    /// its spoken words, which label its view once named, so a later layout finds it again.
    var names: [String: Naming] = [:]

    override func layoutSubviews() {
        super.layoutSubviews()
        if !names.isEmpty { name(in: self) }
    }

    private func name(in view: UIView) {
        for child in view.subviews {
            if child.accessibilityTraits.contains(.button), let words = child.accessibilityLabel, let naming = names[words] {
                if child.accessibilityIdentifier != naming.identifier { child.accessibilityIdentifier = naming.identifier }
                if let spoken = naming.spoken, words != spoken { child.accessibilityLabel = spoken }
            } else {
                name(in: child)
            }
        }
    }
}

/// Why a change did not go through, in the computer's words, under the control that asked for it.
struct PhoneProblemLine: View {
    let problem: String?
    var body: some View {
        if let problem {
            Text(problem).font(PhoneFont.callout).foregroundStyle(PhoneTheme.warning)
                .fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("phone-settings-problem")
        }
    }
}
