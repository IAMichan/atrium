import Foundation

/// A chat at the top of the inbox, as the page told it last (app/src/renderer/src/web/phoneRecents.ts).
/// Empty with a passcode on Atrium and after signing out.
struct Recent: Codable, Hashable {
    let id: String
    let title: String
    let unread: Int

    /// From the page, so nothing in it is certain.
    init?(_ from: Any) {
        guard let from = from as? [String: Any], let id = from["id"] as? String, !id.isEmpty,
            let title = from["title"] as? String, !title.isEmpty
        else { return nil }
        self.id = id
        self.title = title
        unread = max(0, from["unread"] as? Int ?? 0)
    }
}

extension Keep {
    static var recents: [Recent] {
        get {
            guard let data = defaults.data(forKey: "recents") else { return [] }
            return (try? JSONDecoder().decode([Recent].self, from: data)) ?? []
        }
        set { defaults.set(try? JSONEncoder().encode(newValue), forKey: "recents") }
    }
}

/// Where a tap outside the app leads. Only our own widget makes these addresses: the scheme is not
/// registered, so a page or another app cannot open them.
enum Way {
    static let newChat = URL(string: "atrium://new-chat")!
    static let search = URL(string: "atrium://search")!

    static func chat(_ id: String) -> URL {
        var url = URLComponents()
        url.scheme = "atrium"
        url.host = "chat"
        url.queryItems = [URLQueryItem(name: "id", value: id)]
        return url.url!
    }

    /// What the page is asked to open (`open` in app/src/renderer/src/web/phone.ts).
    static func wanted(_ url: URL) -> [String: String]? {
        guard url.scheme == "atrium" else { return nil }
        switch url.host() {
        case "new-chat", "search":
            return ["start": url.host()!]
        case "chat":
            let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
            guard let id = items?.first(where: { $0.name == "id" })?.value, !id.isEmpty else {
                return nil
            }
            return ["chat": id]
        default:
            return nil
        }
    }
}
