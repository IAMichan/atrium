import AppIntents

/// A chat, for Siri and the Shortcuts app.
struct ChatEntity: AppEntity {
    static let typeDisplayRepresentation: TypeDisplayRepresentation = "Chat"
    static let defaultQuery = ChatQuery()

    let id: String
    let title: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(title)") }
}

struct ChatQuery: EntityStringQuery {
    private var all: [ChatEntity] { Keep.recents.map { ChatEntity(id: $0.id, title: $0.title) } }

    func entities(for ids: [String]) async throws -> [ChatEntity] {
        all.filter { ids.contains($0.id) }
    }
    func entities(matching text: String) async throws -> [ChatEntity] {
        all.filter { $0.title.localizedStandardContains(text) }
    }
    func suggestedEntities() async throws -> [ChatEntity] { all }
}

struct OpenChat: OpenIntent {
    static let title: LocalizedStringResource = "Open chat"
    static let description = IntentDescription("Opens one of your latest chats in Atrium.")

    @Parameter(title: "Chat") var target: ChatEntity

    @MainActor
    func perform() async throws -> some IntentResult {
        Opening.shared.want(["chat": target.id])
        return .result()
    }
}

struct NewChat: AppIntent {
    static let title: LocalizedStringResource = "New chat"
    static let description = IntentDescription("Opens Atrium to choose who to write to.")
    static let openAppWhenRun = true

    @MainActor
    func perform() async throws -> some IntentResult {
        Opening.shared.want(["start": "new-chat"])
        return .result()
    }
}

struct SearchAtrium: AppIntent {
    static let title: LocalizedStringResource = "Search in Atrium"
    static let description = IntentDescription("Opens the search of Atrium.")
    static let openAppWhenRun = true

    @MainActor
    func perform() async throws -> some IntentResult {
        Opening.shared.want(["start": "search"])
        return .result()
    }
}

struct AtriumShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(
            intent: OpenChat(), phrases: ["Open \(\.$target) in \(.applicationName)"],
            shortTitle: "Open chat", systemImageName: "bubble.left.fill")
        AppShortcut(
            intent: NewChat(),
            phrases: ["New chat in \(.applicationName)", "New message in \(.applicationName)"],
            shortTitle: "New chat", systemImageName: "square.and.pencil")
        AppShortcut(
            intent: SearchAtrium(), phrases: ["Search in \(.applicationName)"],
            shortTitle: "Search", systemImageName: "magnifyingglass")
    }
}
