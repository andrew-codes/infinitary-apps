import Foundation
import Testing
@testable import InfinitaryKit

/// The model menu on Critique, Advise and Review carefully (docs/delivery-rigor.md, "Choosing the model that reviews").
/// The ask: "i want these critique, advise and review carefully button to all have a dropdown that can allow the user to
/// specify what model to use", and on a pick, "display the selected one more visibly directly in the button".
struct PhoneReviewModelsTests {
    /// The four kinds of button a card carries, as the core sends them (`cardActionSchema`).
    static let buttons: [PhoneJSON] = [
        .object(["id": .string("critique"), "label": .string("Critique"), "critique": .bool(true)]),
        .object(["id": .string("advise"), "label": .string("Advise"), "advise": .bool(true)]),
        .object(["id": .string("review-carefully"), "label": .string("Review carefully"), "care": .string("reviewed")]),
        .object(["id": .string("approve"), "label": .string("Approve and build"), "default": .bool(true)]),
    ]

    /// Formal verification, bounded check (the ask above; docs/delivery-rigor.md, "Choosing the model that reviews"): a
    /// press carries a picked model exactly when the pick is for that button, the button has a menu and the computer reads
    /// picks, and then carries just what was picked. Every button of a card, with no pick or a model's or a level's pick
    /// for each of the card's buttons, on a computer that reads picks and one that does not.
    @Test func aPressCarriesAPickExactlyWhenItIsThatButtonsAndTheComputerReadsIt() {
        let menus = ["critique", "advise", "review-carefully"]
        let ids = menus + ["approve"]
        var kept: [(id: String?, pick: PhoneJSON?, sent: PhoneJSON)] = [(nil, nil, .null)]
        for id in ids {
            kept.append((id, .object(["actionId": .string(id), "pick": .object(["model": .string("anthropic-claude/claude-opus-5-6")]),
                                      "name": .string("Opus 5.6"), "level": .string("high")]),
                         .object(["model": .string("anthropic-claude/claude-opus-5-6")])))
            kept.append((id, .object(["actionId": .string(id), "pick": .object(["level": .string("low")])]), .object(["level": .string("low")])))
        }
        var cases = 0
        for button in Self.buttons {
            for (id, pick, sent) in kept {
                for takes in [true, false] {
                    cases += 1
                    let own = button["id"].text ?? ""
                    let carried = PhoneReviewModels.pick(pick, for: button, homeTakes: takes)?.sent ?? .null
                    #expect(carried == (takes && id == own && menus.contains(own) ? sent : .null), "\(own), kept for \(id ?? "none"), read \(takes)")
                }
            }
        }
        #expect(cases == 4 * 9 * 2)
    }

    @Test func aPickReadsInTheButtonsWords() throws {
        let sol = try #require(PhoneReviewPick(.object(["actionId": .string("critique"), "pick": .object(["model": .string("openai-codex/gpt-6.2-sol")]),
                                                        "name": .string("GPT-6.2 Sol"), "level": .string("high")])))
        func parts(_ pick: PhoneReviewPick) -> [String] { let words = pick.words(button: "Critique"); return [words.before, words.name, words.after] }
        #expect(parts(sol) == ["Critique with ", "GPT-6.2 Sol", ""])
        #expect(parts(PhoneReviewPick(actionID: "critique", level: "medium")) == ["Critique at ", "Normal", ""])
    }

    /// The answer `inf:cards:review-models` gives, as `reviewModelMenu.test.ts` reads it from the core: a level's Auto
    /// and models, the planner's tagged, one whose allowance is spent, and a level nothing can take.
    static let answer: PhoneJSON = .object(["ok": .bool(true), "levels": .array([
        .object(["level": .string("high"), "auto": .object(["key": .string("anthropic-claude/claude-opus-5-6"), "name": .string("Opus 5.6"), "direction": .bool(true)]),
                 "models": .array([
                    .object(["key": .string("anthropic-claude/claude-opus-5-6"), "name": .string("Opus 5.6"), "provider": .string("Claude")]),
                    .object(["key": .string("openai-codex/gpt-6.2-sol"), "name": .string("GPT-6.2 Sol"), "provider": .string("Codex"), "tag": .string("planned"), "miss": .string("spent")]),
                 ])]),
        .object(["level": .string("low"), "models": .array([])]),
    ])])

    @Test func theMenuListsEachLevelsAutoAndModelsWithWhatMarksThem() throws {
        let pick = PhoneReviewPick(actionID: "critique", model: "anthropic-claude/claude-opus-5-6", level: "high", name: "Opus 5.6")
        guard case .levels(let levels) = PhoneReviewModels.listing(Self.answer, actionID: "critique", pick: pick) else {
            Issue.record("The computer's levels must read as levels"); return
        }
        #expect(levels.map(\.title) == ["Hard", "Simple"])
        #expect(levels.map(\.chosenTitle) == ["Opus 5.6", nil])
        let hard = try #require(levels.first), simple = try #require(levels.last)
        #expect(hard.auto.detail == "The app's pick by your standing direction: Opus 5.6")
        #expect(hard.auto.pick == PhoneReviewPick(actionID: "critique", level: "high"))
        #expect(!hard.auto.chosen)
        #expect(hard.models.map(\.title) == ["Opus 5.6", "GPT-6.2 Sol"])
        #expect(hard.models.map(\.side) == ["Claude", "Planned this"])
        #expect(hard.models.map(\.detail) == [nil, "Its allowance is used up"])
        #expect(hard.models.map(\.enabled) == [true, false])
        #expect(hard.models.map(\.chosen) == [true, false])
        #expect(hard.models.first?.pick == pick)
        #expect(simple.auto.detail == "No model at this level can take this review now")
        #expect(!simple.auto.enabled)
    }

    @Test func aMenuThatCannotBeListedSaysWhy() {
        #expect(PhoneReviewModels.listing(.object(["ok": .bool(false), "reason": .string("no-routing")]), actionID: "critique", pick: nil)
            == .unread("Nothing can read the models where this review would run"))
        #expect(PhoneReviewModels.listing(.object(["ok": .bool(false), "reason": .string("no-menu")]), actionID: "critique", pick: nil)
            == .unread("This button offers no model menu now"))
    }
}
