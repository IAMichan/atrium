import { MicSelect } from '@/components/MicSelect'
import { useMicrophones } from '@/hooks/useMicrophones'
import { useVoiceText } from '@/lib/voiceText'
import { useStore } from '@/store'
import { HandsfreeSettings } from './Handsfree'
import { Group, Row, Switch, hasBridge } from './kit'
import { SpeechModelRow } from './SpeechModel'

/** Settings page "Voice and hands-free": what Atrium hears, and what it says. */
export function VoiceSettings() {
  return (
    <>
      <Group>
        <MicrophoneRow />
      </Group>
      <VoiceTextGroup />
      <HandsfreeSettings />
    </>
  )
}

function MicrophoneRow() {
  const list = useMicrophones()
  return (
    <Row
      id="microphone"
      title="Microphone"
      hint={
        list.length > 0
          ? 'For voice messages, calls and hands-free.'
          : 'For voice messages, calls and hands-free. You can choose one after you used the microphone once.'
      }
    >
      <MicSelect list={list} className="field" />
    </Row>
  )
}

/** Speech as text, made on this computer. */
function VoiceTextGroup() {
  const model = useVoiceText((s) => s.model)
  const on = useStore((s) => s.prefs.voiceText)
  if (!hasBridge('downloadSpeech')) return null
  return (
    <Group
      title="Speech as text"
      hint="One model for hands-free, voice messages and sound files such as mp3. Read a voice message instead of playing it, and find it in search. It happens on this computer: the recording goes nowhere."
    >
      <SpeechModelRow
        id="speech-model"
        title="Speech model"
        hint={
          model.status === 'ready'
            ? 'On this computer. It uses about 2 GB of memory while it works, and gives it back a minute later.'
            : 'A download of 660 MB, once. It knows 25 European languages, such as Dutch and English, and hears which one is spoken.'
        }
      />
      <Switch
        id="voice-text"
        title="Turn new voice messages into text"
        hint="As soon as they come in. For older ones, press the button next to the recording."
        checked={on}
        disabled={model.status !== 'ready'}
        onChange={(v) => useStore.getState().setPref('voiceText', v)}
      />
    </Group>
  )
}
