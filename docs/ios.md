# Atrium for iPhone and iPad

An app for the App Store. It shows the same screens as [Atrium in the browser](web.md) and works in the
same way: you sign in, and see the chats of your computer, of an always-on Atrium or of the Cloud. Around those
screens is a small program in Swift for what a web page cannot do.

**It is not in the store yet.** What is still needed is [below](#to-the-store).

## What the app does that the home screen does not

- A widget for the home screen and the lock screen, with your unread messages and latest chats.
- Siri, Shortcuts and the search of the device open a chat, start a new one or search in Atrium. So does the menu when you hold the icon.
  They know the names of your six latest chats, and none when Atrium has a passcode. A chat that you locked is never in it.
- Notifications show the photo of who wrote, and the photo or sticker that came in.
- When you read a chat somewhere else its notification goes away, also while Atrium is closed. iOS decides when a closed
  app may do this: mostly at once, sometimes later. It does not do it after you swiped the app away, until you open it again.
- A call has a ringing sound of its own, and rings again every 8 seconds until it is over. The sound of a call goes on when you go to another app or the
  screen turns off.
- Atrium is in the share menu, for texts, links, photos, videos and files.
- The number of unread chats is on the icon, and taps and swipes can be felt.
- iOS remembers that Atrium may use the camera and microphone.

## What it does not do

- **Show the full screen of a phone call.** That takes CallKit and a push message of another kind, and it can only be tried on a real iPhone with a
  paid developer account. It is the first thing to add after that.
- Keep the picture of your own camera going in the background. iOS stops the camera of an app that you leave; the sound goes on.
- Choose between the earpiece and the speaker by itself. Use the control centre.
- Answer from the notification: the app has to open to reach your Atrium.
- Connect a network. The app never asks for the sign-in of WhatsApp, Slack or another network, and keeps none on the device. Do that in Atrium
  on your computer, or in the browser when your Atrium is in the Cloud. A mailbox or calendar can be added here. The rules of the App Store
  ([5.1.1](https://developer.apple.com/app-store/review/guidelines/#data-collection-and-storage)) limit what an app may do with such sign-ins.
- Show the logos of networks. It always has the choice **Letters** of Settings, Appearance: most networks want to give permission before an app shows
  their logo, and the App Store asks for that permission ([5.2.1](https://developer.apple.com/app-store/review/guidelines/#intellectual-property)). Mail still shows the logos of senders.
- Use a sync server of your own. It opens `atrium.infaris.app` only. Use the browser for another server, or build the app
  with your own `ATRIUM_HOST`.
- Make an account, or anything else that [a browser cannot do](web.md#what-a-browser-cannot-do).

## How it works

| Folder | What it is |
| --- | --- |
| `ios/Atrium` | The app: the page in a `WKWebView`, and what the page can ask of it |
| `ios/Notify` | Opens a sealed notification before iOS shows it |
| `ios/Share` | Atrium in the share menu |
| `ios/Widget` | The widget |
| `ios/Shared` | What these use together |
| `ios/project.yml` | The project. `xcodegen` makes `Atrium.xcodeproj` of it, which is not in git |
| `ios/store` | Texts, answers and pictures for the store |

- **The page and the app** talk through `app/src/renderer/src/web/phone.ts` and `ios/Atrium/Bridge.swift`. Only the page
  itself can ask, not a mail or file in it. A page that is newer than the app goes on without an answer it does not get.
- **Notifications.** Only who has the key of Apple can send to an app, so that key is on the sync server. Your Atrium
  seals the message for your device, as it does for a browser, and gives it to the sync server, which passes it on. Neither
  the server nor Apple can read it. The keys to open it are in the keychain of the device and do not leave it.
  Code: `core/internal/push`, `core/internal/sync/apple.go` and `core/internal/syncserver/apple.go`.
- **The latest chats** for the widget, Siri, the search and the menu of the icon come from the page (`web/phoneRecents.ts`) and stay on the device
  (`ios/Shared/Recent.swift`). Signing out empties them.
- **Licence.** Atrium is under the AGPL, and the terms of the App Store can clash with that. Only who owns code can also allow it there. So take no code of
  others into `ios/`, also not from a contributor, before that is settled. Ask advice about it before the first version goes to the store.
- **New versions.** The screens come from the server, so most changes need no new app. Only a change in `ios/` does.

## Build and try it

You need a Mac with Xcode 26 or newer and `brew install xcodegen`.

```sh
cd ios
xcodegen
open Atrium.xcodeproj
```

Choose a simulator and press Run. To use an Atrium on this computer, give the launch argument
`-address http://localhost:8790` (Product, Scheme, Edit Scheme, Arguments). Only a Debug build listens to it.

The tests are under Product, Test. CI runs them too when something in `ios/` changes. A simulator has no camera and gets no notifications from
Apple. `xcrun simctl push` shows one, but does not run `ios/Notify`, so a sealed one stays closed. The tests do run that code.

On your own iPhone it needs a team: `ATRIUM_APPLE_TEAM=ABCDE12345 xcodegen`.

## To the store

Only the owner of the developer account can do steps 1 to 4. Do not put keys or passwords in this
repository, an issue or a chat: they belong in the Env vault.

1. **Membership.** Finish the enrolment in the [Apple Developer Program](https://developer.apple.com/programs/enroll/). With an account for one
   person, the store shows the name of that person as the seller. Accept the agreements in App Store Connect. The ten characters under Membership are the *team*.
2. **The apps.** In [Identifiers](https://developer.apple.com/account/resources/identifiers/list) make `com.infaris.atrium` with Push Notifications, App Groups, Associated Domains,
   Communication Notifications and Time Sensitive Notifications, `com.infaris.atrium.notify` with App Groups and the last two, and
   `com.infaris.atrium.share` and `com.infaris.atrium.widget` with App Groups. The group is `group.com.infaris.atrium`. Xcode can also do this by itself the first time you build with the team.
3. **The key for notifications.** Under Keys make one for Apple Push Notifications service, for sandbox and production. You can download the `.p8` file
   once. Put it in the Env vault, and give the sync server `ATRIUM_SYNC_APPLE_APP`, `ATRIUM_SYNC_APPLE_KEY_ID` and `ATRIUM_SYNC_APPLE_KEY`
   ([sync.md](sync.md)). Without them everything works except notifications in the app.
4. **The page in the store.** Make a new app in [App Store Connect](https://appstoreconnect.apple.com). The texts are in [`ios/store/listing.md`](../ios/store/listing.md), the
   answers about privacy, encryption, age and the Digital Services Act in [`ios/store/privacy.md`](../ios/store/privacy.md).
5. **The server first.** The server and page with support for the app have to be live before the app is tried.
6. **Try it on a real iPhone**, with the list below.
7. **Send a version:** `ATRIUM_APPLE_TEAM=ABCDE12345 ios/release.sh 1.0.0`. A few minutes later it is in TestFlight.
8. **The demo account** and the notes for the reviewer: [`ios/store/review.md`](../ios/store/review.md).
9. Choose the build in App Store Connect, let it wait for your own click after approval, and press Submit for Review.

### To try on a real iPhone

- [ ] Sign in with a password, and with a passkey
- [ ] A notification with the app open, in the background, swiped away and with the phone locked
- [ ] The same chat read on the computer: the notification goes away
- [ ] A photo in a notification, and the photo of the sender
- [ ] With a passcode on Atrium the notification does not say who or what
- [ ] A tap on a notification opens the right chat, also when Atrium was closed
- [ ] Call and be called, with sound and with video; go to another app and turn off the screen during the call; Bluetooth
- [ ] A normal phone call comes in during a call
- [ ] Take a photo, make a video, record and play a voice message
- [ ] Save a photo, open and share a PDF
- [ ] Lock Atrium with a passcode and Face ID
- [ ] Hands-free, also with the screen off, and that it stops listening when you turn it off
- [ ] Share a text, a link, ten photos and a long video to Atrium
- [ ] The widget on the home screen and the lock screen: the number changes, a tap opens the right chat
- [ ] "Open … in Atrium" with Siri, a chat in the search of the device, and the menu of the icon, also when Atrium was closed
- [ ] With a passcode on Atrium, and after signing out, none of these show a name
- [ ] Send your location; speak a message
- [ ] No internet when it starts, and internet that comes back
- [ ] Sign the phone out from the computer: no more notifications
- [ ] The same on an iPad, also beside another app
