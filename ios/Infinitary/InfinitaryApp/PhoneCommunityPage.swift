import InfinitaryKit
import SwiftUI

/// Settings → Community on the phone: the runbooks and panels people share, each kind its own section with Add, then
/// the project's pages. Add has the computer raise the item's consent card, which `raised` shows on Home; Update and
/// Remove stay in a computer's window.
struct PhoneCommunityView: View {
    let page: PhoneCommunityPage
    let community: PhoneCommunity
    let raised: (String) -> Void
    let back: () -> Void
    @Environment(\.openURL) private var openURL
    @FocusState private var finding: Bool
    @State private var words = ""
    /// Whether the page still shows once Add is answered: a person who left it is not brought to the card.
    @State private var showing = true

    private static let findStop = "community-find", retryStop = "community-retry"

    private var stops: [PhoneStop] {
        let shared = page.shared.map { shared in
            [PhoneStop(id: Self.findStop, press: { finding = true })]
                + (page.notice?.retry == nil ? [] : [PhoneStop(id: Self.retryStop, press: retry)])
                + shared.sections.flatMap { section in
                    section.items.filter { $0.add != nil }.map { item in
                        PhoneStop(id: "community-add-\(item.id)", press: { add(item) })
                    } + (section.more == nil ? [] : [PhoneStop(id: "community-more-\(section.id)", press: { community.showMore(section) })])
                }
        } ?? []
        return shared + page.links.rows.map { link in PhoneStop(id: "community-\(link.id)", press: { open(link) }) }
    }

    var body: some View {
        PhoneStopsPage(stops: stops, active: !finding, back: back) { ring in
            if let shared = page.shared { find(shared).phoneStop(Self.findStop, ring) }
            if let notice = page.notice { self.notice(notice, ring) }
            if let shared = page.shared {
                if let none = shared.none { PhoneNoteLine(none).accessibilityIdentifier("community-none") }
                ForEach(shared.sections) { section in
                    PhoneSharedSection(section: section, community: community, ring: ring, add: add)
                }
            }
            PhoneCommunityLinks(links: page.links, ring: ring, open: open)
        }
        .onAppear { showing = true; words = community.words }
        .onDisappear { showing = false; community.find("") }
    }

    private func find(_ shared: PhoneCommunityPage.Shared) -> some View {
        TextField(shared.find, text: $words).textFieldStyle(.phone)
            .focused($finding).submitLabel(.search).autocorrectionDisabled().textInputAutocapitalization(.never)
            .onChange(of: words) { _, words in community.find(words) }
            .onKeyPress(.escape) {
                if words.isEmpty { finding = false } else { words = "" }
                return .handled
            }
            // Tab leaves the field for the page's stops, which take the keys again.
            .onKeyPress(.tab) { finding = false; return .handled }
            .accessibilityIdentifier("community-find")
    }

    private func notice(_ notice: PhoneCommunityPage.Notice, _ ring: PhoneStopRing) -> some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            PhoneNoteLine(notice.text).accessibilityIdentifier("community-notice")
            if let label = notice.retry {
                Button(label, action: retry).buttonStyle(PhoneChoiceStyle(.secondary))
                    .accessibilityIdentifier(Self.retryStop).phoneStop(Self.retryStop, ring, outset: 4)
            }
        }
    }

    private func retry() { Task { await community.read(fresh: true) } }

    private func add(_ item: PhoneCommunityPage.Item) {
        guard item.add != nil, community.canAdd, !community.adding.contains(item.id) else { return }
        finding = false
        Task { if let card = await community.add(item.id), showing { raised(card) } }
    }

    private func open(_ link: PhoneCommunityPage.Link) {
        if let url = URL(string: link.url) { openURL(url) }
    }
}

/// One kind of shared item: its heading, its rows and Show more.
private struct PhoneSharedSection: View {
    let section: PhoneCommunityPage.Section
    let community: PhoneCommunity
    let ring: PhoneStopRing
    let add: (PhoneCommunityPage.Item) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            PhoneSectionLabel(section.label)
            if let empty = section.empty {
                PhoneNoteLine(empty, color: PhoneTheme.muted).accessibilityIdentifier("community-empty-\(section.id)")
            }
            if !section.items.isEmpty { PhoneList { ForEach(section.items) { row($0) } } }
            if let more = section.more {
                Button(more.label) { community.showMore(section) }.buttonStyle(PhoneChoiceStyle(.secondary))
                    .accessibilityIdentifier("community-more-\(section.id)").phoneStop("community-more-\(section.id)", ring, outset: 4)
            }
        }
        .accessibilityElement(children: .contain).accessibilityIdentifier("community-section-\(section.id)")
    }

    private func row(_ item: PhoneCommunityPage.Item) -> some View {
        PhoneCommunityRow(title: item.name, lines: [item.by, item.description], id: "community-item-\(item.id)") {
            if let error = item.error {
                Text(error).font(PhoneFont.caption).foregroundStyle(PhoneTheme.warning)
                    .fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("community-error-\(item.id)")
            }
        } trailing: {
            if let button = item.add {
                Button(button.label) { add(item) }.buttonStyle(PhoneChoiceStyle(.secondary))
                    .disabled(!community.canAdd || community.adding.contains(item.id))
                    .accessibilityLabel(button.name).accessibilityIdentifier("community-add-\(item.id)")
                    .phoneStop("community-add-\(item.id)", ring, outset: 4)
            } else if let state = item.state {
                Text(state).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                    .accessibilityIdentifier("community-state-\(item.id)")
            }
        }
    }
}

/// The project's own pages, each opened in the phone's browser.
private struct PhoneCommunityLinks: View {
    let links: PhoneCommunityPage.Links
    let ring: PhoneStopRing
    let open: (PhoneCommunityPage.Link) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: PhoneTheme.space2) {
            PhoneSectionLabel(links.label)
            PhoneList {
                ForEach(links.rows) { link in
                    PhoneCommunityRow(title: link.title, lines: [link.line], id: "community-row-\(link.id)") {
                    } trailing: {
                        Button(links.open) { open(link) }.buttonStyle(PhoneChoiceStyle(.secondary))
                            .accessibilityLabel(link.name).accessibilityIdentifier("community-\(link.id)")
                            .phoneStop("community-\(link.id)", ring, outset: 4)
                    }
                }
            }
        }
        .accessibilityElement(children: .contain).accessibilityIdentifier("community-links")
    }
}

/// A name over its lines, with one control or word after them.
private struct PhoneCommunityRow<Below: View, Trailing: View>: View {
    let title: String
    let lines: [String]
    let id: String
    @ViewBuilder let below: () -> Below
    @ViewBuilder let trailing: () -> Trailing

    var body: some View {
        HStack(alignment: .center, spacing: PhoneTheme.space3) {
            VStack(alignment: .leading, spacing: 2) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(title).font(PhoneFont.body).foregroundStyle(PhoneTheme.text)
                    ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                        Text(line).font(PhoneFont.caption).foregroundStyle(PhoneTheme.secondary)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityElement(children: .combine).accessibilityIdentifier(id)
                below()
            }
            Spacer(minLength: 0)
            trailing()
        }
        .padding(.horizontal, PhoneTheme.space4).padding(.vertical, PhoneTheme.space3)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
    }
}
