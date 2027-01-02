# Atrium in the browser

Sign in to your Atrium account in a browser and use your chats there: read, answer, search,
send files, labels, reminders and the rest of the inbox. Your mail is there too, once you allow it.

Your messages stay where they are, on your own computer. The browser does not get a copy from a
server. It talks to the Atrium app on your computer, through the [sync server](sync.md), over a
connection that is encrypted from the browser to the computer. So **that computer has to be on,
with Atrium running**.

For an iPhone or iPad there is also [an app](ios.md) with the same screens. What that one does in another way is
there, such as that it does not connect networks; the rest of this page counts for it too.

## Turning it on

1. In the Atrium app on your computer, sign in under Settings, Your Atrium account.
2. Turn on **Open this computer elsewhere** under Settings, Devices and Cloud. It is off until you do.
3. Open the address of your sync server in a browser and sign in to the same account.

With more than one computer switched on you choose which one to open. The same page of the
settings shows how many browsers are connected right now.

To go to another computer or the Cloud later, use **Choose another** at **Main place for your chats** under
Settings, Devices and Cloud in the browser. When that one cannot be reached, the back button brings you to the one you came from.

A browser stays signed in until you close the tab, or longer if you tick **Stay signed in**.
You can have Atrium open in more than one tab: closing or signing out one leaves what the others keep
in the browser alone, and the last one that closes takes it away. It
is in Settings, Devices and Cloud in the app, where you can sign it out. That also ends its
connection. A closed tab stays in that list until you sign it out, there or in the browser.
Turning the switch off ends every connection at once.

### Signing in

There are two ways:

- **With a passkey**: Face ID, a fingerprint, Windows Hello or a security key. No password, code or
  other computer is needed. It also works from the home screen of a phone.
- **With your account name and password**. An account that was made with a code by email has no
  password: choose **My account has no password**, and unlock with another computer or your recovery
  key. A server where no account has a password shows that form right away.

You make a passkey right after signing in, when the page asks for it, or in Settings, Your Atrium account, within
15 minutes of signing in. After that you have to sign out and in again first, so that
somebody who finds your browser open cannot leave a passkey of their own behind. Your phone may sync the passkey to your other devices, such as with
iCloud Keychain, and it works there too.

The device has to give a passkey that can open encrypted data (the PRF extension of WebAuthn), which
takes a recent system: iOS 18 or macOS 15 and later, and a recent Chrome or Edge. The page says so when it cannot.

