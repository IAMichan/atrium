# meowcaller in Atrium

This is [meowcaller](https://github.com/purpshell/meowcaller), the WhatsApp call protocol in pure
Go, at commit `59cb69003f2b08f104786cb2d36c94f59e792eaa` (8 December 2026). MIT, see `LICENSE`.

Changed here:

- It imports `go.mau.fi/whatsmeow` instead of the `hypermeow` fork, because the bridge library of
  Atrium has its own `whatsmeow` client and Go sees the two as different types.
- **There is no MLow.** Upstream has a Go version of MLow, the codec of Meta that WhatsApp prefers.
  It says that it follows Meta's own source and tables, and nobody here can give a licence for that,
  so the folder `mlow` must not come along. Calls use standard Opus (RFC 6716) from `pion/opus`
  instead, see `codec.go`. A WhatsApp app does that by itself for a device that does not announce
  MLow, so `signaling/stanza.go` never announces it.
- `atrium_caller.go` is ours, with its test. A caller tells which relay it uses (`relaylatency`, on the
  answer to the offer) and answers the accept (`transport`). Without those the relay sends nothing back:
  the other person sees and hears you, and you do not see or hear them. It also turns a phone number in
  the accept into the hidden ID, and knows by the stream itself which device answered. The form of the
  messages is that of [whatsapp-rust](https://github.com/oxidezap/whatsapp-rust), issue 1098.
- A call is active from the first sound or picture, not only from sound (`engine_media.go`).
- In a call with one person `screen_share` goes to that person, and `ScreenShareState` has `Own`.
- Hanging up tells every device that still rings, and tries again when the connection is away for a
  moment (`hangupTargets` and `sayHangup`). A call that rings here also stops when the message that it
  is over looks like an offer.
- The device that answers or declines is read from `participant` (`noteSender`), and when the stream
  tells who answered the other devices stop ringing too. Else the phone goes on ringing.
- `atrium_group.go` is ours, with its test. It tells for each person in a group call whether their
  microphone and camera are on, which group a call belongs to, whose phones a group call rings, and that
  WhatsApp refused somebody who was added: that no longer ends the call for everybody. An offer for a
  group call that is known here already does not take its place, and `Forget` drops a call that was
  answered elsewhere without telling anybody. The hooks for it are in `engine.go`, `engine_group_api.go`
  and `livecall.go`.
- `atrium_media.go` is ours, with its test. A call that comes in connects to nothing before the user
  answers, and until then a relay from the other side does not replace the one of the offer. A panic in
  the media of a call (`guardMedia` in `engine_media.go`) ends only that call.
- The rotation in the pictures is counted counterclockwise (`DisplayOrientation` in `rtp/rtp.go`). Upstream
  reads it as clockwise, which shows a phone that is held upright upside down.
- The examples, the tools for researchers, the tests and their recordings are left out.

To take a newer version: copy the Go files without `mlow`, keep the changes above, replace the import
paths, and run the tests of that version against the versions in `core/go.mod` before leaving them out
again.
