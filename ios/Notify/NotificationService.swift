import Intents
import UserNotifications
import WidgetKit

/// Apple hands every notification here first. This opens it and puts in who wrote and what. It has
/// about thirty seconds; what is there then is shown.
final class NotificationService: UNNotificationServiceExtension {
    private let lock = NSLock()
    private var give: ((UNNotificationContent) -> Void)?
    private var best: UNNotificationContent?
    private var work: Task<Void, Never>?

    override func didReceive(
        _ request: UNNotificationRequest,
        withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
    ) {
        give = contentHandler
        best = request.content
        work = Task {
            if let note = try? Note.open(request.content.userInfo) {
                await Tidy.apply(note)
                var content = Self.content(of: note, over: request.content)
                hold(content)
                WidgetCenter.shared.reloadAllTimelines()
                if Keep.quiet == nil {
                    if let photo = await Self.photo(of: note),
                        let with = content.mutableCopy() as? UNMutableNotificationContent
                    {
                        with.attachments = [photo]
                        content = with
                        hold(content)
                    }
                    content = await Self.withSender(content, note)
                    hold(content)
                }
            }
            finish()
        }
    }

    override func serviceExtensionTimeWillExpire() {
        work?.cancel()
        finish()
    }

    private func hold(_ content: UNNotificationContent) {
        lock.withLock { best = content }
    }

    private func finish() {
        let (give, best) = lock.withLock {
            defer { self.give = nil }
            return (self.give, self.best)
        }
        if let give, let best { give(best) }
    }

    static func content(of note: Note, over old: UNNotificationContent) -> UNNotificationContent {
        let content = UNMutableNotificationContent()
        let quiet = Keep.quiet
        content.title = quiet == nil ? note.title ?? "Atrium" : "Atrium"
        content.body = quiet ?? note.body ?? old.body
        var info = note.info
        if quiet != nil { info["join"] = nil }
        content.userInfo = info
        content.threadIdentifier = note.chat ?? (note.mail == nil ? "calendar" : "mail")
        content.sound = .default
        if note.ring == true {
            content.sound = UNNotificationSound(named: UNNotificationSoundName("ring.wav"))
            content.interruptionLevel = .timeSensitive
        }
        if info["join"] != nil { content.categoryIdentifier = "join" }
        // Atrium counts again when it opens.
        if note.chat != nil, note.loose != true {
            Keep.badge += 1
        }
        content.badge = Keep.badge as NSNumber
        return content
    }

    /// Shows the photo of who wrote, as a message of a person. The logo of Atrium stays on its corner.
    private static func withSender(
        _ content: UNNotificationContent, _ note: Note
    ) async -> UNNotificationContent {
        guard let chat = note.chat, note.ring != true else { return content }
        let sender = INPerson(
            personHandle: INPersonHandle(value: chat, type: .unknown), nameComponents: nil,
            displayName: content.title, image: note.face.map { INImage(imageData: $0) },
            contactIdentifier: nil, customIdentifier: chat)
        let intent = INSendMessageIntent(
            recipients: nil, outgoingMessageType: .outgoingMessageText, content: content.body,
            speakableGroupName: nil, conversationIdentifier: chat, serviceName: nil, sender: sender,
            attachments: nil)
        let interaction = INInteraction(intent: intent, response: nil)
        interaction.direction = .incoming
        try? await interaction.donate()
        return (try? content.updating(from: intent)) ?? content
    }

    /// The photo that somebody sent: "name.key". It is too large for a notification, so the person's
    /// own Atrium left it on the server, sealed with that key.
    private static func photo(of note: Note) async -> UNNotificationAttachment? {
        guard let parts = note.photo?.split(separator: "."), parts.count == 2,
            parts[0].allSatisfy({ $0.isASCII && ($0.isLetter || $0.isNumber || "-_".contains($0)) }),
            let key = Data(base64URL: String(parts[1])), key.count == 32,
            let url = URL(string: "https://\(Keep.host)/v1/pictures/\(parts[0])")
        else { return nil }
        struct Picture: Decodable { let data: Data }
        let ask = URLRequest(url: url, timeoutInterval: 15)
        guard let (body, response) = try? await URLSession.shared.data(for: ask),
            (response as? HTTPURLResponse)?.statusCode == 200,
            let sealed = try? JSONDecoder().decode(Picture.self, from: body).data,
            let jpeg = try? Seal.openPicture(sealed, key: key)
        else { return nil }
        let file = FileManager.default.temporaryDirectory.appending(path: "\(UUID()).jpg")
        guard (try? jpeg.write(to: file)) != nil else { return nil }
        return try? UNNotificationAttachment(identifier: "photo", url: file)
    }
}
