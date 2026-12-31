# For the review of Apple

## Before you send it in

The reviewer has to get in and see chats, without your own data and without a computer of theirs.

1. Make an Atrium account for this only, with a password and without two-step verification.
2. Put a [demo](../../docs/always-on.md#a-demo) on a server, not a laptop: `atriumd login` with that account, then `atriumd serve -demo`.
   Let the server start it again by itself, and restart it every night so that the chats stay recent. It has to stay on during the whole review, also for later versions.
3. Sign in with that account on a phone that never had Atrium. Do everything in the notes below.
4. Put the name and password in App Store Connect only, under App Review Information. Keep them in the Env vault, never here.
5. Put a page with a way to reach you, such as an email address, behind the support link. Apple asks for published contact information, and
   the list of issues on GitHub has none.
6. Add a video of a call on a real iPhone, with the app in the background: the demo has no real call.

## Notes for the reviewer

Everything in it has to be true for the version you send. Never leave something out because Apple may not like it: hiding
how an app works can cost the whole developer account (2.3.1).

> Atrium shows the user's own chats, mail and calendar in one inbox. It is the companion of our free, open source desktop app (Windows, macOS, Linux), where people make their account and connect their networks. This app has no sign-up.
>
> Sign in: choose account name and password, and use the demo account above. It runs on a server of ours that is always on, with sample chats that are not real people. No other app or device is needed to review it.
>
> How it works: this app talks to the user's own Atrium, on their computer or on a server, over a connection that is encrypted from end to end. Our server at atrium.infaris.app gives the app its screens, signs the user in and passes that connection on. The app never connects to a chat network itself, never asks for the password or sign-in of a network, and stores none on the device. The user connects the networks elsewhere, in Atrium on a computer or in a browser. The user's own Atrium keeps those sign-ins, and connects to the networks with the user's own account. When that Atrium is on a server, the user can disconnect a network from this app: Settings > Accounts, tap the account, Remove. When it is on their computer, they do that there. A mailbox can be added in the app, and a calendar too, when the user's Atrium is on a server; the sign-in goes over that same connection. Atrium is independent: the networks did not make or approve it. The store page and Settings > About say so.
>
> What to try: open a chat and send a message, record a voice message, take a photo with the camera, share a photo from the Photos app to Atrium, turn on notifications in Settings > Notifications. Add the Atrium widget to the home screen, hold the icon of the app, search for the name of a chat on the home screen, and say "New chat in Atrium" to Siri.
>
> What is native in the app: widgets for the home and lock screen; Siri and Shortcuts; chats in Spotlight; quick actions on the icon; the share extension; notifications that are decrypted on the device, show the sender and disappear when read elsewhere; the number on the icon; camera, microphone and haptic feedback; sound that goes on during a call in the background.
>
> Background modes. Audio: during a call, while a voice message or video plays, and while hands-free is on. Hands-free is off until the user turns it on; it reads messages out loud and listens for the answer. Remote notification: takes away notifications of messages that were read on another device.
>
> AI: optional, and off until the user sets up an AI service with a key of their own, or a model on their own computer. The settings say that the text or recording goes to that service. We offer no AI service ourselves.
>
> User-generated content: the app shows private conversations of the user, there is no public feed. In the menu of a chat with one person the user can block them, or report and block them, on the networks that have that. Atrium itself does not check or filter what others send. Published contact information is on the support page.
>
> There are no purchases. Accounts are deleted in the desktop app, where they are made: Settings > Your Atrium account > Leave > Delete account.

## Pictures

One set for iPhone (6.9 inch: 1320 × 2868) and one for iPad (13 inch: 2064 × 2752), 1 to 10 of each, png or jpg without
transparency. They are in `screenshots/`, made in the simulator with `atriumd serve -demo`. The app always shows a letter instead of the logo of a network. Only made-up people may be in them, and no logos of others.
They have to show the app as it is (2.3.3): the names of networks stay in them as text.
