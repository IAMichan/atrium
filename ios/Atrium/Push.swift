import Intents
import UIKit
import UserNotifications

/// The address of this device for notifications. app/src/renderer/src/web/phonePush.ts asks for it.
@MainActor
final class Push {
    static let shared = Push()
    private var waiting: [UUID: CheckedContinuation<String, Error>] = [:]

    enum Problem: LocalizedError {
        case denied, late, keys
        var errorDescription: String? {
            switch self {
            case .denied: "This device does not allow notifications for Atrium"
            case .late: "The notification service of this device does not answer"
            case .keys: "This device could not keep the keys for notifications"
            }
        }
    }

    func registered(_ token: String) {
        if let old = Keep.token, old != token { Keep.endpoint = nil }
        Keep.token = token
        for one in waiting.values { one.resume(returning: token) }
        waiting = [:]
    }

    func failed(_ error: Error) {
        for one in waiting.values { one.resume(throwing: error) }
        waiting = [:]
    }

    private func register() async throws -> String {
        let id = UUID()
        return try await withCheckedThrowingContinuation { one in
            waiting[id] = one
            UIApplication.shared.registerForRemoteNotifications()
            Task {
                try? await Task.sleep(for: .seconds(60))
                waiting.removeValue(forKey: id)?.resume(throwing: Problem.late)
            }
        }
    }

    /// The address that there is, for the page to give to an Atrium.
    var address: [String: Any]? {
        guard let endpoint = Keep.endpoint, let sender = Keep.sender, let keys = Keep.keys else {
            return nil
        }
        return [
            "endpoint": endpoint, "key": sender, "p256dh": keys.open.base64URL,
            "auth": keys.auth.base64URL,
        ]
    }

    /// Asks the person when that did not happen yet, and makes new keys.
    func make(for sender: String) async throws -> [String: Any] {
        let allowed = try await UNUserNotificationCenter.current()
            .requestAuthorization(options: [.alert, .badge, .sound])
        guard allowed else { throw Problem.denied }
        let token = try await register()
        let keys = PushKeys()
        Keep.dropPush()
        Keep.keys = keys
        guard Keep.keys?.raw == keys.raw else { throw Problem.keys }
        Keep.sender = sender
        #if DEBUG
            let test = true
        #else
            let test = false
        #endif
        return [
            "token": token, "test": test, "p256dh": keys.open.base64URL,
            "auth": keys.auth.base64URL,
        ]
    }

    func drop() {
        Keep.dropPush()
        UIApplication.shared.unregisterForRemoteNotifications()
        UNUserNotificationCenter.current().removeAllDeliveredNotifications()
        INInteraction.deleteAll() // who wrote, which iOS keeps for its suggestions
    }

    /// In the words of a browser.
    static func permission() async -> String {
        switch await UNUserNotificationCenter.current().notificationSettings().authorizationStatus {
        case .notDetermined: "default"
        case .denied: "denied"
        default: "granted"
        }
    }
}

/// What somebody tapped, until the page is far enough to open it.
@MainActor
final class Opening {
    static let shared = Opening()
    private(set) var wanted: [String: Any]?
    var changed: () -> Void = {}

    func want(_ info: [AnyHashable: Any]) {
        wanted = info.reduce(into: [:]) { out, one in
            if let key = one.key as? String { out[key] = one.value }
        }
        changed()
    }

    func take() -> [String: Any]? {
        defer { wanted = nil }
        return wanted
    }
}
