import Foundation

public struct ActivityLine: Decodable, Sendable {
    public let kind: String
    public let taskKey: String?
    public let text: String
    public let at: Double
}

extension ActivityLine {
    private enum Keys: String, CodingKey { case kind, taskKey, text, at, said, saidHere }

    /// Its words in the phone's language from the fact beside them (`PhoneWords.line`).
    public init(from decoder: Decoder) throws {
        let line = try decoder.container(keyedBy: Keys.self)
        self.init(
            kind: try line.decode(String.self, forKey: .kind), taskKey: try line.decodeIfPresent(String.self, forKey: .taskKey),
            text: try PhoneWords.line(line, text: .text, said: .said, here: .saidHere, decoder: decoder),
            at: try line.decode(Double.self, forKey: .at))
    }
}

/// Which pushes have the session read Activity again.
extension ReadOnlySession {
    /// The event types that changed Activity when computers began stamping pushes (`feed-push-stamp`), read only for a
    /// computer from before then. Frozen: a later kind of Activity line comes with the stamp.
    nonisolated static let feedEventsBeforeStamp: Set<String> = [
        "task_event", "firstmate_note", "memory_noted", "personalized", "user_turn", "repo_setup", "repo_configured",
        "repo_runs_on", "repo_unregistered", "device_joined", "device_setup", "device_update", "device_connection",
        "device_left", "device_ability", "device_scheduler", "device_reset_removal", "device_signed_in", "device_signed_out",
        "turn_failed",
    ]

    /// Whether a numbered push makes Activity read again: the computer's stamp, or for a computer from before the
    /// stamp the event types it changed Activity on.
    nonisolated static func changesFeed(_ frame: [String: Any], stamped: Bool) -> Bool {
        if stamped { return frame["changesFeed"] as? Bool == true }
        guard frame["channel"] as? String == "inf:event", let event = frame["payload"] as? [String: Any],
              let type = event["type"] as? String, feedEventsBeforeStamp.contains(type) else { return false }
        return type != "task_event" || event["feed"] as? Bool == true
    }
}
