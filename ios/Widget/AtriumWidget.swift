import SwiftUI
import WidgetKit

@main
struct AtriumWidgets: WidgetBundle {
    var body: some Widget {
        ChatsWidget()
    }
}

struct ChatsWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "chats", provider: Chats()) { entry in
            ChatsView(entry: entry).tint(Color("Accent"))
                .containerBackground(.background, for: .widget)
        }
        .configurationDisplayName("Chats")
        .description("Your latest chats and how many messages are unread.")
        .supportedFamilies([
            .systemSmall, .systemMedium, .systemLarge, .accessoryCircular, .accessoryRectangular,
            .accessoryInline,
        ])
    }
}

struct Entry: TimelineEntry {
    let date: Date
    let unread: Int
    let chats: [Recent]
}

/// The app and the notifications ask for a new picture when something changed.
struct Chats: TimelineProvider {
    func placeholder(in context: Context) -> Entry { Entry(date: .now, unread: 0, chats: []) }

    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) {
        completion(Entry(date: .now, unread: Keep.badge, chats: Keep.recents))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        let now = Entry(date: .now, unread: Keep.badge, chats: Keep.recents)
        completion(Timeline(entries: [now], policy: .never))
    }
}

struct ChatsView: View {
    @Environment(\.widgetFamily) private var family
    let entry: Entry

    var body: some View {
        switch family {
        case .accessoryCircular:
            VStack(spacing: 0) {
                Image(systemName: "bubble.left.and.bubble.right.fill").font(.caption)
                Text(entry.unread, format: .number).font(.title3.bold())
            }
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(summary)
        case .accessoryInline:
            Label { summary } icon: { Image(systemName: "bubble.left.fill") }
        case .accessoryRectangular:
            VStack(alignment: .leading) {
                Text(verbatim: "Atrium").font(.headline)
                summary
                if let first = entry.chats.first {
                    Text(verbatim: first.title).foregroundStyle(.secondary).privacySensitive()
                }
            }
            .lineLimit(1)
            .frame(maxWidth: .infinity, alignment: .leading)
            .widgetURL(entry.chats.first.map { Way.chat($0.id) })
        case .systemSmall:
            VStack(alignment: .leading, spacing: 6) {
                header
                Spacer(minLength: 0)
                Text(entry.unread, format: .number).font(.system(size: 40, weight: .bold))
                Text("unread").font(.subheadline).foregroundStyle(.secondary)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(summary)
        default:
            list
        }
    }

    private var summary: Text { Text("\(entry.unread) unread") }

    private var header: some View {
        HStack {
            Image(systemName: "bubble.left.and.bubble.right.fill").foregroundStyle(.tint)
            Text(verbatim: "Atrium").font(.headline)
        }
    }

    private var list: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 16) {
                header
                Spacer()
                Link(destination: Way.search) { Image(systemName: "magnifyingglass") }
                    .accessibilityLabel(Text("Search"))
                Link(destination: Way.newChat) { Image(systemName: "square.and.pencil") }
                    .accessibilityLabel(Text("New chat"))
            }
            if entry.chats.isEmpty {
                Spacer(minLength: 0)
                summary.font(.title3.bold())
                Text("Open Atrium to see your chats").font(.subheadline)
                    .foregroundStyle(.secondary)
            }
            ForEach(entry.chats.prefix(family == .systemLarge ? 6 : 3), id: \.id) { chat in
                Link(destination: Way.chat(chat.id)) {
                    HStack {
                        Text(verbatim: chat.title).lineLimit(1).privacySensitive()
                            .fontWeight(chat.unread > 0 ? .semibold : .regular)
                        Spacer()
                        if chat.unread > 0 {
                            Text(chat.unread, format: .number).font(.caption.bold())
                                .foregroundStyle(.white).padding(.horizontal, 7)
                                .padding(.vertical, 2).background(.tint, in: .capsule)
                                .accessibilityLabel(Text("\(chat.unread) unread"))
                        }
                    }
                    .frame(minHeight: family == .systemLarge ? 36 : 22)
                }
            }
            Spacer(minLength: 0)
        }
    }
}
