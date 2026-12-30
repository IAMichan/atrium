import Foundation
import Security
import UserNotifications

/// What the app and its extensions both know. It is in the App Group; the keys are in the keychain.
enum Keep {
    static let group = Bundle.main.object(forInfoDictionaryKey: "AtriumGroup") as? String ?? ""
    static let host = Bundle.main.object(forInfoDictionaryKey: "AtriumHost") as? String ?? ""
    static let defaults = UserDefaults(suiteName: group) ?? .standard

    /// The name that the server gave to this device, such as apple:0123…
    static var endpoint: String? {
        get { defaults.string(forKey: "endpoint") }
        set { defaults.set(newValue, forKey: "endpoint") }
    }
    /// What Apple calls this device. It changes now and then.
    static var token: String? {
        get { defaults.string(forKey: "token") }
        set { defaults.set(newValue, forKey: "token") }
    }
    /// The public key of the Atrium that sends.
    static var sender: String? {
        get { defaults.string(forKey: "sender") }
        set { defaults.set(newValue, forKey: "sender") }
    }
    /// With a passcode on Atrium a notification says only this.
    static var quiet: String? {
        get { defaults.string(forKey: "quiet") }
        set { defaults.set(newValue, forKey: "quiet") }
    }
    /// The number on the icon.
    static var badge: Int {
        get { defaults.integer(forKey: "badge") }
        set { defaults.set(max(0, newValue), forKey: "badge") }
    }

    static func dropPush() {
        endpoint = nil
        sender = nil
        keys = nil
    }

    // MARK: Keys

    private static var item: [CFString: Any] {
        [
            kSecClass: kSecClassGenericPassword, kSecAttrService: "atrium-push",
            kSecAttrAccessGroup: group, kSecUseDataProtectionKeychain: true,
        ]
    }

    static var keys: PushKeys? {
        get {
            var found: CFTypeRef?
            let ask = item.merging([kSecReturnData: true]) { $1 }
            guard SecItemCopyMatching(ask as CFDictionary, &found) == errSecSuccess,
                let raw = found as? Data
            else { return nil }
            return try? PushKeys(raw: raw)
        }
        set {
            SecItemDelete(item as CFDictionary)
            guard let newValue else { return }
            // A notification also comes while the phone is locked. The keys never leave this device.
            let add = item.merging([
                kSecValueData: newValue.raw,
                kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
            ]) { $1 }
            SecItemAdd(add as CFDictionary, nil)
        }
    }
}

/// What came in from the share menu, until the page takes it.
struct Shared: Codable {
    struct File: Codable {
        let name: String
        let type: String
        let size: Int
        /// Its name in the folder.
        let place: String
    }
    var text = ""
    var files: [File] = []
    var at = Date()

    /// Older than this the person has given up on it, as in web/shared.ts.
    static let keep: TimeInterval = 60 * 60

    static var folder: URL? {
        FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: Keep.group)?
            .appending(path: "Shared", directoryHint: .isDirectory)
    }
    private static var list: URL? { folder?.appending(path: "list.json") }

    /// The notification of the share menu that says to open Atrium.
    static let reminder = "shared"

    static func drop() {
        UNUserNotificationCenter.current().removeDeliveredNotifications(
            withIdentifiers: [reminder])
        if let folder { try? FileManager.default.removeItem(at: folder) }
    }

    /// Empties the folder for something new.
    static func start() throws -> URL {
        guard let folder else { throw CocoaError(.fileNoSuchFile) }
        drop()
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }

    func save() throws {
        guard let list = Self.list else { throw CocoaError(.fileNoSuchFile) }
        try JSONEncoder().encode(self).write(to: list, options: .completeFileProtectionUnlessOpen)
    }

    static func waiting(now: Date = Date()) -> Shared? {
        guard let list, let data = try? Data(contentsOf: list),
            let shared = try? JSONDecoder().decode(Shared.self, from: data)
        else { return nil }
        guard now.timeIntervalSince(shared.at) < keep else {
            drop()
            return nil
        }
        return shared
    }

    /// A part of a file: what the page takes in at once.
    static let part = 3 << 18

    func read(file: Int, from: Int) throws -> Data {
        guard files.indices.contains(file), from >= 0, let folder = Self.folder else {
            throw CocoaError(.fileNoSuchFile)
        }
        let handle = try FileHandle(forReadingFrom: folder.appending(path: files[file].place))
        defer { try? handle.close() }
        try handle.seek(toOffset: UInt64(from))
        return try handle.read(upToCount: Self.part) ?? Data()
    }
}
