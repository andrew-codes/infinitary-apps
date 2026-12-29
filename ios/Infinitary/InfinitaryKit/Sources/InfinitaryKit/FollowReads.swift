import Foundation

/// Only the first pass of the readers already open at a welcome shares completed answers.
@MainActor final class FollowReads {
    @MainActor final class Round {
        weak var owner: FollowReads?
        private var remaining: Int
        init(_ owner: FollowReads, count: Int) { self.owner = owner; remaining = count }
        func finished() {
            remaining -= 1
            guard remaining == 0 else { return }
            owner = nil
            answers.removeAll()
        }
        var answers: [Data: Task<Data, Error>] = [:]
    }
    @TaskLocal static var round: Round?

    @MainActor private final class Reader {
        let poll: Duration?
        let read: @MainActor () async -> Void
        var task: Task<Void, Never>?

        init(poll: Duration?, read: @escaping @MainActor () async -> Void) {
            self.poll = poll
            self.read = read
        }

        func start(_ round: Round? = nil) {
            task?.cancel()
            task = Task { [poll, read] in
                if !Task.isCancelled { await FollowReads.$round.withValue(round) { await read() } }
                round?.finished()
                while let poll, !Task.isCancelled {
                    do { try await Task.sleep(for: poll) } catch { return }
                    await read()
                }
            }
        }
    }

    private var connected = false
    private var readers: [UUID: Reader] = [:]

    func follow(poll: Duration?, read: @escaping @MainActor () async -> Void) async {
        let id = UUID(), reader = Reader(poll: poll, read: read)
        readers[id] = reader
        defer { readers.removeValue(forKey: id); reader.task?.cancel() }
        if connected { reader.start() }
        let lifetime = AsyncStream<Void>.makeStream()
        for await _ in lifetime.stream {}
    }

    func welcome() {
        connected = true
        let round = Round(self, count: readers.count)
        for reader in readers.values { reader.start(round) }
    }

    func lost() {
        connected = false
        for reader in readers.values { reader.task?.cancel() }
    }

    func ask(_ round: Round, key: Data, send: @escaping @MainActor () async throws -> Data) async throws -> Data {
        try Task.checkCancellation()
        let answer = round.answers[key] ?? Task { @MainActor in
            try Task.checkCancellation()
            return try await send()
        }
        round.answers[key] = answer
        let value = try await answer.value
        try Task.checkCancellation()
        return value
    }
}
