import UIKit
import UserNotifications
import WebKit
import WidgetKit

/// What the page asks of the app: app/src/renderer/src/web/phone.ts is the other side.
@MainActor
final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
    private let soft = UIImpactFeedbackGenerator(style: .light)
    private let wrong = UINotificationFeedbackGenerator()
    var permissionChanged: () async -> Void = {}
    var barChanged: (_ dark: Bool) -> Void = { _ in }

    func userContentController(
        _ controller: WKUserContentController, didReceive message: WKScriptMessage
    ) async -> (Any?, String?) {
        // Mail and files in a frame of the page have no business here.
        guard message.frameInfo.isMainFrame, Address.isOwn(message.frameInfo.securityOrigin),
            let body = message.body as? [String: Any], let ask = body["ask"] as? String
        else { return (nil, "Not allowed") }
        do {
            return (try await answer(ask, body) ?? NSNull(), nil)
        } catch {
            return (nil, error.localizedDescription)
        }
    }

    private func answer(_ ask: String, _ body: [String: Any]) async throws -> Any? {
        let center = UNUserNotificationCenter.current()
        switch ask {
        case "push-get":
            return Push.shared.address
        case "push-make":
            guard let key = body["key"] as? String else { throw SealError.wrong }
            do {
                let made = try await Push.shared.make(for: key)
                await permissionChanged()
                return made
            } catch {
                await permissionChanged()
                throw error
            }
        case "push-keep":
            Keep.endpoint = body["endpoint"] as? String
        case "push-drop":
            Push.shared.drop()
        case "shown":
            return await Tidy.shown().map { one in
                let data = one.info.filter {
                    ["chat", "mail", "ids", "loose"].contains($0.key as? String)
                }
                return ["id": one.id, "tag": one.tag, "data": data] as [String: Any]
            }
        case "clear":
            center.removeDeliveredNotifications(withIdentifiers: body["ids"] as? [String] ?? [])
        case "quiet":
            Keep.quiet = body["text"] as? String
        case "haptic":
            if body["error"] as? Bool == true {
                wrong.notificationOccurred(.error)
            } else {
                soft.impactOccurred()
            }
        case "badge":
            Keep.badge = body["count"] as? Int ?? 0
            try await center.setBadgeCount(Keep.badge)
            WidgetCenter.shared.reloadAllTimelines()
        case "recents":
            Around.show((body["chats"] as? [Any] ?? []).prefix(12).compactMap { Recent($0) })
        case "bar":
            barChanged(body["dark"] as? Bool == true)
        case "shared-get":
            guard let shared = Shared.waiting() else { return nil }
            let files = shared.files.map {
                ["name": $0.name, "type": $0.type, "size": $0.size] as [String: Any]
            }
            return ["text": shared.text, "files": files] as [String: Any]
        case "shared-read":
            guard let shared = Shared.waiting() else { throw CocoaError(.fileNoSuchFile) }
            return try shared.read(
                file: body["file"] as? Int ?? -1, from: body["from"] as? Int ?? 0
            ).base64EncodedString()
        case "shared-drop":
            Shared.drop()
        default:
            throw SealError.wrong // a newer page; it goes on without
        }
        return nil
    }
}

/// Where the page is.
enum Address {
    static let page: URL = {
        #if DEBUG
            if let text = UserDefaults.standard.string(forKey: "address"),
                let url = URL(string: text), url.host() == "localhost"
            {
                return url
            }
        #endif
        return URL(string: "https://\(Keep.host)/")!
    }()

    static func isOwn(_ url: URL) -> Bool {
        url.scheme == page.scheme && url.host() == page.host() && url.port == page.port
    }

    @MainActor
    static func isOwn(_ origin: WKSecurityOrigin) -> Bool {
        origin.protocol == page.scheme && origin.host == page.host()
            && (origin.port == 0 ? nil : origin.port) == page.port
    }
}
