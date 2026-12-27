import SwiftUI
import SafariServices

private struct ProductImage: View {
    let url: URL
    var readiness: ((Bool) -> Void)? = nil
    @State private var photo: UIImage?
    @State private var failed = false

    var body: some View {
        ZStack {
            Color.white
            if let photo {
                Image(uiImage: photo).resizable().scaledToFit()
            } else if failed {
                Label("Photo unavailable", systemImage: "photo").font(.caption).foregroundStyle(.secondary)
            } else {
                ProgressView()
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 6))
        .task(id: url) {
            photo = nil
            failed = false
            readiness?(false)
            do {
                guard VestaSite.secure(url) else { throw URLError(.badURL) }
                let (data, response) = try await Catalog.session.data(from: url)
                guard (response as? HTTPURLResponse)?.statusCode == 200,
                      response.mimeType?.hasPrefix("image/") == true,
                      let image = UIImage(data: data) else { throw URLError(.cannotDecodeContentData) }
                if !Task.isCancelled {
                    photo = image
                    readiness?(true)
                }
            } catch {
                if !Task.isCancelled { failed = true }
            }
        }
    }
}

struct Retailer: Identifiable {
    let url: URL
    var id: URL { url }

    init?(_ url: URL) {
        guard VestaSite.secure(url), !VestaSite.internalPage(url) else { return nil }
        self.url = url
    }
}

struct StoreBrowser: UIViewControllerRepresentable {
    let store: Retailer
    @Environment(\.dismiss) private var dismiss

    final class Coordinator: NSObject, SFSafariViewControllerDelegate {
        let dismiss: DismissAction
        init(_ dismiss: DismissAction) { self.dismiss = dismiss }
        func safariViewControllerDidFinish(_ controller: SFSafariViewController) { dismiss() }
    }

    func makeCoordinator() -> Coordinator { Coordinator(dismiss) }

    func makeUIViewController(context: Context) -> SFSafariViewController {
        let browser = SFSafariViewController(url: store.url)
        browser.delegate = context.coordinator
        return browser
    }
    func updateUIViewController(_ controller: SFSafariViewController, context: Context) {}
}

struct OfferGrid: View {
    let products: [Listing]
    @Environment(\.dynamicTypeSize) private var textSize
    @EnvironmentObject private var saved: SavedOffers

    var body: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: textSize.isAccessibilitySize ? 260 : 142), spacing: 14)],
                  alignment: .leading, spacing: 24) {
            ForEach(products, id: \.featured.key) { listing in
                let offer = listing.featured
                VStack(alignment: .leading, spacing: 4) {
                    NavigationLink {
                        OfferDetail(listing: listing)
                    } label: {
                        VStack(alignment: .leading, spacing: 6) {
                            ProductImage(url: offer.image).aspectRatio(0.82, contentMode: .fit)
                                .accessibilityHidden(true)
                            Text(offer.store).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                            Text(offer.name).font(.system(.body, design: .serif)).lineLimit(3, reservesSpace: true)
                            if let size = offer.size { Text("Size \(size)").font(.caption) }
                        }.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
                    }.buttonStyle(.plain)
                    HStack(spacing: 0) {
                        Text(offer.price).font(.headline)
                        Spacer()
                        Button { saved.toggle(offer) } label: {
                            Image(systemName: saved.contains(offer) ? "bookmark.fill" : "bookmark")
                                .frame(width: 44, height: 44)
                        }
                        .accessibilityLabel(saved.contains(offer) ? "Remove \(offer.name) from Saved" : "Save \(offer.name)")
                    }
                }
            }
        }
    }
}

private struct OfferDetail: View {
    let listing: Listing
    @EnvironmentObject private var saved: SavedOffers
    @EnvironmentObject private var studio: StudioRoute
    @State private var selection: Offer?
    @State private var store: Retailer?
    @State private var angle: URL?
    @State private var loaded = Set<Offer.Photo>()
    private var offer: Offer { selection ?? listing.featured }
    private var fitting: Offer? { offer.fitting(showing: angle ?? offer.image, loaded: loaded) }

