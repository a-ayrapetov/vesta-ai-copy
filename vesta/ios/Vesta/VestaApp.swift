import SwiftUI
import UIKit

extension Color {
    static let paper = Color(red: 250/255, green: 248/255, blue: 244/255)
    static let cherry = Color(red: 112/255, green: 32/255, blue: 55/255)
    static let coffee = Color(red: 39/255, green: 28/255, blue: 25/255)
}

@main
struct VestaApp: App {
    @StateObject private var saved = SavedOffers()
    @StateObject private var studio = StudioRoute()

    var body: some Scene {
        WindowGroup {
            TabView {
                NavigationStack { ShopView() }
                    .tabItem { Label("Shop", systemImage: "magnifyingglass") }
                NavigationStack { SavedView() }
                    .tabItem { Label("Saved", systemImage: "bookmark") }
                NavigationStack { StylistView() }
                    .tabItem { Label("Stylist", systemImage: "sparkles") }
            }
            .environmentObject(saved)
            .environmentObject(studio)
            .tint(.cherry)
            .preferredColorScheme(.light)
            .fullScreenCover(item: $studio.destination) { destination in
                StudioView(destination: destination).tint(.cherry)
            }
            .alert("Saved on this iPhone", isPresented: Binding(
                get: { saved.error != nil }, set: { if !$0 { saved.error = nil } }
            )) {
                Button("OK", role: .cancel) {}
            } message: { Text(saved.error ?? "") }
        }
    }
}

struct PrimaryAction: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.headline).padding(.horizontal, 12)
            .frame(maxWidth: .infinity, minHeight: 52)
            .foregroundStyle(Color.paper)
            .background(Color.cherry.opacity(configuration.isPressed ? 0.75 : 1), in: RoundedRectangle(cornerRadius: 9))
    }
}

private struct Masthead: View {
    @EnvironmentObject var studio: StudioRoute
    var body: some View {
        VStack(spacing: 10) {
            HStack {
                Text("Vesta").font(.system(.largeTitle, design: .serif, weight: .bold))
                    .tracking(-1.8).accessibilityAddTraits(.isHeader)
                Spacer()
                Button { studio.open(.stylist) } label: {
                    Label("My stylist", systemImage: "sparkles").font(.subheadline.weight(.medium))
                        .frame(minHeight: 44)
                }
            }
            Divider()
        }
    }
}

private struct Inspiration: View {
    @EnvironmentObject var studio: StudioRoute
    private static let campaign: UIImage? = {
        guard let url = Bundle.main.url(forResource: "Campaign", withExtension: "webp") else { return nil }
        return UIImage(contentsOfFile: url.path)
    }()

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let artwork = Self.campaign {
                Color.clear.aspectRatio(1.55, contentMode: .fit)
                    .overlay(Image(uiImage: artwork).resizable().scaledToFill(), alignment: .top)
                    .clipShape(RoundedRectangle(cornerRadius: 6))
                    .accessibilityLabel("Espresso leather jacket, cream tank and pleated trousers")
            }
            Text("What should I wear?").font(.system(.largeTitle, design: .serif))
                .foregroundStyle(Color.cherry).accessibilityAddTraits(.isHeader)
            Text("Start with a photo of yourself or an outfit you love.")
            Button { studio.open(.photo) } label: {
                Label("Find my look", systemImage: "camera.viewfinder")
            }.buttonStyle(PrimaryAction())
            Text("Review your photo before you send it.")
                .font(.footnote).foregroundStyle(.secondary)
        }
    }
}

private struct ShopView: View {
    enum Phase { case start, searching, results([Listing]), failed(String) }
    @State private var query = ""
    @State private var submitted = ""
    @State private var phase: Phase = .start
    @State private var task: Task<Void, Never>?
    @State private var sort = SortOrder.relevance
    @FocusState private var editing: Bool
    @EnvironmentObject var studio: StudioRoute

    enum SortOrder: String, CaseIterable {
        case relevance = "Best match", low = "Lowest price", high = "Highest price"
        func order(_ values: [Listing]) -> [Listing] {
            switch self {
            case .relevance: return values
            case .low: return values.sorted { $0.featured.priceCents < $1.featured.priceCents }
            case .high: return values.sorted { $0.featured.priceCents > $1.featured.priceCents }
            }
        }
    }

