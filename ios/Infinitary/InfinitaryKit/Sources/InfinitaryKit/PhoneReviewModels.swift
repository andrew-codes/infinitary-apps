import Foundation

/// The model picked on a card's review button, Critique, Advise or Review carefully (docs/delivery-rigor.md, "Choosing
/// the model that reviews"): a named model with the level it was picked under, or a level alone, whose model the app
/// chooses as the review starts. A pick only sets what the press will use.
public struct PhoneReviewPick: Equatable, Sendable {
    /// The button the pick is for.
    public let actionID: String
    /// The named model, by `provider/id`; nil for a level's own pick.
    public let model: String?
    public let level: String?
    /// The named model's name in Settings.
    public let name: String?

    public init(actionID: String, model: String? = nil, level: String? = nil, name: String? = nil) {
        self.actionID = actionID; self.model = model; self.level = level; self.name = name
    }

    /// The pick as the card's draft keeps it (`storedReviewModelPickSchema`); nil for Auto.
    public init?(_ stored: PhoneJSON) {
        guard let actionID = stored["actionId"].text else { return nil }
        if let model = stored["pick"]["model"].text {
            self.init(actionID: actionID, model: model, level: stored["level"].text, name: stored["name"].text)
        } else if let level = stored["pick"]["level"].text {
            self.init(actionID: actionID, level: level)
        } else { return nil }
    }

    /// What the press carries as its `reviewModel`.
    public var sent: PhoneJSON {
        if let model { return .object(["model": .string(model)]) }
        return .object(["level": .string(level ?? "")])
    }

    public var stored: PhoneJSON {
        var fields: [String: PhoneJSON] = ["actionId": .string(actionID), "pick": sent]
        if model != nil {
            if let name { fields["name"] = .string(name) }
            if let level { fields["level"] = .string(level) }
        }
        return .object(fields)
    }

    /// The name the button shows of it.
    public var shown: String { model.map { name ?? $0 } ?? PhoneReviewModels.levelWords(level ?? "") ?? "" }

    /// The picked button's words, "Critique with GPT-6.2 Sol", as what stands before the name, the name and what follows.
    public func words(button: String) -> (before: String, name: String, after: String) {
        let mark = "\u{FFFC}"
        let whole = model == nil ? PhoneMessages.cardReviewModelAt(button: button, level: mark)
            : PhoneMessages.cardReviewModelWith(button: button, model: mark)
        let parts = whole.components(separatedBy: mark)
        return (parts.first ?? "", shown, parts.dropFirst().joined())
    }
}

/// A review button's model menu as every phone view reads it: which buttons have one, the pick a press carries, and the
/// menu's rows from what the computer listed (`inf:cards:review-models`), as the Mac's `ReviewModelSplit.tsx` builds them.
public enum PhoneReviewModels {
    /// Critique, Advise and Review carefully (`hasModelMenu`, src/shared/reviewModels.ts).
    public static func offers(_ action: PhoneJSON) -> Bool {
        PhoneSwipeDecision.asksSecondRead(action) || action["care"].text == "reviewed"
    }

    /// The pick a button shows and its press carries: the one kept for that button, on a computer that reads it.
    public static func pick(_ kept: PhoneJSON?, for action: PhoneJSON, homeTakes: Bool) -> PhoneReviewPick? {
        guard homeTakes, offers(action), let pick = kept.flatMap(PhoneReviewPick.init), pick.actionID == action["id"].text else { return nil }
        return pick
    }

    /// A level's word; nil for one this phone does not know.
    static func levelWords(_ level: String) -> String? {
        switch level {
        case "premium": PhoneMessages.uiSlotPremium()
        case "high": PhoneMessages.uiSlotHigh()
        case "medium": PhoneMessages.uiSlotMedium()
        case "low": PhoneMessages.uiSlotLow()
        default: nil
        }
    }

