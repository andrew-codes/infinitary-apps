import Foundation

/// How long the phone waits on its computer before a silence counts, and between its dials.
extension ReadOnlySession {
    /// INF-2668: the captain's patience, two missed heartbeats. In reach may stay this long on a quiet connection.
    nonisolated static let patience: Duration = .seconds(20)

    /// INF-2157, INF-2668: the least time a kept connection has to answer the reopen's ping; a slower measured round
    /// trip gives it `roundTrips` of those instead. Unanswered, it is doubted, never cut: a replacement is dialed and
    /// the kept connection is cut only once the replacement opened, unless the kept one is heard first.
    static let reopenAnswer: Duration = .seconds(5)
    static let roundTrips = 4
    /// INF-2668: how long the phone waits on an answer before the silence counts. A ping's pong waits behind an answer
    /// on its way, so while a greeting or read is out the phone gives it twice `patience`.
    static let answerWait: Duration = .seconds(40)
    /// How often a quiet connection is pinged: twice in `patience`.
    nonisolated public static let pingEvery: Duration = .seconds(10)
    /// INF-2668: the longest wait between failed rounds, so a computer that comes back is found within 15 s.
    static let longestWait: Double = 14
    /// INF-2157 (RFC 8305's attempt delay): the private network's lead over the other addresses, so it wins when both answer.
    static let privateLead: Duration = .milliseconds(250)
    /// How long a round's addresses have to open before the round fails, as the watchdog allowed one address before.
    static let dialLimit: Duration = .seconds(10)

    /// INF-2668: 2, 4, 8 s and so on between failed rounds, each up to a quarter longer at random, never past
    /// `longestWait`. A reopen or a change of network still ends the wait at once.
    static func wait(after attempt: Int, random: Double = Double.random(in: 1...1.25)) -> Duration {
        let doubling = pow(2, Double(min(max(attempt, 1), 5)))
        return .milliseconds(Int(min(longestWait, doubling * random) * 1000))
    }
}