    var body: some View {
        VStack(spacing: 12) {
            Masthead()
            HStack(spacing: 8) {
                TextField("Linen pants, size 8", text: $query)
                    .focused($editing).submitLabel(.search).onSubmit { search(query) }
                    .accessibilityLabel("Search by style, size or budget")
                if !query.isEmpty || !submitted.isEmpty {
                    Button {
                        task?.cancel()
                        query = ""
                        submitted = ""
                        phase = .start
                    } label: { Image(systemName: "xmark.circle.fill").frame(width: 44, height: 44) }
                    .accessibilityLabel("Clear search")
                }
                Button { search(query) } label: {
                    Image(systemName: "magnifyingglass").foregroundStyle(Color.paper)
                        .frame(width: 48, height: 48).background(Color.cherry, in: RoundedRectangle(cornerRadius: 8))
                }.accessibilityLabel("Search stores")
            }
            .padding(.leading, 12)
            .background(Color.white, in: RoundedRectangle(cornerRadius: 8))
            .overlay(RoundedRectangle(cornerRadius: 8).stroke(Color.coffee.opacity(0.2)))
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    switch phase {
                    case .start:
                        Inspiration()
                        Text("Shop by style").font(.system(.title2, design: .serif))
                        ForEach(["Black boots under $200", "Linen shirts", "Silk dresses"], id: \.self) { phrase in
                            Divider()
                            Button { search(phrase) } label: {
                                HStack {
                                    Text(phrase)
                                    Spacer()
                                    Image(systemName: "arrow.up.right")
                                }.frame(minHeight: 44).contentShape(Rectangle())
                            }
                        }
                        Button("Photos and privacy") { studio.open(.privacy) }
                            .font(.footnote).frame(minHeight: 44)
                    case .searching:
                        ProgressView("Searching stores…").frame(maxWidth: .infinity, minHeight: 180)
                    case .failed(let description):
                        Text(description)
                        Button("Try again") { search(submitted) }.buttonStyle(.bordered)
                    case .results(let products):
                        Text(submitted).font(.system(.title2, design: .serif))
                        if products.isEmpty {
                            Text("No matches. Try a broader search or a different size.")
                        } else {
                            HStack {
                                Text("\(products.count) found").foregroundStyle(.secondary)
                                Spacer()
                                Picker("Order", selection: $sort) {
                                    ForEach(SortOrder.allCases, id: \.self) { Text($0.rawValue).tag($0) }
                                }
                            }
                            OfferGrid(products: sort.order(products))
                        }
                    }
                }.padding(.vertical, 8).frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollDismissesKeyboard(.immediately)
            .id(submitted)
        }
        .padding(.horizontal, 18).foregroundStyle(Color.coffee)
        .background(Color.paper).toolbar(.hidden, for: .navigationBar)
    }

    private func search(_ input: String) {
        let words = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !(words == submitted && isSearching) else { return }
        editing = false
        task?.cancel()
        query = words
        submitted = words
        phase = .searching
        task = Task { @MainActor in
            do {
                let values = try await Catalog.search(words)
                if !Task.isCancelled { phase = .results(values) }
            } catch {
                if !Task.isCancelled {
                    phase = .failed((error as? Catalog.SearchError ?? .unavailable).localizedDescription)
                }
            }
        }
    }

    private var isSearching: Bool {
        if case .searching = phase { return true }
        return false
    }
}

private struct StylistView: View {
    @EnvironmentObject var studio: StudioRoute
    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Inspiration()
                Divider()
                Button { studio.open(.stylist) } label: {
                    Label("Ask my stylist", systemImage: "sparkles").frame(minHeight: 44)
                }
                Text("Ask for outfit ideas, open your fit profile or revisit your fitting room.")
                Button("Shop and try on") { studio.open(.shop) }.frame(minHeight: 44)
                Divider()
                Text("Your stylist’s wardrobe and chats stay in this app’s web workspace. The Saved tab holds a separate list on this iPhone.")
                    .font(.footnote).foregroundStyle(.secondary)
                Button("Photos and privacy") { studio.open(.privacy) }.frame(minHeight: 44)
            }.padding(18)
        }.background(Color.paper).navigationTitle("My stylist")
    }
}
