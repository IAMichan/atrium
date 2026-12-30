import UIKit
import UserNotifications
import WidgetKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?
    ) -> Bool {
        let center = UNUserNotificationCenter.current()
        center.delegate = self
        let join = UNNotificationAction(
            identifier: "join", title: String(localized: "Join"), options: .foreground)
        center.setNotificationCategories([
            UNNotificationCategory(identifier: "join", actions: [join], intentIdentifiers: [])
        ])
        // Apple can give a device another name. The page makes a new address then.
        if Keep.endpoint != nil { application.registerForRemoteNotifications() }
        return true
    }

    func application(
        _ application: UIApplication,
        didRegisterForRemoteNotificationsWithDeviceToken token: Data
    ) {
        Push.shared.registered(token.map { String(format: "%02x", $0) }.joined())
    }

    func application(
        _ application: UIApplication,
        didFailToRegisterForRemoteNotificationsWithError error: Error
    ) {
        Push.shared.failed(error)
    }

    /// Something was read on another device, or a call is over there.
    func application(
        _ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any],
        fetchCompletionHandler done: @escaping (UIBackgroundFetchResult) -> Void
    ) {
        guard let note = try? Note.open(userInfo) else { return done(.failed) }
        Task {
            await Tidy.apply(note)
            try? await UNUserNotificationCenter.current().setBadgeCount(Keep.badge)
            WidgetCenter.shared.reloadAllTimelines()
            done(.newData)
        }
    }
}

extension AppDelegate: UNUserNotificationCenterDelegate {
    private var page: PageViewController? {
        UIApplication.shared.connectedScenes
            .compactMap { ($0 as? UIWindowScene)?.keyWindow?.rootViewController }
            .compactMap { $0 as? PageViewController }.first
    }

    /// Whoever is busy in Atrium sees the message there.
    func userNotificationCenter(
        _ center: UNUserNotificationCenter, willPresent notification: UNNotification,
        withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void
    ) {
        if notification.request.identifier == Shared.reminder {
            page?.takeShared() // shared from beside Atrium, on an iPad
            return done([])
        }
        Task {
            done(await page?.inUse() == true ? [] : [.banner, .list, .sound, .badge])
        }
    }

    func userNotificationCenter(
        _ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
        withCompletionHandler done: @escaping () -> Void
    ) {
        defer { done() }
        let info = response.notification.request.content.userInfo
        if response.actionIdentifier == "join", let link = info["join"] as? String,
            let url = URL(string: link), url.scheme == "https"
        {
            UIApplication.shared.open(url)
            return
        }
        let what = info.filter { ["chat", "mail", "event"].contains($0.key as? String) }
        if !what.isEmpty { Opening.shared.want(what) }
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(
        _ scene: UIScene, willConnectTo session: UISceneSession,
        options: UIScene.ConnectionOptions
    ) {
        guard let scene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: scene)
        window.rootViewController = PageViewController()
        window.makeKeyAndVisible()
        self.window = window
        Around.names()
        // What started the app: the widget, the menu of the icon or the search of the device.
        if let url = options.urlContexts.first?.url { Around.open(url) }
        if let item = options.shortcutItem { Around.open(item) }
        if let activity = options.userActivities.first { Around.open(activity) }
    }

    func scene(_ scene: UIScene, openURLContexts contexts: Set<UIOpenURLContext>) {
        if let url = contexts.first?.url { Around.open(url) }
    }

    func scene(_ scene: UIScene, continue activity: NSUserActivity) { Around.open(activity) }

    func windowScene(
        _ windowScene: UIWindowScene, performActionFor item: UIApplicationShortcutItem,
        completionHandler done: @escaping (Bool) -> Void
    ) {
        Around.open(item)
        done(true)
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        (window?.rootViewController as? PageViewController)?.becameActive()
    }
}
