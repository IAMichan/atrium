import CoreSpotlight
import UIKit
import WidgetKit

/// The places of the device outside the app that lead into it: the widget, Siri, the search and the
/// menu of the icon. All of them come from the short list in `Keep.recents`.
@MainActor
enum Around {
    static func show(_ chats: [Recent]) {
        guard chats != Keep.recents else { return }
        let changed = chats.map { [$0.id, $0.title] } != Keep.recents.map { [$0.id, $0.title] }
        Keep.recents = chats
        WidgetCenter.shared.reloadAllTimelines()
        if changed { names() }
    }

    /// Also at every start: iOS forgets the search and Siri when there is a new version of the app.
    static func names() {
        AtriumShortcuts.updateAppShortcutParameters()
        menu()
        Task { await search() }
    }

    /// Hold the icon of Atrium.
    private static func menu() {
        let chats = Keep.recents.prefix(2).map {
            item("chat", $0.title, "bubble.left", ["chat": $0.id])
        }
        UIApplication.shared.shortcutItems =
            [
                item(
                    "new-chat", String(localized: "New chat"), "square.and.pencil",
                    ["start": "new-chat"]),
                item("search", String(localized: "Search"), "magnifyingglass", ["start": "search"]),
            ] + chats
    }

    private static func item(_ type: String, _ title: String, _ icon: String, _ info: [String: String])
        -> UIApplicationShortcutItem
    {
        UIApplicationShortcutItem(
            type: type, localizedTitle: title, localizedSubtitle: nil,
            icon: UIApplicationShortcutIcon(systemImageName: icon),
            userInfo: info as [String: NSString])
    }

    /// The names of the chats in the search of the device, never what is in them.
    private static func search() async {
        let index = CSSearchableIndex(name: "chats", protectionClass: .complete)
        try? await index.deleteAllSearchableItems()
        let items = Keep.recents.map { chat in
            let about = CSSearchableItemAttributeSet(contentType: .message)
            about.title = chat.title
            about.contentDescription = String(localized: "Chat in Atrium")
            return CSSearchableItem(
                uniqueIdentifier: chat.id, domainIdentifier: "chats", attributeSet: about)
        }
        if !items.isEmpty { try? await index.indexSearchableItems(items) }
    }

    // MARK: Coming in

    static func open(_ url: URL) {
        if let wanted = Way.wanted(url) { Opening.shared.want(wanted) }
    }
    static func open(_ item: UIApplicationShortcutItem) {
        if let info = item.userInfo { Opening.shared.want(info) }
    }
    static func open(_ activity: NSUserActivity) {
        guard activity.activityType == CSSearchableItemActionType,
            let id = activity.userInfo?[CSSearchableItemActivityIdentifier] as? String
        else { return }
        Opening.shared.want(["chat": id])
    }
}
