import InfinitaryKit
import SwiftUI

// The words of a call's turn as the strip and the Conversation draw them (docs/live-voice/the-words.md; the Mac's
// TurnWords.tsx): dim while they may still change or no request took them.

/// The voice mark before words the captain said on a call. While they are heard and no word is written yet, its bars
/// follow the microphone.
struct PhoneSpokenMark: View {
    var hearing: PhoneCall? = nil

    var body: some View {
        Group {
            if let hearing { HearingBars(call: hearing) }
            else { Image(systemName: "waveform").font(.system(size: 11, weight: .medium)) }
        }.foregroundStyle(PhoneTheme.muted)
            .accessibilityElement(children: .ignore).accessibilityAddTraits(.isImage)
            .accessibilityLabel(PhoneMessages.phoneCallSpoken()).accessibilityIdentifier("spoken-mark")
    }
}

/// The mark's six bars, each as tall as the captain is loud.
private struct HearingBars: View {
    let call: PhoneCall
    @State private var levels = PhoneCallLevels()
    @Environment(\.accessibilityReduceMotion) private var still
    private static let heights = [3.0, 11, 18, 7, 13, 3]

    var body: some View {
        TimelineView(.animation(paused: still)) { clock in
            let now = clock.date.timeIntervalSinceReferenceDate * 1000
            let level = levels.step(call).captain
            HStack(spacing: 1) {
                ForEach(Self.heights.indices, id: \.self) { index in
                    let swing = sin(now / 140 + Double(index) * 1.7) * 0.5 + 0.5
                    let tall = still ? 1 : 0.3 + 0.7 * min(1, level * 1.6) * (0.4 + 0.6 * swing)
                    Capsule().frame(width: 1.25, height: max(1.5, Self.heights[index] * 0.65 * tall))
                }
            }.frame(height: 13)
        }
    }
}

extension [PhoneTurnPart] {
    /// The runs as one text, each dim one in the muted ink and the rest in the ink around it.
    var inked: AttributedString {
        reduce(into: AttributedString()) { whole, part in
            var run = AttributedString(part.text)
            if part.dim { run.foregroundColor = PhoneTheme.muted }
            whole += run
        }
    }
}

/// One line of a turn. While words arrive it keeps its newest in sight and fades at a start it cuts; once settled it
/// shows its start with the usual ellipsis. Settling is one cross-fade, a cut under reduced motion; words that arrive on a
/// settled line draw at once, since a fade would hold them back behind the old ones.
struct PhoneTurnWordsLine: View {
    let parts: [PhoneTurnPart]
    let arriving: Bool
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        let words = parts.map(\.text).joined()
        ZStack(alignment: .leading) {
            if arriving { ArrivingWords(text: Text(parts.inked), rightToLeft: Self.rightToLeft(words)) }
            else { WholeWordsLine(words: words, text: Text(parts.inked)) }
        }
        .animation(still || arriving ? nil : .easeOut(duration: 0.36), value: arriving)
        .accessibilityElement(children: .ignore).accessibilityAddTraits(.isStaticText).accessibilityLabel(words)
    }

    /// Whether the words read right to left, by their first letter, as the text itself decides it.
    static func rightToLeft(_ words: String) -> Bool {
        guard let first = words.unicodeScalars.first(where: \.properties.isAlphabetic)?.value else { return false }
        return (0x0590...0x08FF).contains(first) || (0xFB1D...0xFDFF).contains(first) || (0xFE70...0xFEFF).contains(first)
    }
}

/// The words whole while they fit, else their end, over a start that fades across 24 points.
private struct ArrivingWords: View {
    let text: Text
    let rightToLeft: Bool
    @Environment(\.layoutDirection) private var layout

    var body: some View {
        // The side the words end on, which is the screen's trailing one only when both read the same way.
        let endsTrailing = rightToLeft == (layout == .rightToLeft)
        ViewThatFits(in: .horizontal) {
            text.fixedSize()
            text.hidden().frame(maxWidth: .infinity)
                .overlay(alignment: endsTrailing ? .trailing : .leading) { text.fixedSize() }
                .clipped()
                .mask {
                    let fade = LinearGradient(colors: endsTrailing ? [.clear, .black] : [.black, .clear], startPoint: .leading, endPoint: .trailing)
                        .frame(width: 24)
                    HStack(spacing: 0) {
                        if endsTrailing { fade; Color.black } else { Color.black; fade }
                    }
                }
        }
    }
}
