import UIKit
import UniformTypeIdentifiers
import UserNotifications

/// Atrium in the share menu. It keeps what was shared until Atrium opens, which then asks for the chat.
/// Nothing leaves the device before that.
@objc(ShareViewController)
final class ShareViewController: UIViewController {
    private let label = UILabel()
    private let busy = UIActivityIndicatorView(style: .large)
    private let done = UIButton(configuration: .filled())

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        label.font = .preferredFont(forTextStyle: .title3)
        label.adjustsFontForContentSizeCategory = true
        label.numberOfLines = 0
        label.textAlignment = .center
        done.configuration?.title = String(localized: "Done")
        done.configuration?.buttonSize = .large
        done.isHidden = true
        done.addAction(
            UIAction { [weak self] _ in
                self?.extensionContext?.completeRequest(returningItems: nil)
            }, for: .touchUpInside)
        let stack = UIStackView(arrangedSubviews: [busy, label, done])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 20
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: view.centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: view.centerYAnchor),
            stack.widthAnchor.constraint(lessThanOrEqualTo: view.widthAnchor, constant: -48),
        ])
        busy.startAnimating()
        Task {
            var text = String(localized: "Open Atrium to choose the chat.")
            do {
                try await keep()
                await remind(text)
            } catch {
                Shared.drop()
                text = String(localized: "This could not be shared to Atrium.")
            }
            busy.stopAnimating()
            label.text = text
            done.isHidden = false
        }
    }

    private func keep() async throws {
        let folder = try Shared.start()
        var shared = Shared()
        var texts: [String] = []
        let items = extensionContext?.inputItems.compactMap { $0 as? NSExtensionItem } ?? []
        for provider in items.flatMap({ $0.attachments ?? [] }) {
            if let type = Self.fileType(of: provider) {
                let place = "\(shared.files.count)"
                shared.files.append(
                    try await Self.file(provider, type, to: folder.appending(path: place), place))
            } else if provider.canLoadObject(ofClass: URL.self) {
                if let url = try await Self.object(provider, URL.self) {
                    texts.append(url.absoluteString)
                }
            } else if provider.canLoadObject(ofClass: String.self),
                let text = try await Self.object(provider, String.self)
            {
                texts.append(text)
            }
        }
        shared.text = Self.once(texts).joined(separator: "\n")
        guard !shared.files.isEmpty || !shared.text.isEmpty else {
            throw CocoaError(.fileReadUnknown)
        }
        try shared.save()
    }

    /// Safari gives a page twice: as it is open, and as the site itself calls it, often without the end.
    static func once(_ texts: [String]) -> [String] {
        texts.enumerated().filter { at, text in
            !texts.enumerated().contains { other, longer in
                other != at && (longer == text ? other < at : longer.hasPrefix(text))
            }
        }.map(\.element)
    }

    /// The best form of a file, or nil for a text or a link.
    static func fileType(of provider: NSItemProvider) -> UTType? {
        let types = provider.registeredTypeIdentifiers.compactMap { UTType($0) }
        let file = types.first {
            $0.conforms(to: .image) || $0.conforms(to: .audiovisualContent)
                || $0.conforms(to: .pdf) || $0.conforms(to: .archive)
        }
        // Few people can open the HEIC of an iPhone, and a page gets a JPEG from the photo picker too.
        if let file, file.conforms(to: .heic) || file.conforms(to: .heif), types.contains(.jpeg) {
            return .jpeg
        }
        if let file { return file }
        // A document from Files says what it is, and that it is a file.
        guard types.contains(.fileURL) || provider.suggestedName != nil else { return nil }
        return types.first { $0 != .fileURL && $0 != .url && $0.conforms(to: .data) }
    }

    private static func file(
        _ provider: NSItemProvider, _ type: UTType, to place: URL, _ name: String
    ) async throws -> Shared.File {
        try await withCheckedThrowingContinuation { done in
            // iOS takes its copy away after this, so it moves right here.
            _ = provider.loadFileRepresentation(for: type) { url, _, error in
                do {
                    guard let url else { throw error ?? CocoaError(.fileReadUnknown) }
                    try FileManager.default.copyItem(at: url, to: place)
                    let size = try place.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
                    let real = UTType(filenameExtension: url.pathExtension) ?? type
                    done.resume(
                        returning: Shared.File(
                            name: url.lastPathComponent,
                            type: real.preferredMIMEType ?? "application/octet-stream", size: size,
                            place: name))
                } catch {
                    done.resume(throwing: error)
                }
            }
        }
    }

    private static func object<T: _ObjectiveCBridgeable>(
        _ provider: NSItemProvider, _ type: T.Type
    ) async throws -> T? where T._ObjectiveCType: NSItemProviderReading {
        try await withCheckedThrowingContinuation { done in
            _ = provider.loadObject(ofClass: type) { value, error in
                if let error { done.resume(throwing: error) } else { done.resume(returning: value) }
            }
        }
    }

    /// iOS does not let this open Atrium itself. A tap on a notification does.
    private func remind(_ text: String) async {
        let center = UNUserNotificationCenter.current()
        guard await center.notificationSettings().authorizationStatus == .authorized else { return }
        let content = UNMutableNotificationContent()
        content.title = "Atrium"
        content.body = text
        content.userInfo = ["tag": "shared", "loose": true]
        try? await center.add(
            UNNotificationRequest(identifier: Shared.reminder, content: content, trigger: nil))
    }
}