    public struct Row: Equatable, Sendable, Identifiable {
        public let id: String
        public let title: String
        /// Whose model it is, or its tag, such as Planned this.
        public var side: String?
        public var tagged = false
        /// What Auto would pick, or why the row cannot be picked.
        public var detail: String?
        public var chosen = false
        public var enabled = true
        /// What picking the row sets; nil is Auto.
        public var pick: PhoneReviewPick?
    }

    public struct Level: Equatable, Sendable, Identifiable {
        /// The level's key, such as `high`.
        public let id: String
        public let title: String
        /// The page's name, such as Hard models.
        public let heading: String
        public let chosen: Bool
        public let auto: Row
        public let models: [Row]
        /// The row chosen at this level, by its title.
        public var chosenTitle: String? { chosen ? (models.first(where: \.chosen) ?? auto).title : nil }
    }

    public enum Listing: Equatable, Sendable {
        case levels([Level])
        /// No models can be listed, and why.
        case unread(String)
    }

    /// The menu's first row, which takes the button back to the app's own choice.
    public static func auto(_ pick: PhoneReviewPick?) -> Row {
        Row(id: "auto", title: PhoneMessages.recordModelMenuAuto(), detail: PhoneMessages.cardReviewModelAutoDetail(), chosen: pick == nil)
    }

    public static func listing(_ answer: PhoneJSON, actionID: String, pick: PhoneReviewPick?) -> Listing {
        guard answer["ok"].flag else {
            return .unread(answer["reason"].text == "no-routing" ? PhoneMessages.cardReviewModelNoRouting() : PhoneMessages.cardReviewModelNoMenu())
        }
        return .levels(answer["levels"].list.compactMap { listed in
            guard let id = listed["level"].text, let title = levelWords(id) else { return nil }
            let here = pick?.level == id
            let own = listed["auto"]["name"].text
            let auto = Row(
                id: "auto:\(id)", title: PhoneMessages.recordModelMenuAuto(),
                detail: own.map { listed["auto"]["direction"].flag ? PhoneMessages.cardReviewModelAutoDirection(model: $0) : PhoneMessages.recordModelMenuAutoPick(model: $0) }
                    ?? PhoneMessages.cardReviewModelNone(),
                chosen: here && pick?.model == nil, enabled: own != nil, pick: PhoneReviewPick(actionID: actionID, level: id))
            let models = listed["models"].list.compactMap { model -> Row? in
                guard let key = model["key"].text else { return nil }
                let name = model["name"].text ?? key, tag = tagWords(model["tag"].text)
                return Row(id: "model:\(id):\(key)", title: name, side: tag ?? model["provider"].text, tagged: tag != nil,
                           detail: model["miss"].text.flatMap(missWords), chosen: here && pick?.model == key,
                           enabled: model["miss"] == .null, pick: PhoneReviewPick(actionID: actionID, model: key, level: id, name: name))
            }
            return Level(id: id, title: title, heading: PhoneMessages.recordModelMenuLevel(level: title), chosen: here, auto: auto, models: models)
        })
    }

    private static func tagWords(_ tag: String?) -> String? {
        switch tag {
        case "planned": PhoneMessages.cardReviewModelPlanned()
        case "built": PhoneMessages.cardReviewModelBuilt()
        case "reviewed": PhoneMessages.cardReviewModelReviewed()
        default: nil
        }
    }

    /// Why a model cannot take the run (`SWITCH_MISS_MESSAGES`, src/shared/modelSwitch.ts).
    private static func missWords(_ miss: String) -> String? {
        switch miss {
        case "provider": PhoneMessages.recordModelMenuMissProvider()
        case "unserved": PhoneMessages.recordModelMenuMissUnserved()
        case "kept": PhoneMessages.recordModelMenuMissKept()
        case "unplaced": PhoneMessages.recordModelMenuMissUnplaced()
        case "spent": PhoneMessages.recordModelMenuMissSpent()
        case "pictures": PhoneMessages.recordModelMenuMissPictures()
        case "context": PhoneMessages.recordModelMenuMissContext()
        default: nil
        }
    }
}
