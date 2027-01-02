import UIKit
import WebKit

/// The page has buttons of its own above the keyboard, so the bar of iOS with the arrows goes.
private final class PageView: WKWebView {
    override var inputAccessoryView: UIView? { nil }
}

/// The page of Atrium: the same screens as in a browser and on the desktop.
final class PageViewController: UIViewController {
    private let bridge = Bridge()
    private var web: WKWebView!
    private var watching: [NSKeyValueObservation] = []
    private var offline: OfflineView?
    private var loaded = false
    private var asking: Task<Void, Never>?
    private let files = Downloads()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(named: "Launch")
        files.owner = self
        bridge.permissionChanged = { [weak self] in await self?.tellPermission() }
        bridge.barChanged = { [weak self] in self?.dark = $0 }
        Opening.shared.changed = { [weak self] in self?.openWanted() }
        // The tap that started the app can be here before this.
        if Opening.shared.wanted != nil { openWanted() }
        Task {
            make(permission: await Push.permission())
            load()
        }
    }

    private func make(permission: String) {
        let config = WKWebViewConfiguration()
        config.limitsNavigationsToAppBoundDomains = true
        config.allowsInlineMediaPlayback = true
        config.allowsPictureInPictureMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.preferences.isElementFullscreenEnabled = true
        config.applicationNameForUserAgent = "Version/18.0 Safari/604.1 AtriumApp"
        config.userContentController.addScriptMessageHandler(
            bridge, contentWorld: .page, name: "atrium")
        config.userContentController.addUserScript(
            WKUserScript(
                source: "window.atriumPhone = { permission: '\(permission)' }",
                injectionTime: .atDocumentStart, forMainFrameOnly: true))

        web = PageView(frame: view.bounds, configuration: config)
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        web.isOpaque = false
        web.backgroundColor = .clear
        // The page knows about the notch and the home bar itself.
        web.scrollView.contentInsetAdjustmentBehavior = .never
        #if DEBUG
            web.isInspectable = true
        #endif
        view.addSubview(web)
        watching = [
            web.observe(\.themeColor) { [weak self] web, _ in
                MainActor.assumeIsolated { self?.follow(web.themeColor) }
            },
            // The screen stays on during a video call, as in the phone app.
            web.observe(\.cameraCaptureState) { web, _ in
                MainActor.assumeIsolated {
                    UIApplication.shared.isIdleTimerDisabled = web.cameraCaptureState == .active
                }
            },
        ]
    }

    // MARK: The look

    private var dark = false {
        didSet { if dark != oldValue { setNeedsStatusBarAppearanceUpdate() } }
    }
    override var preferredStatusBarStyle: UIStatusBarStyle { dark ? .lightContent : .darkContent }

    /// The page tells more exactly what is under the bar, after its first screen.
    private func follow(_ color: UIColor?) {
        guard let color else { return }
        view.backgroundColor = color
        web.underPageBackgroundColor = color
        var white: CGFloat = 0
        dark = color.getWhite(&white, alpha: nil) && white < 0.5
    }

    // MARK: Loading

    private func load() {
        web.load(URLRequest(url: Address.page, timeoutInterval: 30))
    }

    private func showOffline() {
        guard offline == nil else { return }
        let sorry = OfflineView { [weak self] in
            self?.hideOffline()
            self?.load()
        }
        sorry.frame = view.bounds
        sorry.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(sorry)
        offline = sorry
    }

    private func hideOffline() {
        offline?.removeFromSuperview()
        offline = nil
    }

    // MARK: Telling the page

    func becameActive() {
        guard web != nil else { return }
        if offline != nil {
            hideOffline()
            load()
        }
        Task {
            await tellPermission()
            takeShared()
        }
    }

    func takeShared() {
        guard Shared.waiting() != nil else { return }
        Task { _ = await call("page.shared?.()") }
    }

    /// The person may have been in the settings of the device.
    private func tellPermission() async {
        let now = await Push.permission()
        guard loaded else { return }
        _ = await call(
            "const old = app.permission; app.permission = now;"
                + "if (old !== now) window.dispatchEvent(new Event('focus'))", ["now": now])
    }

    func inUse() async -> Bool {
        guard loaded, UIApplication.shared.applicationState == .active else { return false }
        return await call("return page.inUse?.() === true") as? Bool == true
    }

    /// Opens what was tapped. After a start the page first has to get its chats.
    private func openWanted() {
        asking?.cancel()
        asking = Task {
            for _ in 0..<300 {
                if loaded, let wanted = Opening.shared.wanted,
                    await call(
                        "if (!page.open) return false; page.open(what); return true",
                        ["what": wanted]) as? Bool == true
                {
                    _ = Opening.shared.take()
                    return
                }
                try? await Task.sleep(for: .milliseconds(200))
                if Task.isCancelled { return }
            }
        }
    }

    private func call(_ script: String, _ arguments: [String: Any] = [:]) async -> Any? {
        guard let web, let here = web.url, Address.isOwn(here) else { return nil }
        return try? await web.callAsyncJavaScript(
            "const app = window.atriumPhone; const page = app?.page ?? {}; if (!app) return null;"
                + script, arguments: arguments, contentWorld: .page)
    }
}

