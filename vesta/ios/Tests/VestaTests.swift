import XCTest
@testable import Vesta

final class VestaTests: XCTestCase {
    func testSearchSendsOnlyTheTypedDescription() throws {
        let request = try Catalog.request("  linen pants size 8  ")
        XCTAssertEqual(request.url?.absoluteString, "https://vestastyles.com/api/store-search")
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "application/json")
        XCTAssertNil(request.value(forHTTPHeaderField: "Authorization"))
        XCTAssertNil(request.value(forHTTPHeaderField: "Cookie"))
        let body = try JSONDecoder().decode([String: String].self, from: XCTUnwrap(request.httpBody))
        XCTAssertEqual(body, ["message": "linen pants size 8"])
        XCTAssertThrowsError(try Catalog.request("  "))
        XCTAssertThrowsError(try Catalog.request(String(repeating: "x", count: 141)))
    }

    @MainActor
    func testWebDestinations() async throws {
        XCTAssertTrue(VestaSite.internalPage(VestaSite.photo))
        XCTAssertEqual(StudioDestination(action: .photo).url.absoluteString, "https://vestastyles.com/shop#find-my-look")
        XCTAssertNil(Retailer(VestaSite.shop))
        let seller = try XCTUnwrap(URL(string: "https://store.example/coat?variant=2"))
        XCTAssertFalse(VestaSite.internalPage(seller))
        XCTAssertEqual(Retailer(seller)?.url, seller)
        XCTAssertFalse(VestaSite.internalPage(try XCTUnwrap(URL(string: "https://vestastyles.com.example/shop"))))
        for address in ["http://vestastyles.com", "https://a@vestastyles.com", "https://vestastyles.com:8080", "file:///example"] {
            let url = try XCTUnwrap(URL(string: address))
            XCTAssertFalse(VestaSite.internalPage(url))
            XCTAssertNil(Retailer(url))
        }
        let route = StudioRoute()
        route.open(.photo)
        let first = try XCTUnwrap(route.destination)
        route.open(.photo)
        route.open(.stylist)
        XCTAssertEqual(route.destination?.id, first.id)
        route.destination = nil
        route.open(.stylist)
        XCTAssertEqual(route.destination?.title, "My stylist")
    }

    private func response() throws -> CatalogResponse {
        let json = """
        {"requestedSize":"9","items":[{
          "id":"shop-88","name":"Ankle boots","store":"Example","about":"Leather","priceCents":8900,"currency":"USD",
          "url":"https://store.example/8","image":"https://cdn.shopify.com/8.jpg",
          "images":["https://cdn.shopify.com/8.jpg","https://cdn.shopify.com/angle.jpg","https://cdn.shopify.com/9.jpg"],
          "sizeOffers":[
            {"size":"8","priceCents":8900,"url":"https://store.example/8","image":"https://cdn.shopify.com/8.jpg"},
            {"size":"9","priceCents":14900,"url":"https://store.example/9","image":"https://cdn.shopify.com/9.jpg"}
          ]
        }]}
        """
        return try JSONDecoder().decode(CatalogResponse.self, from: Data(json.utf8))
    }

    func testExactOfferAndAlternateAngles() throws {
        let catalog = try response()
        let nine = try XCTUnwrap(catalog.listings.first?.featured)
        XCTAssertEqual(nine.priceCents, 14900)
        XCTAssertEqual(nine.sizes, ["9"])
        XCTAssertEqual(nine.url.lastPathComponent, "9")
        XCTAssertEqual(nine.images.map(\.lastPathComponent), ["9.jpg"])
        let product = try XCTUnwrap(catalog.items.first)
        let eight = try XCTUnwrap(product.listing(requested: nil)?.featured)
        XCTAssertEqual(eight.sizes, ["8"])
        XCTAssertEqual(eight.images.map(\.lastPathComponent), ["8.jpg", "angle.jpg"])
        XCTAssertNil(product.listing(requested: "10"))

        // A broken lead and a late response for a different size must never authorize a fitting.
        let angle = try XCTUnwrap(eight.images.last)
        let wrongSize = Offer.Photo(key: nine.key, url: angle)
        let otherLead = Offer.Photo(key: eight.key, url: nine.image)
        XCTAssertNil(eight.fitting(showing: eight.image, loaded: []))
        XCTAssertNil(eight.fitting(showing: angle, loaded: [wrongSize]))
        XCTAssertNil(eight.fitting(showing: nine.image, loaded: [otherLead]))
        let working = Offer.Photo(key: eight.key, url: angle)
        XCTAssertNil(eight.fitting(showing: eight.image, loaded: [working]))
        let ready = try XCTUnwrap(eight.fitting(showing: angle, loaded: [working, wrongSize, otherLead]))
        XCTAssertEqual(ready.key, eight.key)
        XCTAssertEqual(ready.image, angle)
        XCTAssertEqual(ready.images, [angle])
        XCTAssertTrue(ready.valid)
    }

    @MainActor
    func testSavedOffersSurviveRelaunchAndRemoveIndependently() async throws {
        let path = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: path) }
        let variants = try XCTUnwrap(response().listings.first).variants
        XCTAssertEqual(variants.count, 2)
        let saved = SavedOffers(directory: path)
        for offer in variants { saved.toggle(offer) }
        XCTAssertNil(saved.error)
        let reopened = SavedOffers(directory: path)
        XCTAssertEqual(reopened.items.map(\.priceCents), [14900, 8900])
        reopened.toggle(variants[0])
        XCTAssertEqual(reopened.items.map(\.sizes), [["9"]])
        reopened.removeAll()
        XCTAssertTrue(SavedOffers(directory: path).items.isEmpty)
    }
}
