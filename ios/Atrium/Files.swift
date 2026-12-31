import UIKit
import WebKit

/// Gives files that the page saves to iOS: to Photos, Files or another app.
@MainActor
final class Downloads: NSObject, WKDownloadDelegate {
    weak var owner: UIViewController?
    private var places: [ObjectIdentifier: URL] = [:]
    private var ready: [URL] = []
    private var soon: Task<Void, Never>?

    func download(
        _ download: WKDownload, decideDestinationUsing response: URLResponse,
        suggestedFilename: String
    ) async -> URL? {
        let folder = FileManager.default.temporaryDirectory.appending(
            path: UUID().uuidString, directoryHint: .isDirectory)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let name = (suggestedFilename as NSString).lastPathComponent
        let place = folder.appending(path: name.isEmpty ? "file" : name)
        places[ObjectIdentifier(download)] = place
        return place
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let place = places.removeValue(forKey: ObjectIdentifier(download)) else { return }
        ready.append(place)
        shareSoon()
    }

    /// Photos of one message come one after another, and go together. A large one can take longer.
    private func shareSoon() {
        soon?.cancel()
        soon = Task {
            try? await Task.sleep(for: .milliseconds(500))
            if !Task.isCancelled, places.isEmpty { share() }
        }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        places.removeValue(forKey: ObjectIdentifier(download))
        shareSoon()
    }

    private func share() {
        guard !ready.isEmpty, let owner else { return }
        let files = ready
        ready = []
        let sheet = UIActivityViewController(activityItems: files, applicationActivities: nil)
        // On an iPad it needs a place.
        sheet.popoverPresentationController?.sourceView = owner.view
        sheet.popoverPresentationController?.sourceRect = CGRect(
            x: owner.view.bounds.midX, y: owner.view.bounds.midY, width: 0, height: 0)
        sheet.popoverPresentationController?.permittedArrowDirections = []
        sheet.completionWithItemsHandler = { [weak self] chosen, completed, _, _ in
            // Who goes back from Mail or Files is still in the sheet, and can choose something else.
            if chosen != nil, !completed { return }
            for file in files {
                try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
            }
            MainActor.assumeIsolated { self?.share() }
        }
        owner.top.present(sheet, animated: true)
    }
}

/// A file that the page opens in another tab in a browser.
final class FileViewController: UIViewController {
    let web: WKWebView

    init(config: WKWebViewConfiguration, delegate: WKNavigationDelegate & WKUIDelegate) {
        web = WKWebView(frame: .zero, configuration: config)
        super.init(nibName: nil, bundle: nil)
        web.navigationDelegate = delegate
        web.uiDelegate = delegate
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("Made in code") }

    override func loadView() { view = web }

    override func viewDidLoad() {
        super.viewDidLoad()
        navigationItem.rightBarButtonItem = UIBarButtonItem(
            systemItem: .done,
            primaryAction: UIAction { [weak self] _ in self?.dismiss(animated: true) })
    }
}

/// Only without a connection and before the first visit: after that the page opens by itself.
final class OfflineView: UIView {
    init(retry: @escaping () -> Void) {
        super.init(frame: .zero)
        backgroundColor = UIColor(named: "Launch")
        let title = UILabel()
        title.text = String(localized: "Atrium is not reachable")
        title.font = .preferredFont(forTextStyle: .title2)
        let text = UILabel()
        text.text = String(localized: "Check your internet connection and try again.")
        text.font = .preferredFont(forTextStyle: .body)
        text.textColor = .secondaryLabel
        for label in [title, text] {
            label.numberOfLines = 0
            label.textAlignment = .center
            label.adjustsFontForContentSizeCategory = true
        }
        var look = UIButton.Configuration.filled()
        look.title = String(localized: "Try again")
        look.buttonSize = .large
        let button = UIButton(configuration: look, primaryAction: UIAction { _ in retry() })
        let stack = UIStackView(arrangedSubviews: [title, text, button])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 16
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: centerYAnchor),
            stack.widthAnchor.constraint(lessThanOrEqualTo: widthAnchor, constant: -48),
            stack.widthAnchor.constraint(lessThanOrEqualToConstant: 420),
        ])
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("Made in code") }
}

extension UIViewController {
    /// The screen that is on top now: only that one can show another.
    var top: UIViewController {
        guard let next = presentedViewController, !next.isBeingDismissed else { return self }
        return next.top
    }
}
