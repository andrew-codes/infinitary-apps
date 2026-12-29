/// A note asks nothing in its body, so a stop before reveal need not strand its button beside Retry.
public enum PhoneCardDraw {
    public static func ready(revealed: Bool, stopped: Bool, hasChoices: Bool) -> Bool {
        revealed || (stopped && !hasChoices)
    }
}
