import InfinitaryKit
import SwiftUI

/// The card pane's sections, each a view with a name of its own, though the pane still draws them all.
///
/// SwiftUI writes a view's whole content into its type, and a `some View` property only hides that: used directly, the
/// pane's face, back and foot fold into one type about 50 levels deep. Swift builds a type by recursion on the main
/// thread, whose stack is 1 MB on a phone and 8 MB on a simulator, so one level too many closes the app as its first card
/// draws (docs/ios.md, "The main thread's stack"). A named struct ends the recursion at its name. One struct switching
/// over the sections, or a generic one taking a section as its content, would fold them together again.
struct PhoneCardFace: View {
    let pane: PhoneCardPane
    var body: some View { pane.front }
}

struct PhoneCardBack: View {
    let pane: PhoneCardPane
    var body: some View { pane.back }
}

struct PhoneCardBar: View {
    let pane: PhoneCardPane
    var body: some View { if pane.desk.built >= .bar { pane.measuredBar } }
}

struct PhoneCardHeadRest: View {
    let pane: PhoneCardPane
    var body: some View { if pane.desk.built >= .head { pane.headRest } }
}

struct PhoneCardContent: View {
    let pane: PhoneCardPane
    var body: some View { if pane.desk.built >= .body { pane.content } }
}

struct PhoneCardFoot: View {
    let pane: PhoneCardPane
    var body: some View {
        if pane.desk.built >= .foot {
            // A foot with no choices keeps its height as the pane becomes whole, so no measure shapes the frame then;
            // one with choices is measured before this runs.
            pane.measuredFoot.onChange(of: pane.desk.built == .whole) { _, whole in
                if whole { DispatchQueue.main.async { pane.shapeFrame() } }
            }
        }
    }
}

struct PhoneCardBackFoot: View {
    let pane: PhoneCardPane
    var body: some View { pane.backFoot }
}

struct PhoneCardReplyField: View {
    let pane: PhoneCardPane
    let side: PhoneCardPane.CardSide
    var body: some View { pane.replyField(side) }
}

struct PhoneCardChoices: View {
    let pane: PhoneCardPane
    let back: Bool
    var body: some View { if pane.desk.built == .whole { pane.choiceRow(back: back) } }
}

/// The head's first line under the bar: whose pull request it is, the model and the risk, or no line at all.
struct PhoneCardHeadChips: View {
    let card: PhoneCard

    var body: some View {
        let theirs = PhoneTheirs.of(card.value)
        if card.modelChip != nil || card.value["risk"]["declared"] != .null || theirs != nil {
            PhoneFlowRow(spacing: PhoneTheme.space2, wrapOversize: theirs != nil || card.author == "firstmate" && card.modelChip != nil) {
                if let theirs { PhoneTheirsChip(theirs: theirs) }
                if let model = card.modelChip {
                    Text(model).font(PhoneFont.micro).foregroundStyle(PhoneTheme.secondary)
                        .padding(.horizontal, 6).padding(.vertical, 2)
                        .overlay { Capsule().strokeBorder(PhoneTheme.line) }
                        .accessibilityIdentifier("card-model")
                }
                if card.value["risk"]["declared"] != .null { PhoneRiskDots(declared: card.value["risk"]["declared"]) }
            }
        }
    }
}
