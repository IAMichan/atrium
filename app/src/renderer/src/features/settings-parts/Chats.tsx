import { isWebVersion } from '@/lib/web'
import { useStore } from '@/store'
import { ReactionSettings } from './Actions'
import { Group, Switch } from './kit'
import { VanishedSettings } from './Vanished'

/** Settings page "Chats": what the list has in it, and what happens to messages. */
export function ChatSettings() {
  const prefs = useStore((s) => s.prefs)
  const { setPref } = useStore.getState()
  return (
    <>
      <Group title="List of chats">
        <Switch
          id="channels"
          title="Channels among your chats"
          brief
          hint="Shows channels you follow in All chats and notifies you about them. Off: they are only in their own list."
          checked={prefs.channelsInInbox}
          onChange={(v) => setPref('channelsInInbox', v)}
        />
        <Switch
          id="read-on-archive"
          title="Mark as read when you archive"
          checked={prefs.readOnArchive}
          onChange={(v) => setPref('readOnArchive', v)}
        />
        <Switch
          id="mirror"
          title="Repeat pin, mute and unread on the network"
          hint="What you pin, mute or mark as unread here also changes in the network’s own app, where it can. Archiving stays in Atrium."
          checked={prefs.mirror}
          onChange={(v) => setPref('mirror', v)}
        />
      </Group>
      <ReactionSettings />
      <Group title="Voice messages and codes">
        <Switch
          id="play-next-voice"
          title="Play voice messages one after another"
          hint="When one ends, the voice message right after it starts."
          checked={prefs.playNextVoice}
          onChange={(v) => setPref('playNextVoice', v)}
        />
        <Switch
          id="copy-codes"
          title="Copy sign-in codes by themselves"
          brief
          hint={
            isWebVersion
              ? 'A code in a new direct message is ready to paste right away. It replaces what you had copied. In a browser this only works while you are looking at Atrium.'
              : 'A code in a new direct message is ready to paste right away. It replaces what you had copied.'
          }
          checked={prefs.copyCodes}
          onChange={(v) => setPref('copyCodes', v)}
        />
      </Group>
      <VanishedSettings />
    </>
  )
}
