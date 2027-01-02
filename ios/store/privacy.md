# Answers for App Store Connect

Drafts, made from what the code does. Whoever sends in the app is responsible for them: read them, and
ask advice where it says so.

## App privacy

**Do you collect data?** Yes. Apple calls data collected when it leaves the device and is kept longer than
the request takes. Atrium in the cloud keeps messages (sealed, but the running server can read them), so
they count. For somebody who only uses their own computer most of this does not go for.

**Tracking:** no, for everything. **Linked to the person:** yes, for everything. **Purpose:** App
Functionality only.

| Kind | What it is |
| --- | --- |
| Name | The name of the person on the networks that they connected to the cloud |
| Phone number | The number of the person on networks such as WhatsApp, for the same |
| Email address | Signing in to Atrium with a code by email, where the server asks for it, and mailboxes in the cloud |
| User ID | The account name or number on the sync server |
| Device ID | The address that Apple gives the device for notifications |
| Emails or text messages | Chats and mail in the cloud |
| Photos or videos | Those in chats in the cloud, and the photo in a notification (sealed, at most 12 hours) |
| Audio data | Voice messages in the cloud |
| Contacts | Names and numbers of the people in those chats. The app never reads the contacts of the phone |
| Precise location | Only where the person sends it in a chat, because the cloud keeps that chat |
| Other user content | Calendars, labels, notes and settings that sync |

An AI service that the person chose with a key of their own can get texts and recordings as well (App Review Guideline 5.1.2). The settings say that,
and it is off until the person sets it up. Check at every new version that this is still true for every AI function.

The same list is in `ios/Atrium/PrivacyInfo.xcprivacy`: change both together.

## Encryption

The app encrypts by itself: WebCrypto in the page, and CryptoKit for notifications (AES-GCM, P-256, HKDF,
standard algorithms). So "does your app use encryption" is **yes**, and more than only HTTPS. Whether
an exemption goes for it, such as the one for public source code, and whether France asks for a declaration, is a legal
question: ask advice before you answer. That is why `ITSAppUsesNonExemptEncryption` is not in the project; App Store Connect
asks it for every build until it is.

## Age rating

Answer the questions of Apple with these facts:

- people can send each other messages, photos and video: yes to user-generated content and to messaging
- no ads, no purchases, no gambling, no contests
- no web browser: links open in Safari
- nothing of violence, sex, drugs or medical advice comes from Atrium itself; what others send is not checked

## The Digital Services Act

For the European Union you say in App Store Connect whether you are a trader. A trader has an address, telephone number and
email address **that everybody sees in the store**. Choose which ones you want there first.
