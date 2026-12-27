import Foundation

enum VestaSite {
    static let host = "vestastyles.com"
    static let shop = URL(string: "https://vestastyles.com/shop")!
    static let photo = URL(string: "https://vestastyles.com/shop#find-my-look")!
    static let privacy = URL(string: "https://vestastyles.com/privacy")!
    static let search = URL(string: "https://vestastyles.com/api/store-search")!

    static func secure(_ url: URL) -> Bool {
        guard let host = url.host, !host.isEmpty else { return false }
        return url.scheme?.lowercased() == "https" && url.user == nil && url.password == nil
            && (url.port == nil || url.port == 443) && url.absoluteString.count <= 2_000
    }

    static func internalPage(_ url: URL) -> Bool {
        secure(url) && url.host?.lowercased() == host
    }
}

// Only public catalog fields go into the on-device list or the Shop handoff.
struct Offer: Codable, Hashable {
    let id: String
    let name: String
    let store: String
    let url: URL
    let priceCents: Int
    let currency: String
    let image: URL
    let images: [URL]
    let sizes: [String]
    let about: String

    struct Key: Hashable {
        let id: String
        let url: URL
        let cents: Int
        let size: String?
    }

    struct Photo: Hashable {
        let key: Key
        let url: URL
    }

    var key: Key { Key(id: id, url: url, cents: priceCents, size: size) }
    var size: String? { sizes.count == 1 ? sizes.first : nil }
    var price: String { (Decimal(priceCents) / 100).formatted(.currency(code: "USD")) }
    var canTry: Bool { image.host?.lowercased() == "cdn.shopify.com" }

    // Only send the angle on screen, plus other angles decoded for this exact offer.
    func fitting(showing selected: URL, loaded: Set<Photo>) -> Offer? {
        let working = images.filter {
            $0.host?.lowercased() == "cdn.shopify.com" && loaded.contains(Photo(key: key, url: $0))
        }
        guard valid, working.contains(selected) else { return nil }
        return Offer(id: id, name: name, store: store, url: url, priceCents: priceCents, currency: currency,
                     image: selected, images: [selected] + working.filter { $0 != selected }, sizes: sizes, about: about)
    }

    var valid: Bool {
        id.range(of: #"^shop-[a-zA-Z0-9_-]{1,80}$"#, options: .regularExpression) != nil
            && !name.isEmpty && name.count <= 200 && store.count <= 120 && about.count <= 500
            && priceCents > 0 && currency == "USD" && VestaSite.secure(url)
            && images.first == image && images.count <= 5 && images.allSatisfy(VestaSite.secure)
            && sizes.count <= 1 && sizes.allSatisfy { !$0.isEmpty && $0.count <= 60 }
    }
}

struct Listing: Identifiable {
    let featured: Offer
    let variants: [Offer]
    var id: String { featured.id }
}

struct CatalogResponse: Decodable {
    let requestedSize: String?
    let items: [Product]

    struct Variant: Decodable {
        let size: String
        let priceCents: Int
        let url: URL
        let image: URL
        let store: String?
    }

    struct Product: Decodable {
        let id: String
        let name: String
        let store: String?
        let about: String
        let priceCents: Int
        let currency: String
        let url: URL
        let image: URL
        let images: [URL]
        let sizeOffers: [Variant]?

        func listing(requested: String?) -> Listing? {
            let options = sizeOffers ?? []
            let otherImages = Set(options.map(\.image).filter { $0 != image })
            func makeOffer(_ seller: String?, _ link: URL, _ cents: Int, _ photo: URL, _ size: String?) -> Offer? {
                var gallery = [photo]
                // Alternate angles belong only to the featured offer. Never substitute a sibling size's image.
                if link == url && cents == priceCents && photo == image {
                    for angle in images where !otherImages.contains(angle) && !gallery.contains(angle) && VestaSite.secure(angle) {
                        gallery.append(angle)
                    }
                }
                let sellerName = seller.flatMap { $0.isEmpty ? nil : $0 } ?? link.host ?? ""
                let offer = Offer(id: id, name: name, store: sellerName,
                                  url: link, priceCents: cents, currency: currency, image: photo,
                                  images: Array(gallery.prefix(5)), sizes: size.map { [$0] } ?? [], about: about)
                return offer.valid ? offer : nil
            }
            let variants = options.compactMap { makeOffer($0.store, $0.url, $0.priceCents, $0.image, $0.size) }
            if let requested, !requested.isEmpty {
                guard let exact = variants.first(where: { $0.size?.lowercased() == requested.lowercased() }) else { return nil }
                return Listing(featured: exact, variants: variants)
            }
            let matches = options.filter { $0.url == url && $0.priceCents == priceCents }
            let size = matches.count == 1 ? matches.first?.size : nil
            guard let featured = makeOffer(store, url, priceCents, image, size) else { return nil }
            return Listing(featured: featured, variants: variants)
        }
    }

    var listings: [Listing] {
        var seen = Set<String>()
        return items.compactMap { $0.listing(requested: requestedSize) }.filter { seen.insert($0.id).inserted }
    }
}

// The catalog never needs a visitor cookie. A redirect must not carry the search to a new host.
final class Catalog: NSObject, URLSessionTaskDelegate {
    static let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.timeoutIntervalForRequest = 20
        config.timeoutIntervalForResource = 25
        return URLSession(configuration: config, delegate: Catalog(), delegateQueue: nil)
    }()

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    enum SearchError: LocalizedError {
        case invalid, busy, unavailable
        var errorDescription: String? {
            switch self {
            case .invalid: return "Try a different search, using 2 to 140 characters."
            case .busy: return "Stores are busy. Give them a minute and try again."
            case .unavailable: return "Couldn’t reach stores. Check your connection and try again."
            }
        }
    }

    static func request(_ text: String) throws -> URLRequest {
        let message = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard (2...140).contains(message.utf16.count) else { throw SearchError.invalid }
        var request = URLRequest(url: VestaSite.search, cachePolicy: .reloadIgnoringLocalCacheData)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(["message": message])
        return request
    }

    static func search(_ text: String) async throws -> [Listing] {
        let (data, response) = try await session.data(for: request(text))
        switch (response as? HTTPURLResponse)?.statusCode {
        case 200: return try JSONDecoder().decode(CatalogResponse.self, from: data).listings
        case 400: throw SearchError.invalid
        case 429: throw SearchError.busy
        default: throw SearchError.unavailable
        }
    }
}
