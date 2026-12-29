import Foundation

/// The computer's Private sites list, read at each welcome and kept by its push.
extension ReadOnlySession {
    /// Reads the Private sites list once a reload reaches the computer; its push carries each later change.
    func readPrivateSites() {
        guard !sitesRead, contact == "in-reach" else { return }
        sitesRead = true
        Task { [weak self] in
            let value = try? await self?.request(.privateSites, as: PhoneJSON.self)
            // A computer that does not answer the read keeps no list, so a list heard from another computer goes.
            self?.heardPrivateSites(value ?? .null)
        }
    }

    func heardPrivateSites(_ value: PhoneJSON) {
        let sites = value["sites"].list.compactMap(\.text)
        if sites != privateSites { privateSites = sites }
    }
}
