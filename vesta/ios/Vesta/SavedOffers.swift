import Foundation
import Combine

@MainActor
final class SavedOffers: ObservableObject {
    @Published private(set) var items: [Offer] = []
    @Published var error: String?
    private let directory: URL
    private var file: URL { directory.appendingPathComponent("saved.json") }
    private var readable = false

    init(directory: URL = URL.applicationSupportDirectory.appendingPathComponent("Vesta", isDirectory: true)) {
        self.directory = directory
        reload()
    }

    func reload() {
        do {
            if FileManager.default.fileExists(atPath: file.path) {
                let offers = try JSONDecoder().decode([Offer].self, from: Data(contentsOf: file))
                items = offers.filter(\.valid)
            }
            readable = true
        } catch {
            readable = false
            self.error = "Couldn’t open Saved. Unlock your iPhone and try again."
        }
    }

    func contains(_ offer: Offer) -> Bool {
        items.contains { $0.key == offer.key }
    }

    func toggle(_ offer: Offer) {
        guard offer.valid else { return }
        if !readable { reload() }
        guard readable else { return }
        let next = contains(offer) ? items.filter { $0.key != offer.key } : [offer] + items
        save(next)
    }

    func removeAll() { save([]) }

    private func save(_ next: [Offer]) {
        do {
            var folder = directory
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            var attributes = URLResourceValues()
            attributes.isExcludedFromBackup = true
            try folder.setResourceValues(attributes)
            try JSONEncoder().encode(next).write(to: file, options: [.atomic, .completeFileProtection])
            items = next
        } catch {
            self.error = "Couldn’t update Saved. Check your iPhone storage and try again."
        }
    }
}