// MARK: Where links go

extension PageViewController: WKNavigationDelegate {
    func webView(
        _ webView: WKWebView, decidePolicyFor action: WKNavigationAction
    ) async -> WKNavigationActionPolicy {
        guard let url = action.request.url else { return .cancel }
        if action.shouldPerformDownload { return .download }
        // A mail or a document in a frame: the page decides what may be there.
        if let frame = action.targetFrame, !frame.isMainFrame { return .allow }
        if Address.isOwn(url) || ["about", "blob"].contains(url.scheme) { return .allow }
        openOutside(url)
        return .cancel
    }

    func webView(
        _ webView: WKWebView, decidePolicyFor response: WKNavigationResponse
    ) async -> WKNavigationResponsePolicy {
        response.canShowMIMEType ? .allow : .download
    }

    func webView(
        _ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload
    ) {
        download.delegate = files
    }

    func webView(
        _ webView: WKWebView, navigationResponse: WKNavigationResponse,
        didBecome download: WKDownload
    ) {
        download.delegate = files
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
        if webView === web { loaded = false }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === web else { return }
        loaded = true
        hideOffline()
        Task { await tellPermission() }
    }

    func webView(
        _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
        withError error: Error
    ) {
        let error = error as NSError
        // A link that opened somewhere else, or became a download.
        let harmless =
            error.code == NSURLErrorCancelled || error.domain == "WebKitErrorDomain"
        if webView === web, !harmless { showOffline() }
    }

    /// iOS takes the memory back of an app that was away for long.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        if webView === web { webView.reload() }
    }

    private func openOutside(_ url: URL) {
        let known = ["https", "http", "mailto", "tel", "sms", "facetime", "maps"]
        guard let scheme = url.scheme?.lowercased(), known.contains(scheme) else { return }
        UIApplication.shared.open(url)
    }
}

// MARK: What the page may do

extension PageViewController: WKUIDelegate {
    func webView(
        _ webView: WKWebView, createWebViewWith config: WKWebViewConfiguration,
        for action: WKNavigationAction, windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        guard let url = action.request.url else { return nil }
        // A file of a chat: over the page, with a button to go back.
        if Address.isOwn(url) || url.scheme == "blob" {
            let sheet = FileViewController(config: config, delegate: self)
            top.present(UINavigationController(rootViewController: sheet), animated: true)
            return sheet.web
        }
        openOutside(url)
        return nil
    }

    func webViewDidClose(_ webView: WKWebView) {
        if webView !== web { presentedViewController?.dismiss(animated: true) }
    }

    /// iOS asked the person already; the page itself does not have to ask again.
    func webView(
        _ webView: WKWebView, decideMediaCapturePermissionsFor origin: WKSecurityOrigin,
        initiatedBy frame: WKFrameInfo, type: WKMediaCaptureType
    ) async -> WKPermissionDecision {
        frame.isMainFrame && Address.isOwn(origin) ? .grant : .deny
    }

    func webView(
        _ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo
    ) async {
        _ = await ask(message, cancel: false)
    }

    func webView(
        _ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
        initiatedByFrame frame: WKFrameInfo
    ) async -> Bool {
        await ask(message, cancel: true)
    }

    private func ask(_ message: String, cancel: Bool) async -> Bool {
        await withCheckedContinuation { done in
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            if cancel {
                alert.addAction(
                    UIAlertAction(title: String(localized: "Cancel"), style: .cancel) { _ in
                        done.resume(returning: false)
                    })
            }
            alert.addAction(
                UIAlertAction(title: String(localized: "OK"), style: .default) { _ in
                    done.resume(returning: true)
                })
            top.present(alert, animated: true)
        }
    }
}
