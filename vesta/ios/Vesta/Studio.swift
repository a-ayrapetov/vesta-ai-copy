import SwiftUI
import WebKit

struct StudioDestination: Identifiable {
    enum Action { case shop, photo, stylist, fitting(Offer), privacy }
    let id = UUID()
    let action: Action

    var url: URL {
        switch action {
        case .photo: return VestaSite.photo
        case .privacy: return VestaSite.privacy
        default: return VestaSite.shop
        }
    }

    var title: String {
        switch action {
        case .photo: return "Find my look"
        case .stylist: return "My stylist"
        case .shop: return "Shop"
        case .fitting: return "Fitting room"
        case .privacy: return "Photos and privacy"
        }
    }
}

@MainActor
final class StudioRoute: ObservableObject {
    @Published var destination: StudioDestination?
    func open(_ action: StudioDestination.Action) {
        guard destination == nil else { return }
        destination = StudioDestination(action: action)
    }
}

struct StudioView: View {
    let destination: StudioDestination
    @StateObject private var browser = StudioBrowser()
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if browser.loading { ProgressView().frame(height: 32) }
                if let failure = browser.failure {
                    VStack(spacing: 14) {
                        Text(failure)
                        Button("Try again") { browser.start(destination) }.buttonStyle(.bordered)
                    }.padding()
                }
                WebSurface(web: browser.web)
            }
            .background(Color.paper)
            .navigationTitle(destination.title).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button { browser.web.goBack() } label: { Image(systemName: "chevron.left") }
                        .accessibilityLabel("Go back").disabled(!browser.canGoBack)
                }
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .onAppear { if !browser.started { browser.start(destination) } }
            .onDisappear { browser.resolve(false) }
            .sheet(item: $browser.store) { StoreBrowser(store: $0) }
            .alert("Vesta", isPresented: $browser.asking) {
                Button("Cancel", role: .cancel) { browser.resolve(false) }
                Button("Confirm", role: .destructive) { browser.resolve(true) }
            } message: { Text(browser.prompt) }
        }
    }
}

private struct WebSurface: UIViewRepresentable {
    let web: WKWebView
    func makeUIView(context: Context) -> WKWebView { web }
    func updateUIView(_ web: WKWebView, context: Context) {}
}

@MainActor
private final class StudioBrowser: NSObject, ObservableObject, WKNavigationDelegate, WKUIDelegate {
    let web: WKWebView
    @Published var store: Retailer?
    @Published var loading = false
    @Published var canGoBack = false
    @Published var failure: String?
    @Published var asking = false
    private(set) var started = false
    private(set) var prompt = ""
    private var confirmation: ((Bool) -> Void)?
    private var launch: StudioDestination?

    override init() {
        let configuration = WKWebViewConfiguration()
        configuration.limitsNavigationsToAppBoundDomains = true
        configuration.websiteDataStore = .default()
        configuration.applicationNameForUserAgent = [configuration.applicationNameForUserAgent, "VestaIOS/1.0"]
            .compactMap { $0 }.joined(separator: " ")
        web = WKWebView(frame: .zero, configuration: configuration)
        super.init()
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
    }

    func start(_ destination: StudioDestination) {
        started = true
        failure = nil
        launch = destination
        web.load(URLRequest(url: destination.url, cachePolicy: .reloadIgnoringLocalCacheData))
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, VestaSite.secure(url) else {
            decisionHandler(.cancel)
            return
        }
        if VestaSite.internalPage(url) {
            if action.targetFrame == nil {
                decisionHandler(.cancel)
                if action.navigationType == .linkActivated { webView.load(action.request) }
            } else {
                decisionHandler(.allow)
            }
            return
        }
        // Open only an explicit link from Vesta. Never send a form, popup script or redirect to Safari.
        if action.navigationType == .linkActivated, action.sourceFrame.isMainFrame,
           action.request.httpMethod == "GET", let source = webView.url, VestaSite.internalPage(source) {
            store = Retailer(url)
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        loading = true
        failure = nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        loading = false
        canGoBack = webView.canGoBack
        guard let intent = launch else { return }
        launch = nil
        guard let url = webView.url, VestaSite.internalPage(url), ["/shop", "/shop/"].contains(url.path) else { return }
        let payload: String
        switch intent.action {
        case .stylist: payload = ""
        case .fitting(let offer):
            guard offer.valid, offer.canTry, let data = try? JSONEncoder().encode(offer) else {
                failure = "This offer can’t be tried on. Choose another item in Shop."
                return
            }
            payload = String(decoding: data, as: UTF8.self)
        case .photo, .privacy, .shop: return
        }
        // Only the existing Shop flow can start a guest session and hand off a scoped offer.
        // Pass data as a WebKit argument. No product text is interpreted as JavaScript.
        webView.callAsyncJavaScript("""
            if (location.origin !== "https://vestastyles.com" || !/^\\/shop\\/?$/.test(location.pathname)) return false;
            const opener = document.getElementById("studio");
            if (!opener || !document.documentElement.hasAttribute("data-visitor-mode")) return false;
            if (offerJSON) {
                if (typeof window.enter !== "function") return false;
                window.enter(opener, JSON.parse(offerJSON), undefined, "try");
            } else {
                opener.click();
            }
            return true;
            """, arguments: ["offerJSON": payload], in: nil, in: .page) { [weak self] result in
                if case .success(let started) = result, started as? Bool == true { return }
                guard let self, self.web.url?.path == url.path else { return }
                self.failure = "Couldn’t start this fitting or chat. You can continue in Shop."
            }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        failed(error)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        failed(error)
    }

    private func failed(_ error: Error) {
        loading = false
        guard (error as NSError).code != NSURLErrorCancelled else { return }
        failure = "Couldn’t open Vesta. Check your connection."
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        loading = false
        failure = "This page closed. Reopen it when you’re ready."
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard frame.isMainFrame, let url = frame.request.url, VestaSite.internalPage(url), confirmation == nil else {
            completionHandler(false)
            return
        }
        prompt = message
        confirmation = completionHandler
        asking = true
    }

    func resolve(_ accepted: Bool) {
        let answer = confirmation
        confirmation = nil
        asking = false
        answer?(accepted)
    }
}
