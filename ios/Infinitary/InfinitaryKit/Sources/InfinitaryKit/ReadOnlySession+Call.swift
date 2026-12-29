import Foundation

/// The phone's call over the paired connection. A start, a card and an end are changes; speech is too, but one piece
/// the home is slow to answer, or a voice slow to open, is never a home that stopped answering.
extension ReadOnlySession: PhoneCallLink {
    public func liveVoiceState() async throws -> String { try await request(.liveVoice, as: PhoneLiveVoice.self).state }
    public func startCall(card: String?) async throws -> PhoneCallStarted {
        try await request(.callStart, args: [card.map { ["cardId": $0] } ?? [:]], as: PhoneCallStarted.self, waits: false)
    }
    public func sendSpeech(_ callID: String, _ pcm: Data) async throws -> Double? {
        try await request(.callAudio, args: [callID, pcm.base64EncodedString()], as: PhoneJSON.self, waits: false)["heardAt"].numeric
    }
    public func showOnCall(_ callID: String, card: String?) async throws {
        _ = try await request(.callCard, args: [callID, card ?? NSNull()], as: PhoneJSON.self)
    }
    public func tellOutput(_ callID: String, _ output: PhoneCallOutput) async throws {
        guard homeTakesCallOutput else { return }
        _ = try await request(.callOutput, args: [callID, output.rawValue], as: PhoneJSON.self)
    }
    public func answerMove(_ callID: String, _ moveID: String, _ moved: PhoneVoiceMoved) async throws {
        _ = try await request(.callMoved, args: [callID, moveID, moved.payload], as: PhoneJSON.self)
    }
    public func endCall(_ callID: String) async throws { _ = try await request(.callEnd, args: [callID], as: PhoneJSON.self) }
}
