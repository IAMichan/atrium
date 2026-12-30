import Foundation

/// What an Atrium sends: `note` in core/internal/push/push.go. sw.js shows the same in a browser.
struct Note: Decodable {
    var title: String?
    var body: String?
    var chat: String?
    var message: String?
    var mail: String?
    var ids: [String]?
    var event: String?
    var join: String?
    var network: String?
    var icon: String?
    var photo: String?
    var read: Bool?
    var batch: Int64?
    var cleared: [Int64]?
    var loose: Bool?
    var ring: Bool?

    /// The place of the notification: a newer one with this tag takes the place of the one before
    /// (app/src/shared/noticeTag.ts).
    var tag: String {
        if let chat, !chat.isEmpty {
            if let message, !message.isEmpty { return "\(chat)#\(message)" }
            return chat
        }
        return [mail, event].compactMap { $0 }.first { !$0.isEmpty } ?? "atrium"
    }

    /// What the page needs when somebody taps it, or when it was read (app/src/renderer/src/web/phone.ts).
    var info: [String: Any] {
        var out: [String: Any] = ["tag": tag]
        out["chat"] = chat
        out["mail"] = mail
        out["event"] = event
        out["ids"] = ids
        out["batch"] = batch
        if loose == true { out["loose"] = true }
        if ring == true { out["ring"] = true }
        if let join, join.hasPrefix("https://") { out["join"] = join }
        return out
    }

    /// The photo of who wrote, or of the group.
    var face: Data? {
        let start = "data:image/jpeg;base64,"
        guard let icon, icon.hasPrefix(start) else { return nil }
        return Data(base64Encoded: String(icon.dropFirst(start.count)))
    }

    static func open(_ userInfo: [AnyHashable: Any]) throws -> Note {
        guard let text = userInfo["m"] as? String, let sealed = Data(base64Encoded: text),
            let keys = Keep.keys
        else { throw SealError.wrong }
        return try JSONDecoder().decode(Note.self, from: Seal.open(sealed, with: keys))
    }
}

/// A notification that is on the screen now, as far as it matters for taking it away.
struct Shown {
    let id: String
    let info: [AnyHashable: Any]

    var tag: String { info["tag"] as? String ?? "" }
    var batch: Int64? { (info["batch"] as? NSNumber)?.int64Value }
    var loose: Bool { info["loose"] as? Bool == true }
    var ring: Bool { info["ring"] as? Bool == true }
    var counts: Bool { info["chat"] != nil && !loose }

    /// Whether this can go now that `note` came in. The same rules as `tidy`, `stopRinging` and
    /// `clearBatches` in sw.js.
    func goes(with note: Note) -> Bool {
        if let batch, note.cleared?.contains(batch) == true { return true }
        guard note.read == true else { return false }
        if note.ring == true { return ring && tag == note.chat }
        let of = note.tag
        guard tag == of || tag.hasPrefix("\(of)#"), !loose else { return false }
        guard let before = note.batch, let batch else { return true }
        return batch <= before
    }
}