    var body: some View {
        let key = offer.key
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                TabView(selection: Binding(get: { angle ?? offer.image }, set: { url in
                    if key == offer.key && offer.images.contains(url) { angle = url }
                })) {
                    ForEach(offer.images, id: \.self) { url in
                        ProductImage(url: url, readiness: { ready in
                            guard key == offer.key else { return }
                            let photo = Offer.Photo(key: key, url: url)
                            if ready { loaded.insert(photo) } else { loaded.remove(photo) }
                        })
                        .tag(url)
                        .accessibilityLabel(offer.name)
                    }
                }
                .tabViewStyle(.page(indexDisplayMode: offer.images.count > 1 ? .always : .never))
                .indexViewStyle(.page(backgroundDisplayMode: .always))
                .frame(height: 330).id(offer)
                Text(offer.store).font(.subheadline).foregroundStyle(.secondary)
                Text(offer.name).font(.system(.title, design: .serif))
                Text(offer.price).font(.title3.bold())
                if !listing.variants.isEmpty {
                    Menu {
                        ForEach(listing.variants, id: \.key) { variant in
                            Button("Size \(variant.size ?? "") · \(variant.price)") {
                                guard variant != offer else { return }
                                angle = nil
                                loaded.removeAll()
                                selection = variant
                            }
                        }
                    } label: {
                        HStack {
                            Text(offer.size.map { "Size \($0)" } ?? "Select a size")
                            Spacer()
                            Image(systemName: "chevron.up.chevron.down")
                        }.frame(minHeight: 44).contentShape(Rectangle())
                    }
                } else if let size = offer.size {
                    Text("Size \(size)")
                }
                Button { saved.toggle(offer) } label: {
                    Label(saved.contains(offer) ? "Remove from Saved" : "Save on this iPhone",
                          systemImage: saved.contains(offer) ? "bookmark.fill" : "bookmark")
                        .frame(maxWidth: .infinity, minHeight: 44)
                }
                if offer.images.contains(where: { $0.host?.lowercased() == "cdn.shopify.com" }) {
                    Button {
                        if let verified = fitting { studio.open(.fitting(verified)) }
                    } label: {
                        Label("Try it on", systemImage: "camera.viewfinder")
                    }
                    .buttonStyle(PrimaryAction())
                    .disabled(fitting == nil)
                    .opacity(fitting == nil ? 0.45 : 1)
                    if fitting == nil && offer.images.count > 1 {
                        Text("Try another photo if this one doesn’t load.").font(.footnote).foregroundStyle(.secondary)
                    }
                }
                if let destination = Retailer(offer.url) {
                    Button { store = destination } label: {
                        Label("Shop at \(offer.url.host ?? offer.store)", systemImage: "arrow.up.right.square")
                            .frame(maxWidth: .infinity, minHeight: 44)
                    }
                }
                Text("Check current prices and availability with the seller. Checkout opens in Safari.")
                    .font(.footnote).foregroundStyle(.secondary)
                if !offer.about.isEmpty {
                    Divider()
                    Text(offer.about).font(.body)
                }
            }.padding(18)
        }
        .background(Color.paper).navigationTitle("Offer").navigationBarTitleDisplayMode(.inline)
        .toolbar(.visible, for: .navigationBar)
        .sheet(item: $store) { StoreBrowser(store: $0) }
    }
}

struct SavedView: View {
    @EnvironmentObject private var saved: SavedOffers
    @State private var confirm = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text("Offers you bookmark here stay on this iPhone. Your stylist’s Saved list is separate.")
                    .font(.footnote).foregroundStyle(.secondary)
                Divider()
                if saved.items.isEmpty {
                    ContentUnavailableView("No saved offers", systemImage: "bookmark",
                                           description: Text("Tap the bookmark on a product to keep its price, size and store."))
                } else {
                    OfferGrid(products: saved.items.map { Listing(featured: $0, variants: []) })
                }
            }.padding(18)
        }
        .background(Color.paper).navigationTitle("Saved")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                if !saved.items.isEmpty {
                    Button("Clear") { confirm = true }
                }
            }
        }
        .confirmationDialog("Remove all offers saved on this iPhone?", isPresented: $confirm, titleVisibility: .visible) {
            Button("Remove offers", role: .destructive) { saved.removeAll() }
        } message: { Text("Your stylist’s wardrobe and chats will stay as they are.") }
    }
}
