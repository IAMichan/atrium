import UserNotifications

/// Takes notifications away that were read on another device, or whose call is over.
enum Tidy {
    static func shown() async -> [Shown] {
        await UNUserNotificationCenter.current().deliveredNotifications().map {
            Shown(id: $0.request.identifier, info: $0.request.content.userInfo)
        }
    }

    static func apply(_ note: Note) async {
        guard note.read == true || note.cleared?.isEmpty == false else { return }
        let gone = await shown().filter { $0.goes(with: note) }
        guard !gone.isEmpty else { return }
        UNUserNotificationCenter.current().removeDeliveredNotifications(
            withIdentifiers: gone.map(\.id))
        Keep.badge -= gone.filter(\.counts).count
    }
}