Remove a passkey in Settings, Your Atrium account, here or in the app. It then opens nothing any more; you
can delete what is left of it in the settings of your device. Signing a browser out from another
computer also removes the passkey it last used, and a new recovery key removes all of them
([docs/sync.md](sync.md#how-it-is-protected)).

The desktop app has no passkeys to sign in with: they belong to a web address, and the app has none.
It does show them, you can remove them there, and it has a button that opens Atrium in the browser to make one.

With [two-step verification](sync.md#how-it-is-protected) on, the page also asks for a code of your authenticator
app after your password or recovery key. A passkey and another computer need no code. You turn it on and
off in the app on a computer; a browser only shows whether it is on. Whoever finds your browser open can then not turn it off.

### While it is open

The page fetches the newest messages of the 20 chats at the top of your list while it is open, so they
open at once. They are only in the memory of the page, and nobody sees that you read them until you
open the chat.

Your settings, such as **Read privately**, are the same as in the app: a change on one is there on the
other at once. Until the page has them, nobody hears that you read or type; a chat that you open in
that moment is marked as read right after.

When all accounts of the computer you opened last moved [to the Cloud](cloud.md#moving-the-accounts-of-a-computer)
or to an always-on Atrium, the page opens that one from then on. To see the old chats, choose the
computer again with **Choose another** at **Main place for your chats** under Settings, Devices and Cloud.

## What shows where

The settings have three pages for this, in the app and in the browser:

- **Accounts**: everything you connected, once, with a switch for where you see it.
- **Devices and Cloud**: where Atrium runs (the Cloud and your computers) and where you open it (your phones and browsers).
- **Your Atrium account**: signing in, the password, passkeys and what syncs.

They use the same few names everywhere:

- **The Cloud** is Atrium on a server that the owner of your sync server runs. It works while your computers are off ([cloud.md](cloud.md)).
- **A computer** has the Atrium app. What is on it shows elsewhere while it is on. It goes by its own name.
- **Phone and browsers** show what is in the Cloud and on your computers, and have nothing of their own.
- **The main place for your chats** is the one of these that a screen starts from. Rules and AI agents work with its
  chats. The others stand beside it. Moving an account to the Cloud makes the Cloud the main place, and you
  can choose another one at the bottom of Devices and Cloud.

In Settings, Accounts every chat account, mailbox and calendar is one line, also when it is connected in more places.
Under its name stands when it works: **Always works** when it is in the Cloud, otherwise the computers of
which one has to be on. When a place needs something from you, it says so below the list.

- **In the app** each line has a switch for **This computer** and one for **Phone and browsers**.
- **In the browser** there is one switch, for that browser. When a computer has not allowed mail yet, ask it from there.
- **Click a line** for the rest: its name, its state and removing it.
- **Moving something to the Cloud** is only in the app, because the sign-ins are on the computer: click the line and
  choose **Always keep it working…**. Atrium first asks what you want to move.
- **Renaming a computer** is only in the app on that computer: **Rename** in Settings, Devices and Cloud.
  A browser cannot do it, because it cannot change the settings of the
  account on a computer. The new name shows in your browsers and on your other computers. Browsers that use the computer
  at that moment connect again.
- **Naming a phone or browser** works in two places: in that browser itself, under **This browser** in Settings, Devices
  and Cloud, and in the app, with **Rename** next to it under **Phones and browsers**. The name is sealed with the key of
  your account, so the sync server cannot read it. A browser cannot write what syncs, so the computer or the Cloud that
  it is connected to does that for it, and only for the browser that asks. Both need the newest Atrium. A new sign-in
  starts without a name.

**Map**, above the list, shows the same as a picture: the Cloud and each computer, with their chats, mail and
calendars, and a line to your screen for everything that shows on it. A dashed line is something that does not
show. An orange one needs something from you, and says what. There you also switch the chats or mail of a whole computer
at once, and in the app drag a mailbox or network onto the Cloud. A lock means that it has to stay. Atrium keeps
whether you want the list or the map.

### Choosing what may be there

You choose for each network account, mailbox and calendar account whether it shows: with its switch in the list, or by
clicking its name on the map, where a check mark means that it shows.

- **In the browser** you choose for that browser only, from the Cloud and from your computers. Your other phones and
  browsers stay as they are. When you turn on something of a computer that did not show there yet, the page loads again.
- **In the app**, under **Phone and browsers**, you choose what no phone or browser gets: of this computer, of the Cloud
  and of your other computers. Your computers still get it. The Cloud or computer that it is about keeps the choice
  itself, so it is the same on all your computers, and it goes on while the computer that you chose it on is off. A
  browser cannot undo it, and only sees how many there are.
- When a mailbox, account or calendar is in more than one place, its switch in the list is about all of them. On the map
  Atrium asks whether you mean all of them or only the one that you clicked. As long as one of them gives it, it
  still shows on your phone.
- **In the app**, under **This computer**, you choose what Atrium on this computer shows: of this computer itself, of
  the Cloud and of the other computers that show there. Your phones, browsers and other computers stay as they are. AI
  agents and hands-free on this computer do not get what you leave out. It is still kept up to date, so it is there
  at once when you bring it back. Signing out of your account brings everything back.
- Atrium cannot always ask a computer or the Cloud what is on it before it shows. Turning on one account then brings
  everything of that place along. Atrium says so first, and after that you turn off what you do not want to see.
- For another computer you can only choose while it is on, and while its chats are turned on under **This computer**: that is how
  Atrium can ask it.
- In an earlier version, what you left out of a computer under **Phone and browsers** stayed away from your other computers
  as well. That stays so. The map on the other computers only says how many there are. Click the name in Atrium on the
  computer itself to let it in again.
- What you leave out is not sent to that browser at all: no chats, mails or events, and nothing of it in the search,
  the counts or the notifications. Your computer or the Cloud keeps to it, not the page.
- What you connect later shows by itself, until you leave it out.
- With your chats in the Cloud, [hands-free](hands-free.md#with-your-chats-in-the-cloud) in that browser does not know
  about it either: it reads, sends, names and announces nothing of it. A conversation by voice starts again when you
  change what is left out.
- While this computer keeps a network account off all browsers, the browser does not show the statistics of a year and
  Wrapped of that computer, because they count all chats together. What you left out in the browser itself does count in them.
- It needs the newest Atrium on that computer or in the Cloud. With an older one the names cannot be clicked and the
  switches in the list are stuck. The app says above the list which place needs an update. To choose
  for all phones and browsers what they get of the Cloud or of another computer, the sync server has to be updated as well.

The choice for all phones and browsers is not in the browser. Whoever gets into one could otherwise bring back what you
kept away from it. A browser only has the choice for itself.

The browser keeps your choice, and the name of the computer with the number of mailboxes that are only there, to
say what is missing while it is off. That goes when you sign out.

## The chat list right away

With **Stay signed in** the page opens with the list of last time, while it connects behind it. Turn
it off in that browser with **Show the chat list right away** in Settings, Devices and Cloud.

- The browser then keeps a copy of your 100 newest chats: names, the last message of each, and your
  accounts and labels. Not the messages in the chats, no mail, and of archived chats only whether there are any. Of a chat
  with disappearing messages the last message is left out.
- The profile photos of that list are kept too, at most 400, so they are there at once. Not those of
  locked chats, and no photos from the chats themselves. One that was not on the screen for a week goes.
- Next to it is a picture of the list as it was drawn last time, as text and not as an image, which is
  on the screen before the app is read. It has nothing that is not in the copy, is encrypted in the
  same way and goes with it. With a passcode it is neither made nor shown. After an update of the page
  the logo shows once instead, because a picture only fits the version that made it.
- What you do before the connection is there, such as opening a chat, waits for it. Without a
  network the list stays and Atrium keeps trying. When your computer is not there the list goes away
  again and the page says so.
- The copy is encrypted with a key made from the one of your account. That key is in the same browser,
  so this does not stop somebody who can use the browser: they could see the list, also while your
  computer is off.
- It goes when you turn this off, sign out or choose another computer. After a week without use
  it is not shown any more and removed the next time the page opens. When
  you sign the browser out from another computer, it goes as soon as that browser opens Atrium with a
  connection; until then the list can show for a moment, and stays on that device.

### Reading without a connection

Turn on **Read your newest chats without a connection** below it to read in a train or a plane, or while your
computer is off. It is off by default, and needs the list.

- The browser then also keeps the newest messages, at most 50, of the 20 chats at the top. Not their photos and files, no mail, and nothing of locked or archived chats or chats with
  disappearing messages. Photos to view once and messages with a secret are left out as well.
- Without a connection the list stays and says so, and you can open these chats. Other chats load as soon as
  there is a connection, and so does what came in meanwhile.
- The messages are encrypted in the same way as the list, with the same limit: whoever can use the
  browser could read them. They go together with the list, and when you turn this off.
- The app on your computer does not have this switch, because it has your chats itself.

## Mail

Mail is off in the browser until you turn on **Mail in the browser too** on the computer with your
mailboxes, in Settings, Devices and Cloud. Whoever gets into a browser that is signed in could then
read your mail as well, with the links that reset passwords of other services. A browser cannot turn
the switch on, and turning **Open this computer elsewhere** off turns it off too.

A browser can ask for it: **Ask on your computer** on the Mail page. Atrium on that computer then shows
a question, with a notification when you are not in it. Only after **Allow** there does mail open in the
browser. The question stays for 10 minutes. After **Deny** no browser can ask again for 10 minutes. The
switch keeps working as well, and a computer with an older Atrium only has the switch.

- You read, answer, send, plan, snooze, search and tidy your mail like in the app, and let your AI service prepare answers when you ask. It stays on the
  computer; the browser gets what you open.
- If the browser loses the connection while sending, check Sent before sending again. Atrium warns you
  when it cannot confirm the result and leaves the decision to you.
- A mail opens in a frame that runs none of its own scripts and has no access to the rest of the page.
  The one script in that frame is of Atrium and tells how high the mail is and that you pressed <kbd>Esc</kbd>
  in it, in the app too.
  Pictures from the internet load automatically, except in junk or when you turn off **Load pictures in mail**.
- An Outlook web mailbox opens with its inbox and folders, just as in the desktop app. On a small
  screen, use the folder button above the list. You can read, answer, write, snooze, move and archive
  without signing in to Microsoft on your phone. The desktop app has to be open to do this.
  - To keep using mail with that computer off, choose **Move to the Cloud…** in the desktop app and
    [sign in at Microsoft](mail.md#in-the-cloud). The desktop app receives the reply on a local port.
    After the move the browser uses the Cloud mailbox directly, without the Outlook page.
  - **Open in Outlook** opens the site in a new tab, where Microsoft may ask you to sign in separately.
    Only the desktop app can show the Outlook page you signed in to there. Its cookies stay on that computer.
  - Mail you write keeps its formatting and goes out with the signature that you see under it. Up to 10 files, 25 MB
    together, can go along, and a mail that you forward keeps its files. Nothing is sent when the page does
    not show every file, or addresses an answer to other people than you see.
  - A draft that you started in Outlook has **Send** above it too. The app sends it as it is there.
  - A folder shows what Atrium has read of it, and its newest 100 conversations are read again when you open
    it. Junk is only read when you open it, which takes a few seconds the first time, and a search
    leaves it out.
- Of a Gmail web mailbox you see the newest mail of its inbox and its trash, and a search finds what the app
  has read of the rest. Its page only opens in the app.
- **[In the Cloud](mail.md#in-the-cloud)** or on an always-on Atrium mailboxes work while your computers are off, and
  without the switch above: moving a mailbox there also opens it for your browsers.
- With your chats there you can **add a mailbox** in the browser too. Choose Gmail with an app password,
  IMAP with a password, or **Shared Microsoft mailbox**. For a shared address, select an existing Microsoft
  account in the Cloud that has access to it. A new Microsoft sign-in still needs the desktop app.
  The mailbox goes to the Cloud, never to your computer. While the page shows only the mail of a computer that does not
  show the chats of the Cloud, add it in the app: the page would show the Cloud's mail instead.
- **Prepare answers to new mail**, in Settings, AI help, works here once there is an AI: with a key in the Cloud, or
  the AI of a computer that is on. You turn it on in each browser by itself, and it works while Atrium is open in it.
- When your chats are there and your mail is still on a computer, the browser connects to both. While no computer with
  mail is on, the Mail page says so and the chats go on.
- With mailboxes in both places, a computer that is on, allows mail in the browser and shows the chats of the Cloud
  gives them together. Without such a computer you see those in the Cloud. When it goes off, the page goes on with
  the mail of the Cloud, and when it is on again its mailboxes come back by themselves, mostly within half a minute.
- Under the mailboxes a line says how that goes: that the mail of your computer is there too, that it is off and how many
  mailboxes are only there, or what it still needs. It opens [Accounts](#what-shows-where).
- The mail of one computer at a time stands beside that of the Cloud. Atrium takes the best one. Each computer
  has a switch for its mail in the map: turn on another one to show that one instead, or turn off the one that shows to
  see only the mail of the Cloud. The chats of [more computers](#more-computers-at-once) can show at once.
- New mail shows while the page is open. For a notification while it is closed, turn on **Also for new
  mail**, see [below](#notifications).

## Calendar

Your [calendars](calendar.md) are there too, without a switch of their own: you see them, make, change and
delete events, and choose what to show.

- **On a computer**, that computer has to be on. When your chats are in the Cloud or on an always-on Atrium, the
  browser connects to the computer as well, as it does for mail. Connecting, signing in to and removing a
  calendar only works in the app.
- **[In the Cloud](calendar.md#in-the-cloud)** or on an always-on Atrium they work while your computers are
  off, and you connect and remove calendars in the browser too. Only signing in to Calendar by Infaris and
  Microsoft needs the app: their page comes back to an address on the computer that asked, which a web page
  cannot receive. The calendar shows in the browser right after.

After you connect Microsoft Teams in the browser, Atrium says that you can connect its calendar in the app, and
does not offer it there, for the same reason.

The browser shows the calendars of the Cloud when there are any, or when no computer with calendars can be
reached.

The [notification before an event](calendar.md#use-it) shows in Atrium while you are busy in it. For one while
Atrium is closed, turn on **Also before an event**, see [below](#notifications). Without that it only comes while
Atrium is open in the browser. The app on a computer gives them as long as it runs, also in the tray.

The requests come from your mail, so the browser has them once you allow mail there.

## The chats of your computer beside those of the Cloud

With your chats in the [cloud](cloud.md#the-chats-of-this-computer-beside-it) or on an always-on Atrium,
turn on **Also show the chats of your computer** in Settings, Devices and Cloud, to see its networks, such as Snapchat, in the same list.
The browser uses the connection above for it, so that computer has to be on with **Open this computer
elsewhere**. Each browser has its own choice. Networks on the computer are connected, signed in to and
removed only at that computer, as always: a stolen browser cannot do that.

### More computers at once

Turn on the accounts of any other computer in [Accounts](#what-shows-where), also when your chats come from a computer
instead of the Cloud. Everything is in one list, which works the same as
[in the app](cloud.md#the-chats-of-more-computers). The browser makes a sealed connection of its own to each of them
and first says what you left out here. One that is off comes in by itself once it is on. **Show only this one**
goes to that computer alone, as before.

## What your computer does for the browser

Ask your messages, help with writing, translations, GIFs and voice messages as text need a key or a
speech model that you set up in the app. The browser does not get those: it asks the computer, and
the app there does it with your settings. That needs the window of Atrium to be running on it, also
when it is hidden. With your chats in the Cloud, voice messages as text need a computer that shows
the same chats, or an AI key in the Cloud.

For AI help the browser takes the computer it already uses. When that one has no AI, it looks for another
computer of your account that is on, with **Open this computer elsewhere** on and an AI chosen in it, such as
Claude Code or a model of its own. The text then goes to that computer, over the same sealed connection. The app
does not look for another computer: you choose its AI in the app itself.

With **Have answers ready** on, in Settings, AI help or under the stars beside the message field, short
answers are there when you open a chat, on a phone too. You turn it on in each browser by itself.

A key that you [saved in the Cloud](cloud.md#keys-and-settings) needs no computer: the Cloud does it then.

One thing goes before that key: a **Model for these suggestions** that you chose in the app, under **Suggest the rest
of your message**. The browser finds the computer that has it, and asks it there, on a phone too: tap **Use** to take
a suggestion. When that computer is off, the suggestions come from the other AI help, such as your key in the Cloud.
The browser asks that computer one question at a time. The app stops a question once you typed something else, but a
browser waits for it, because an older app on that computer cannot stop one.
You turn on **Suggest the rest of your message** in each browser by itself.

PDF, Word, Excel and csv files open in the browser itself, without a service in between.
Atrium draws a PDF itself, the same as in the app: zoom with the buttons, a pinch or Ctrl and the wheel,
select text, tap a link, and type the password of a file that has one. **Print or search** opens it in the
reader of the browser, in the same place. An iPhone, iPad or Android phone has none that works inside a
page, so the button is not there; save the file for that. In the app the button opens the file in a window
of its own.

## Sharing a location

**Search** in **Share a location** works as in the app: the Atrium that has your chats looks the address up.
For **Use my location** the browser asks you whether Atrium may see it, and finds the place itself. The app
has no browser to do that, so it asks you with a question of its own and then uses Windows, macOS or, on Linux,
the Wi-Fi networks around you ([privacy](privacy.md#what-leaves-your-computer)).

## Split screen and more windows

As in the app you can have several pages at once, such as your mail and your chats:

- **Split screen** in **More** puts two to four pages beside each other. A right click on a page in the
  side bar, or the menu of a chat, has **Open beside**. Drag the border to change the widths. In a window
  that is too narrow the pages become tabs.
- **New window** in **More**, or **Open in own window** in the same menus, opens a page in another window,
  for example on a second screen. Allow pop-ups for Atrium when the browser asks.

Each page has a connection of its own, and the windows close when you sign out. The tab that you started
with gives the notifications. A phone or tablet has neither of these.

One thing differs from the app: there the windows are back when Atrium starts again. A browser does not
let a page open windows by itself, so here only the split screen comes back.

For the split screen the page may show itself in a frame (`frame-ancestors 'self'`). Other sites still
cannot.

## Shortcuts

The shortcuts are those of the app, with three others: a browser keeps <kbd>Ctrl</kbd> <kbd>N</kbd> for a
window of its own, so in a tab **New chat** and **New mail** are <kbd>Ctrl</kbd> <kbd>Shift</kbd>
<kbd>O</kbd> (<kbd>⌘</kbd> <kbd>⇧</kbd> <kbd>O</kbd> on a Mac). It keeps <kbd>Ctrl</kbd> <kbd>Shift</kbd>
<kbd>N</kbd> too, so in a tab **New window** has no shortcut, and <kbd>Ctrl</kbd> <kbd>T</kbd> for
a new tab, so there **Edit chat** is <kbd>Alt</kbd> <kbd>T</kbd>. Installed, Atrium has the keys of the app.
What you choose yourself in Settings goes first.

## Mail links

**Open mail links in Atrium** in Settings, Mail lets a click on an email address on a web page open a
new mail here. The browser asks whether Atrium may. It needs a mailbox to write from and mail in
the browser turned on. Chrome, Edge and Firefox on a computer can do it, Safari and phones cannot. The
address stays in the browser: it is behind the `#`, which is not sent to the server.

## What a browser cannot do

These only work in the app on the computer, and the computer refuses them when a browser asks:

- connecting, signing in to or removing networks, and importing accounts. The PIN for old encrypted
  Messenger messages and the robot check of Signal are such a sign-in too
- adding and signing in to mailboxes on a computer, also all at once with 1Password, moving them to the Cloud, and
  the page of a web mailbox. The sign-in is on the computer, and has to come from there. In the Cloud or on an
  always-on Atrium you can [add a mailbox with a password or a shared address](#mail) here. A shared Microsoft
  address uses a Microsoft account already connected there. Changing a password and removing the
  mailbox work here only when the page gets it straight from there, and not through a computer. Signing in at
  Microsoft needs the app: its page comes back to an address on the computer that asked
- connecting, removing and signing in to calendars on a computer, and the list of mailboxes in Calendar by
  Infaris. The passwords and keys of those accounts stay on the computer. For calendars in the Cloud only
  signing in to Calendar by Infaris and Microsoft needs the app
- the keys of the AI service and GIF search, unless your chats are in the Cloud, and the speech model
- choosing a model on the computer or Claude Code for AI help. Those programs run on that computer, so you
  choose them there. The browser then uses them through the app, also for **Suggest the rest of your
  message**, which you turn on in each browser by itself. In a browser with chats from the Cloud, the Cloud
  does the AI help with the key that is kept there. Without a key there, your computer does it, also for
  [hands-free](hands-free.md#without-an-ai-key)
- AI agents, backups and cleaning up files. The page **AI agents** is only in the settings of the app, because
  an agent works on that computer. Whether it may send agent messages is one of those settings.
  Hiding agent messages in a chat works here
- keeping view-once and disappearing messages, and showing who typed but sent nothing, unless your chats
  are in the Cloud or on an always-on Atrium: you see here whether they are on
- [hands-free](hands-free.md#with-your-chats-in-the-cloud), unless your chats are in the Cloud or on an always-on
  Atrium. On a computer it also reads mail and starts agents, so a browser that is signed in could otherwise do
  that too. With the Cloud it is about the chats there, without mail, agents, the page for a phone and its
  notifications. A page has no speech model of its own, but can use the
  one of your computer while that is on. It has no shortcut from other apps, and may only use the
  microphone and the voice after you touched it, so it does not start by itself
- searching all mail on the computer, and how the pages of web mailboxes stay awake
- letting an agent of [T3 Code](t3code.md) work: writing to it, allowing something, starting or stopping it.
  An agent runs commands on that computer, so a browser that is signed in could otherwise do so too. You
  can read it, and steer it here when your chats are in the Cloud or on an always-on Atrium
- everything about the Atrium account itself: password, recovery key, other computers, deleting it

An account is made in the app, not here.

These need the program itself, so a web page does not have them: the tray, opening at login, the proxy, a
shortcut that works from every app, staying out of screenshots, sending to T3 Code and opening it, connecting the T3 Code of the
computer you are at with one click, and locking together
with the computer. A [secret](privacy.md#secrets) that you copy stays on the clipboard here until you copy
something else: a page may not look at the clipboard later to take it off, and cannot ask a clipboard history
to skip it. The app does both. A document opens in the page, not in a window of its own: it stays in the sandbox
that keeps it away from your chats.

An event that somebody sends in a chat goes into your calendar here where the browser has your calendars. Locked
chats, pins, group permissions and the privacy settings of WhatsApp and Telegram themselves work the same as in the app.

Calls work the same in the browser, also with a group and when you add people. You can share a screen, a window or a tab in a call. The browser itself asks which one, every time, and shows
that you are sharing. The browsers of phones have no way to share a screen, so the button is not there.

The screen of a phone stays on during a call and while hands-free is on, because a phone that locks puts the page to sleep.
On the home screen of an iPhone this needs iOS 18.4 or later. On a computer, in the app too, the screen stays on in a call
with a picture. So it does in the [app for iPhone and iPad](ios.md), where a call goes on with the screen off.

While a voice message plays, the lock screen of a phone shows who it is from, with buttons to pause, jump and go to the next one.
A computer shows the same with its volume or media keys. Of a [locked chat](privacy.md#on-your-screen) it does not say who.

The browser also decides how long it remembers that Atrium may use your microphone and camera. The
desktop app does not ask; only macOS does, the first time and possibly again after an update, because Atrium
has no certificate of Apple yet. With your chats in the [cloud](cloud.md) it is the same page, so what you allow there
stays allowed when you go from your computer to the Cloud. When a browser asks again in a later call, Atrium says so
once. To allow it for good:

- **Chrome and Edge**: choose **Allow while visiting the site**, not **Allow this time**.
- **Firefox**: tick **Remember this decision** in the question.
- **Safari on a Mac**: **Safari, Settings for** this website, and set Camera and Microphone to **Allow**.
- **Safari on an iPhone or iPad**: open the settings of the website from the page menu in the address bar,
  and set Camera and Microphone to **Allow**. Atrium on the home screen has no such setting, so iOS can ask
  again there.

## Notifications

Settings, Notifications, **Notifications on this device** turns them on for the browser or phone
you are using, also while Atrium is not open in it. Sign in with **Stay signed in** first. On an
iPhone or iPad they only work from the home screen: Share, **Add to Home Screen**, and sign in there.
Did you say no before? A browser has this in its settings for the page, an iPhone or iPad in Settings,
Notifications, Atrium. Come back to Atrium after it and the switch is there again.

- The Atrium you are connected to sends them, so that one has to be on. With an always-on Atrium or
  the Cloud your computers can be off.
- A browser can lose its address for notifications, and that address belongs to one Atrium. When it is gone, or when you
  opened another Atrium, they turn on again by themselves as soon as you open Atrium in that browser, with what you chose
  before. Until then nothing comes. What you turned off yourself stays off.
- Muted, archived and low priority chats stay quiet, as in the app. [Words and rules](../README.md)
  that always notify do so here too. Atrium starts sending notifications of messages and calls right
  away. Even if you read a message at once on another screen, a notification can already be on its way.
- While you are busy in Atrium you see new messages and mail in Atrium itself, in the corner at the top, and not as a
  notification of the browser or phone as well. A mail has the photo or logo of its sender there, as in the list of mail. The corner of that picture
  shows where it came in: the logo of the network, with your own photo beside it when you have more accounts there, or the
  logo of the mailbox when you have more than one. A chat that is open shows nothing extra. The app on a computer does the same.
  You are busy in it while the mouse is on its window, or while you type in it. With the mouse on another screen, or after two minutes
  without touching anything, you get the normal notification. The page tells your Atrium what it showed so it can skip
  a notification that has yet to go out. Safari has to show every notification it receives, so there you may
  see one as well. A browser cannot see the mouse on its own tabs and
  address bar: there it counts as elsewhere, while the app knows its whole window.
- Each message has its own notification, also when more come in one chat. In a group it starts with who wrote. The title also names
  the network, and the account when you have more on that network, such as “Sanne · WhatsApp · Work”. A phone or computer
  can still put those of Atrium in one group by itself. A sticker, photo or voice message is called what it is.
- The picture is the profile photo with the logo of the network. An iPhone or iPad always shows the icon
  of Atrium there: Safari does not let a web app choose another one.
- A photo or sticker that somebody sends is in the notification: hold it, or pull it open, to see it large. This
  works in Chrome, Edge and Samsung Internet on Android and on a computer. Safari, so every iPhone and
  iPad, and Firefox cannot show a photo there. In the app on a computer it is there on Windows and macOS, not on Linux.
- A push message takes no more than 4 KB, so the photo goes another way. Your Atrium makes it smaller, seals it with a new
  key and leaves it on the sync server; the key is only in the sealed push message. The server keeps it
  in memory for at most 12 hours, never on its disk, and cannot open it. View-once photos never go there,
  and without **Show message text** none do. If the upload or download takes more than half a second,
  the notification comes without the photo. The photo is still in the chat. An older sync server does
  not have this feature.
- When you read a chat on your computer, phone or another screen, Atrium tells your other devices
  right away to clear its notifications. Newer messages in the same chat stay.
- A page that is still connected can do this in the background. When the page is asleep or closed,
  Safari and Firefox cannot receive a read on its own. Atrium includes recent reads in the next regular
  notification, so even on an iPhone the old ones can go away without opening Atrium. If nothing
  more comes in, Atrium checks again when you return to it.
- Notifications of mail go away in the same way, once you read, move or delete that mail here, in the app or in another
  mail program. One about more mails goes when none of them is unread any more. Your Atrium has to know that the mail was read:
  for a web mailbox that is when its page tells.
- **Also for new mail** tells of mail in every mailbox that has its notifications on, also a web
  mailbox. The Atrium that you are connected to sends these, so a computer has to be on with Atrium open. When your
  chats are in the Cloud or on an always-on Atrium, that one tells of mail in the [mailboxes that you moved
  there](mail.md#in-the-cloud), and not of those on a computer.
- **Also before an event** tells of what begins in the calendars that you see, as long before as you chose in the
  calendar. A change of that time counts here once Atrium was open in this browser. It is there when the Atrium
  that you are connected to has the calendars: the Cloud, an always-on Atrium, or your computer while it is on. With
  your chats in the Cloud and your calendars still on a computer, [move them](calendar.md#in-the-cloud) first.
  Android and computers have a button to join the meeting; Safari has no buttons. Leave it off when the calendar
  of your phone tells you already, or you hear everything twice.
- A call rings on: the notification comes again every 8 seconds until somebody answers or the caller gives up. Tap it to
  open Atrium and pick up. In Chrome, Edge and Samsung Internet it stays on the screen meanwhile, and goes away when the
  call is over; the app on a computer does this too, on Windows and Linux. Safari and Firefox cannot take it away by
  themselves. A website cannot show the full screen of a phone call, so the app of WhatsApp on the same phone still rings
  louder.
- **Do not disturb** in the app is about that computer. Use the one of your phone here.
- The sound you choose in Settings plays while Atrium is open. A notification that comes in while it is closed has the
  sound of the browser or phone: a website cannot choose that one.
- **Add your own sound** keeps the file in this browser only, as the app keeps it on that computer. Signing out removes
  it. Without **Stay signed in** it is also gone after you close or reload the tab, and you hear Soft.
- Music of another app goes on when such a sound plays; Android makes it softer for a moment. On an iPhone or iPad the
  sound therefore follows the silent switch. A call that rings, a voice message or a video still stops the music.
- They go through the push service of the browser: Google, Apple, Mozilla or Microsoft. The text is
  sealed for your browser, and so is the profile photo, so that service cannot read it. It does see that something came, when,
  how large it is and from which address. Without **Show message text** the text is not sent at all.
- The number on the icon goes on while Atrium is closed, on an iPhone or iPad and on computers: up with a new message, down when
  you read the chat elsewhere. Safari hears of that last one with the next notification. Without notifications on this
  device the number stays as it was when you left. For this the browser keeps how many messages are unread in which chat and which
  chats do not count, by their ids, without names. Android shows a dot of its own.
- Turning off **Open this computer elsewhere** ends them for every browser, and without mail in the browser there
  are none for mail. Turn them on again in the browser when you want them back.
- With a [passcode](privacy.md#on-your-screen) on this browser a notification does not say who wrote or
  what, also while Atrium is closed.
- Signing the browser out ends them. When you do that from another computer it can take five minutes.

The code: `core/internal/push`, `app/src/renderer/src/web/push.ts` and `sw.js`.

## Sharing to Atrium

Share a screenshot, photo or file from another app and choose a chat. It opens there in the message
field; you send it yourself.

- **Android** with Chrome, and **Windows** with Edge: install Atrium from the menu of the browser. It
  is then in the share menu. What you share stays in the browser until you choose a chat, for at
  most an hour.
- **iPhone and iPad**: Apple does not let web apps in the share menu, but a shortcut can be in it.
  Settings, General, **Share to Atrium** has the steps: a shortcut in the share sheet that copies what
  you share and opens `https://<your address>/#paste`. That opens in Safari, which has a sign-in of
  its own, so sign in there once with **Stay signed in**. Then it is Share, Atrium, Paste, and the chat.

**Out of Atrium**, on a phone:

- **iPhone and iPad**: saving a photo or file opens the share menu. **Save Image** puts a photo with your others, **Save
  to Files** keeps a file, and you can also hand it to another app. All photos or files of a chat go 30 at a time.
- **Android**: saving downloads the file, and **Share** in the menu of a message hands it to another app.

The desktop app saves with the window of your computer.

The desktop app does not need the browser: it is in the share menu of a Mac (turn it on once in
System Settings, Login Items & Extensions, Sharing), under **Send to** on Windows after installing
with the .exe, and under **Open with** on Linux. The Share button of Windows itself only takes
programs from a signed package, which Atrium is not yet; the version of Edge is there.

The code: `sw.js`, `app/src/renderer/src/web/shared.ts`, `app/src/main/shared.ts` and
`app/build/mac-share`.

## On your other computers

The Atrium app on another computer can show the same accounts and chats too, over the same sealed
connection. Nothing is connected twice and the sync server cannot read any of it.

1. On the computer with your networks, turn on **Open this computer elsewhere**.
2. On the other one, sign in to the same account and go to Settings, Accounts. Turn on what you want to
   see there, or make the first computer the **Main place for your chats** in Settings, Devices and Cloud.

What you read, send, pin or archive is then the same on both, because there is one Atrium that does
it. The first computer has to be on, with Atrium running. While it is off the other one shows no
chats. Choose **This computer** to go back. Networks are connected and removed on the computer
itself. Mail on a computer stays with that computer, and so does what AI agents may do: an agent works in the chats
that the app beside it shows ([ai-agents.md](ai-agents.md#with-the-cloud)).

## On a phone

It is the same interface as the desktop app, and both adapt to the width they get. On a phone, or
in a narrow window, you see one thing at a time: the list, one chat, or a page. The pages are
in a bar along the bottom. Tap **Inbox** above the chats to pick a network or label, and the button beside
the name of a merged chat to see one of its accounts. Search and video calls are in the **…** menu; while you search, the chat stays on the screen, with arrows between the matches and a calendar to go to a date below it. The Back button or
gesture of the phone goes back a step inside Atrium. Enter starts a new line; the button sends.

- Hold a chat or message for its menu. It comes up from the bottom; pull it down to close it.
- Dialogs, such as an event in the calendar, come from the bottom too. Pull one down by the bar or the
  heading at its top to close it.
- Swipe a chat a little to the right for **Read** and **Pin**, or to the left for **Archive** and
  **More**. Swipe it further and it is marked as read or archived at once, without a button.
  Settings, Mouse and touch has other choices. Mail works the same way.
- The button beside **New chat** has every list: All, Unread, Later, People, Groups, Archived and the rest. It only
  has the lists with something in them, and is coloured while one of them is open. **Mark all as read** is there too.
  On a wide screen All, Unread, Later and People are tabs above the chats, with the other lists in the menu beside them.
- **Communities** is in that menu as well, unless you gave it a place in the bar along the bottom. On a wide screen it
  is under **More** in the bar on the left, or in that bar when you put it there.
- Above an open mail are Reply, Archive and Trash. The rest, such as Forward, the star, Snooze and moving to a
  folder, is in the **…** menu there.
- Swipe a message to the right to answer it, or to the left for its info: who read it, who got it and when, as far
  as the network tells. A link under your finger does not open then. Settings, Mouse and touch, turns each of them off.
- Swipe a notification in Atrium itself up to put it away. The short messages at the bottom, such as the one
  with **Undo**, go down. Settings, Mouse and touch, **Swipe notifications away** also has to a side, or both.
- The camera button takes a photo. On an iPhone and iPad it films too; on Android it takes photos only, because the browser would
  otherwise ask where to get the file from instead of opening the camera. A video goes through the plus button there.
- The phone gives a small tick when something changes under your finger: a swipe that goes far enough, a chat
  or message that you hold, a message that you send, a reaction, a vote, a switch, another tab or filter,
  a message that you select, and picking up or ending a call. What did not work gives two on Android. Opening a chat or a
  menu does nothing. In mail and the calendar it ticks for what changes a mail or an event, for an answer to
  an invitation, and when your finger pulls the calendar to other days. Turn it off under Settings,
  Mouse and touch, **Haptic feedback**. An iPhone with
  iOS 26.5 or newer only ticks when you tap a button or switch: Safari does not let a web app do it for a
  swipe or a hold. An iPad and most computers have nothing that ticks, so the setting is not there, nor in
  the desktop app.
- The **+** next to the message field shows what you can send, in the place of the keyboard. It is a
  keyboard button then, which brings the keyboard back. The button in the message field does the same
  for GIFs and stickers. Pull the bar on top of those up, or tap it, to see more of them; pull it down
  to make them smaller again and then to close them. Hold your finger on a GIF to add it to your favourites, or take it away. The
  GIFs you sent last and your favourites stay on that phone, until you sign out. So do the groups of
  GIFs, such as Trending, as they were the last time; what you search for is not kept.
- A tap on the messages closes the keyboard. Your text stays in the message field.
- In a dialog, such as the one for an event, the button with the keyboard next to **Cancel** closes the
  keyboard, so that you see the rest. It is only there while a keyboard is on the screen. In the desktop
  app that is the keyboard of Atrium.
- When you go to another app while you write, Atrium on the home screen of an iPhone closes the keyboard.
  iOS would otherwise sometimes leave its bar with the arrows over the message field. Your text stays;
  tap the field to write on. The desktop app has no on-screen keyboard, so nothing changes there.
- There iOS also sometimes gives a height without its bar or its row with suggestions. Atrium remembers how
  high the keyboard was with them and keeps the message field above it. When you turn the suggestions of iOS
  off, there can be some room above the keyboard for up to a week.

### The keyboard of Atrium

You type with the keyboard of your phone. In a web app, iOS puts a bar with arrows and a check mark above
it that nobody can take away. If you would rather not have that bar, choose the keyboard of Atrium itself under Settings,
Writing, **Keyboard of Atrium**. The setting is there on a phone or tablet, or another screen that you
mainly use with your fingers, and it goes along to your other devices.

- It looks and works like the one of an iPhone: hold a letter for accents, hold the space bar to move the
  cursor, tap Shift twice for capitals, slide from **123** to a character, or slide over the letters of a word.
- The emoji button shows all emoji from left to right, as on an iPhone. The 40 you used last come first, also those you chose
  in the picker or above the keys. Before you used any, those are the emoji you react with. They stay on that phone. Tap **Search emoji** to
  search, hold an emoji for its skin tones, and tap **ABC** to go back to the letters.
- It knows Dutch and English at the same time. Hold the emoji button for one language, for typing with
  one hand, or to go back to the keyboard of your phone.
- It corrects words by the words before it and by where your finger was. The button with ↩ gives back what you typed.
  This happens on your phone: nothing you type goes to a server for it. Words that you use often stay on that phone until you sign
  out, or until you tap **Forget**.
- It does more than the one of an iPhone. It knows the names and words of the chat that is open, and expects its
  language. In an empty field it has short answers to the last message, such as **Yes** and **No** to a question.
  After a day it suggests the date. Tap in a word to put it right. Slide to the left from delete to erase
  whole words, and tap the button with ↩ to get back what you erased. Hold a letter on the top row for its number.
  It reads the chat for this on your phone only, and forgets it when you close the chat.
- It reads the last 600 messages that you sent yourself, in all chats, from your own Atrium. When you write something that you wrote
  more often, the rest of it, up to five words, is one button. These messages stay in memory only, until the app closes.
- **Paste** stands first above the keys while the field is empty, for text and for a photo or file you copied. It needs
  **Suggestions above the keys**. What you copied in Atrium is pasted with one tap. For what you copied in another app, such as a
  screenshot, an iPhone asks you to tap its own **Paste** as well, and a web app cannot turn that off. Some other browsers ask once
  whether Atrium may read the clipboard. A browser does not tell a page whether there is something to paste, and Atrium only reads
  the clipboard when you tap the button. So there the button shows when you can have copied something: after you copy in Atrium,
  when Atrium opens, and when you come back from another app. It goes away once you pasted what another app copied, or when a tap
  finds nothing. It can therefore show while there is nothing. The desktop app does know, and shows the button only when there is
  something to paste.
- It learns how far beside the middle of the keys you tap, and corrects for that. Only that distance is kept, on your phone.
- As on an iPhone, a tap between two keys gives the letter that the word can go on with, or the space bar after a whole word. In the
  middle of a key you always get that key. A tap on the edge of Delete or Shift counts as the letter beside it when the
  word goes on with that. A finger that rolls a little while it goes up stays on its key, in a quick tap also when it slips
  further, and a correction that you erase does not come back when you type the same again.
- The next word can still put the one before it right: **ik hel** becomes **ik heb** once **je** comes after it. The button
  with ↩ gives back both.
- The microphone uses the speech of Atrium: your computer with the speech model, or your AI key in the
  Cloud. Without one of these it uses the speech recognition of your phone or browser, where Apple or Google can get
  the recording. An iPhone asks whether that is fine, elsewhere Atrium does, and you can turn it off in Settings, Writing. An iPhone does
  not always allow it for an app on the home screen: then one tap opens the keyboard of the phone, which has a microphone of its own.
  Say **new line**, **new paragraph**, **question mark** or **exclamation mark** for those, and **scratch that** to take back
  the last sentence. In Dutch: **nieuwe regel**, **nieuwe alinea**, **vraagteken**, **uitroepteken**, **komma**, **punt** and **wis dat**.
- In mail that you write, and in fields for passwords, codes, numbers and addresses, you keep the
  keyboard of your phone. That can fill in passwords and codes, which a web app cannot.
- It does not have what Apple keeps for its own keyboard: what your iPhone learned from you, other languages, Genmoji and
  stickers, and Writing Tools. An iPhone with iOS 26.5 or newer ticks for a tap on a key, but
  not for a swipe, for holding a key, or for the second of two thumbs.
- It goes away when you leave the chat or open something else. Or pull it down yourself: slide down from the messages
  onto the keys, or from the row with suggestions or the emoji button.
- With a real keyboard connected it goes away as soon as you type on that.

The desktop app has the same keyboard for a computer that you use with your fingers. With a mouse or trackpad the
setting is not there.

Put Atrium on your home screen to open it like an app, without the bars of the browser: **Share, Add
to Home Screen** in Safari, or **Install app** in the menu of Chrome. **Stay signed in** is ticked
there, because without it closing the app would sign you out.

On an iPhone or iPad a link then opens in a small browser over Atrium. With **Open links in** in Settings, General
you choose Safari, Chrome, Firefox, Edge or Brave itself. The setting is only there in Atrium on the home screen,
not in the [app](ios.md), which opens links in your browser by itself:

- Atrium cannot see which browsers you have. When a link does not open, choose another one.
- Safari needs iOS 17 or later, and does not take links that start with `http://`: those open as before. It uses an
  address that Apple does not document (`x-safari-https:`), so a later iOS can stop it.
- Places on Apple Maps and pages to sign in to an account always open as before.
- A mail address goes straight to your mail app, whatever you choose here.
- Links in a mail or a document need the newest version of the sync server too.
- Android has no way for this: there the menu of that small browser has **Open in Chrome**. The desktop app and Atrium
  in a tab always open links in your browser.

With **Show places on**, in the app too, you choose Apple Maps, Google Maps or OpenStreetMap for the place of an event and
a location in a chat. A location that you send yourself on a network without locations stays a link to OpenStreetMap.

A phone stops an app on the home screen when it needs the memory. When you come back within half an hour, the chat or page that was open is
there again, and Back goes to the list. Of mail that is the list, not the mail itself. A locked chat does not open by itself. Only which
chat or page it was is kept on the phone, until you sign out. The desktop app is not stopped that way, so it needs none of this.

When you come back after a minute or more, Atrium makes a new connection right away and does not first wait for
the old one, which the phone has nearly always ended by then.

Atrium asks the browser to keep what it has stored when the device gets full, because losing that signs you out. The browser
decides; it does not do so for Atrium in a tab.

The start screen, which the phone shows before Atrium itself is there, has the colour of your theme:

- **Android** and computers take it over by themselves when you change the theme. On Android that can
  take a day or more, because Chrome decides when it updates the app.
- An **iPhone or iPad** keeps the one of the moment you added Atrium, in the light or dark of Safari
  then. Did you add it earlier or choose another theme? Remove it from the home screen and add it
  again; you then sign in again.

The icon has shortcuts to **New chat**, **New mail**, **Calendar** and **Mail**. On **Android** hold your
finger on it; Android shows the first three. On a computer right-click the Atrium that Chrome or Edge
installed. They follow the language of Atrium, but the browser decides when it takes that over. An
**iPhone or iPad** has no such thing for web apps. The desktop app has the same shortcuts: right-click it
in the taskbar (Windows) or the Dock (macOS), and on Linux in a dock or menu that shows them. The code:
`app/src/shared/shortcuts.ts`.

The icon that you choose in **Settings, Appearance, App icon** shows everywhere in Atrium
itself, also while it starts, and on the tab of the browser. The icon
on a home screen, or of an Atrium that the browser installed as an app, stays the original: the browser
takes that one from the server when you add it, and the server does not know what you chose. In the
desktop app the icon changes in the taskbar, next to the clock and on the shortcuts (Windows and Linux),
or in the Dock while Atrium is open (macOS).

An [always-on Atrium](always-on.md) on a server of your own, or
[the Cloud](cloud.md) where the sync server offers it, replaces the computer: then nothing
has to be on at home, and networks can be connected from the browser.

## Updates

The browser keeps the page itself, so that Atrium opens without waiting for the network. While it is
open it fetches the newest version from the sync server, and the next visit starts with that. A page
that stays open, such as on a home screen, looks for one every half hour and when you come back to it.
It then shows **Update now** at the bottom of the side bar, or on a card where there is no side bar
such as on a phone, and starts again with it by itself once nobody touched the page for
five minutes, unless you are in the middle of something such as a call or a file that is not sent. In
a browser only the page itself counts: unlike the app, it cannot see whether you use the computer.

Settings, About and updates says which version you have, has **Check for updates**, and shows what is new in every version and who made it, as in the app. The app on your computer updates by itself, apart from this page.

## How it works

```
browser  <== sealed ==>  sync server  <== sealed ==>  atriumd on your computer
```

- The computer keeps one WebSocket open to the server (`/v1/relay/host`). It never listens for
  connections from outside, so nothing has to be opened in a router or firewall.
- A signed-in browser opens `/v1/relay/client` and says in its first message who it is and which
  computer it wants. Its first sealed message follows right behind it. The server joins it to a
  WebSocket that the computer keeps ready for the next browser (`/v1/relay/spare`), and from then on
  only copies bytes between the two. When there is none ready, the server asks the computer for one
  (`/v1/relay/accept/{id}`). Older browsers first ask for a ticket that works once
  (`/v1/relay/ticket`); that still works, and so does an older app on the computer.
- Before it passes anything on, the server tells the computer which sign-in the browser uses. The
  computer ties the notifications of that browser to it, so they stop when it is signed out.
- Two small scripts of their own run before the app. `app/src/renderer/src/web/look-first.ts` sets the
  theme and colours of last time before anything is drawn. `app/src/renderer/src/web/start.ts` shows
  the picture of the chat list, and connects to the computer of last time while the browser still
  loads the app. The desktop app needs neither: its files are on the computer and its window only
  opens when there is something to show.
- The two agree on fresh keys with X25519 for every connection. The exchange is confirmed with a
  key made from the data key of the account, which the server does not have. A server that puts
  itself in between fails that check. Messages are sealed with XChaCha20-Poly1305 and numbered, so
  they cannot be changed, repeated or reordered without the connection ending.
- Inside go requests and events of the [local API](api.md). Which routes a browser may use is a
  list in `core/internal/api/remote.go`; a route that is not in it is refused with
  `403 only_on_computer`. The routes for mail are in a list of their own, which only counts with the
  switch for mail on, or on an always-on Atrium.
- `POST /v1/web/window/{call}` lets the window of the app do something for the browser. What it can
  ask is a short list in the same file.
- `POST /v1/web/mail/ask` only puts the question for mail on the screen of the computer. The answer goes
  through `PUT /v1/sync/options`, which no browser may use.
- The HTML of a mail or document goes into `/frame`, a page of the sync server in a sandbox with a
  policy of its own (`core/internal/syncserver/webframe.go`). The browser fills it; the server does
  not see what is in it.
- The same service worker keeps the page, its scripts and the texts of your language in the cache of
  the browser (`atrium-app`). The build makes the list of those files. A new version only takes the
  place of the old one when all of its files are there.
- Photos and videos go through a service worker (`app/src/renderer/web-public/sw.js`) that asks
  the page for them, so they use the same sealed connection. The worker keeps none of them; the page keeps
  [profile photos](#the-chat-list-right-away), encrypted.
- The first page of a PDF in a chat is drawn by the browser itself, once: your computer keeps the
  picture for the next time. The browser reads at most 8 MB of the file for it and the app 64 MB,
  because here every part comes over the connection. A PDF that needs more shows only its name.

- Photos and files have places of their own in the connection, and little of them is on its way at
  once, so a message you send does not wait behind them. Lists go packed (deflate).
  When both sides support it, a JSON answer that fits in one piece travels with its headers in
  one message. Older versions and larger answers keep using separate messages.
- An app that shows the chats of another Atrium has a second connection for photos, videos and files
  that are sent, with at most eight photos at once. The first one stays free for messages.
- When the connection breaks, what only reads is asked once more over a new one. So is a message you
  send: it has a number, so it cannot arrive twice.

The copy of the chat list is in `app/src/renderer/src/web/copy.ts`, its picture in `picture.ts` next to
it, the profile photos in `faces.ts` and the messages to read without a connection in `offline.ts`.

The code: `core/internal/webaccess` (computer), `core/internal/syncserver/relay.go` (server),
`core/internal/sync/crypt/channel.go` and `app/src/renderer/src/web` (browser).

## What you trust

The server cannot read what passes through. It does see that a browser and a computer of your
account are connected, when, from which addresses and how much they send. Lists are packed before they
are sealed, so the length of an answer also says a little about how much its text repeats itself.
Photos, files and small answers are not packed.

One thing is different from the app. **The page itself comes from the sync server.** Whoever runs
that server, or breaks into it, could serve a changed page that reads your password, your recovery
key or your chats while you use it. End-to-end encryption in a web page cannot prevent that. The
app does not load code from the server, so it does not have this weakness. Only sign in through a
server whose owner you trust, or use the app.

While you are signed in, the browser keeps the session and the key of your account in its storage:
for the tab, or until you sign out if you ticked **Stay signed in**. Anyone who can use that browser
profile can read your chats, and your mail when you allowed it. Do not sign in on a computer that is not yours.

The server signs a browser out after 30 days without use, and after 180 days in any case. It also
refuses what a browser never has to do: change the password or the recovery key, approve or sign out
devices, and delete the account. That goes for every session that was
made in a browser, so one that is stolen cannot take over the account. Do those things in the app.
Turning on [the Cloud](cloud.md) is only possible within 15 minutes after you signed in there: otherwise
sign out and in again, or do it in the app. Turning it off and locking it always work.
When you sign out while the server cannot be reached, the page says so: remove the browser from the
list of devices on your computer then.

Without **Stay signed in** the files and the text of a mail that you are writing wait in the browser sealed, with a
key that goes when the last tab with Atrium closes.

A browser does not let a page see where the name of a picture leads. When a mail has a picture with the name of a
server that points to something in your own network, the app refuses it and the browser version asks for it. Browsers
block or ask for a part of those themselves. Turn off **Load pictures in mail** to have them wait for a click.

Of your chats only [the list](#the-chat-list-right-away) with its profile photos is kept, and only with
**Stay signed in**. The newest messages are kept too when you turn on
[reading without a connection](#reading-without-a-connection). Next to it are ids and numbers: what was open [on a phone](#on-a-phone), and what is unread for the
[number on the icon](#notifications).

## The page before you sign in

Whoever opens the address without being signed in first sees what Atrium is, with **Sign in** at the
top. `https://<your address>/#sign-in` goes straight to signing in. So does the icon on a home
screen, a link that was meant for the app, and a browser that was just signed out. Who is signed in
never sees or loads this page. It only uses files of the server itself, and has links to Atrium on
GitHub. The desktop app does not have it: that opens without signing in.

## Search engines

The sync server asks search engines to leave out everything it has: the page about Atrium, the page
to sign in, its files and the API. Whoever knows the address can open the page, but a server of your own does not have to be one
search away for people who try passwords. There is no `robots.txt`, on purpose: an address that a
search engine may not read can still end up in its list. A link to your server in a chat can show the
name Atrium with one line about it, the same for every server.

One address can be an exception: `ATRIUM_SYNC_PUBLIC=https://atrium.example.org`. Search engines may then
list the page about Atrium on that address, and only that page. It gets a title, a description, a picture
for links and its text for who has no scripts, and the address has a `robots.txt` and a `sitemap.xml`.
The files, the API and every other address of the same server still ask to be left out. Infaris uses it for
`https://atrium.infaris.app`. Leave it empty for a server of your own, unless you want strangers to find it.

## More than one address

The page of Infaris is on `https://atrium.infaris.app` and on `https://atrium-sync.infaris.app`. It is
the same server with the same accounts. An app that signs in now syncs with the first one. An
app that was signed in already keeps using the second one, and shows and opens the first.

A browser keeps what it knows for each address apart: you sign in once on each, and a passkey only
works on the address where you made it. On another address, sign in another way first and make a
passkey there.

With a server of your own, name the other addresses in `ATRIUM_CLOUD_PAGES` of
[the Cloud](cloud.md#running-it) if you run that too, and in the allowed origins of the
service people sign in with.

### Moving to another address

When the server names an old and a new address (`ATRIUM_SYNC_MOVED`), the old one shows **Atrium has a
new address**. One click on **Move now** takes this browser along: the sign-in, the settings, the
passcode of the lock and what you were writing. After that the old address keeps nothing in this
browser and brings you to the new one by itself. It keeps working for everybody else, and for the
apps, which sync with it.

What a browser ties to an address cannot go along:

- **Notifications**: the new address asks once whether they may be on again.
- **Passkeys**: the new address offers to make one when you signed in less than about a quarter of an
  hour before. Otherwise sign out later and choose **My passkey is from the old address**: sign in there, move, and
  make the new one.
- **Face ID, a fingerprint or Windows Hello for the lock**: the passcode still works. Turn the other
  on again in Settings, Privacy and security.
- **An icon on the home screen** opens its own address, so Atrium does not offer it there. Open the new
  address and add the icon again.
- **Files in a mail you are writing**: send the mail or save it as a draft first. Atrium says so.

If you are signed in on the new address already, that stays, and the old one keeps what it has.

The two pages hand it over through the part of the address after the `#`, which a browser does not send
to a server. It is encrypted for a key that only the tab on the new address has and that is used once,
so what stays in the history opens nothing. A link from somebody else cannot start this.

The desktop app has none of this: it has no address in a browser.

## Running it on your own server

The sync server serves the page when `ATRIUM_SYNC_WEB` names the folder with the built app. The
image with both in it, from the root of the repository:

```sh
docker build -t atrium-sync .
```

The build reads the history of Atrium on GitHub for **What’s new** in Settings, About and updates. When you
build an older version, add `--build-arg ATRIUM_COMMIT=v0.3.0-beta.124` with its tag or commit.
Without a connection to GitHub the page only links to the list there.

Without Docker:

```sh
node scripts/changelog.mjs json next > changes.json && mv changes.json app/src/renderer/src/changelog.json
cd app && npm ci && npm run build:web     # makes app/out-web
cd ../core && go build -o atrium-sync ./cmd/atrium-sync
ATRIUM_SYNC_WEB=../app/out-web ./atrium-sync
```

The page has to be on the address of the server itself, over https (or on `localhost`): browsers
allow neither the encryption nor the service worker without it. A proxy in front has to let
WebSockets through. Caddy does so by itself; nginx needs the `Upgrade` and `Connection` headers and
a `proxy_read_timeout` above 60 seconds.

### A new page without a restart

Every restart of the server cuts the connection between browsers and computers for a moment. Most
changes are in the page only, so the server can take a new page while it runs. This is off, unless you
set both of these:

- `ATRIUM_SYNC_PAGE`: the https address of a site with only the newest page.
- `ATRIUM_SYNC_PAGE_KEYS`: the public key that this page has to be signed with.

The page keeps the address of the server, so everybody stays signed in. The server looks every minute.
It only takes a page that

- has a signature of your key: whoever can change the site, but does not have the key, cannot give
  anybody another page;
- was made with the code of exactly this server (`scripts/server-id.mjs`), so that the two always belong
  together. After a change to the server itself, build and start the new image first;
- is newer than every page before it, so that nobody can bring back an old one.

Otherwise the server stays with the page it has. It keeps the last one in `page` in its data folder for
the next start, about 10 MB, and the files of the page before it in memory for who still has that open.
Without either it shows the page of `ATRIUM_SYNC_WEB`. For the desktop app nothing changes: it has its
own copy of the app and [updates by itself](releases.md).

To make the files, from the root of the repository:

```sh
node scripts/page.mjs key ~/atrium-page.key   # once: the secret key, and the public one for the server
cd app && npm ci && npm run build:web && cd out-web && zip -q -r ../out-page.zip . && cd ../..
PAGE_SIGNING_KEY="$(cat ~/atrium-page.key)" \
  node scripts/page.mjs make app/out-page.zip app/out-page "$(git rev-list --count HEAD)"
```

Put the content of `app/out-page` on the site. Only the image of the `Dockerfile` in the root of the
repository knows its own code; a server that you build in another way does not look for pages.
