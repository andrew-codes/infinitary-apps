/// Hands one panel's page what the computer pushed, in the order it came, with each push written as JSON off the main
/// thread (docs/ios.md, "Panels"). Android's `PhonePanelHandover` keeps the same rule.
@MainActor public final class PhonePanelHandover {
    private let hand: (String) -> Void
    private var last: Task<Void, Never>?
    /// Counts the pages, so nothing still being written for one that closed reaches the next.
    private var page = 0

    /// `hand` takes a JSON list of pushes, each its `channel` and `payload`, on the main thread.
    public init(hand: @escaping (String) -> Void) { self.hand = hand }

    /// These pushes, in one call.
    public func pushes(_ list: [PhonePanelPush]) {
        let written = Task.detached(priority: .userInitiated) { "[" + list.map(\.written).joined(separator: ",") + "]" }
        next { [weak self, page] in
            let text = await written.value
            guard let self, page == self.page else { return }
            hand(text)
        }
    }

    /// Runs once every push before it was handed over.
    public func then(_ act: @escaping @MainActor () -> Void) { next { act() } }

    /// The page closed: it is handed nothing more.
    public func clear() { page += 1; last = nil }

    private func next(_ act: @escaping @MainActor () async -> Void) {
        last = Task { [weak self, last, page] in
            await last?.value
            guard page == self?.page else { return }
            await act()
        }
    }
}
