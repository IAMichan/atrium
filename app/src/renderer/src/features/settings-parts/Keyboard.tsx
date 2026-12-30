import { Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useStore } from '@/store'
import {
  forgetLearned,
  setKeyboardOptions,
  useKeyboardOptions,
  type KeyboardOptions,
} from '../keyboard/options'
import { FoldRow, Group, Row, Segmented, Switch } from './kit'

type Toggle = {
  [K in keyof KeyboardOptions]: KeyboardOptions[K] extends boolean ? K : never
}[keyof KeyboardOptions]

const TOGGLES: { option: Toggle; title: string }[] = [
  { option: 'correct', title: 'Correct words' },
  { option: 'suggest', title: 'Suggestions above the keys' },
  { option: 'capitals', title: 'Capitals by themselves' },
  { option: 'fullStop', title: 'Full stop with two spaces' },
  { option: 'swipe', title: 'Slide over the letters to type' },
  { option: 'preview', title: 'Show the letter above your finger' },
  { option: 'sound', title: 'Sound of the keys' },
]

/** Atrium's own keyboard on a phone. The one of the phone stays the standard. */
export function KeyboardSettings() {
  const own = useStore((s) => s.prefs.ownKeyboard)
  const options = useKeyboardOptions()
  return (
    <Group title="Keyboard">
      <Row
        id="own-keyboard"
        title="Keyboard of Atrium"
        hint={
          own
            ? 'It looks like the one of an iPhone, without the bar with arrows above it. Dutch and English. In mail, and for passwords and numbers, you keep the keyboard of your phone.'
            : 'You type with the keyboard of your phone. The one of Atrium has no bar with arrows above it.'
        }
      >
        <Segmented
          label="Keyboard of Atrium"
          value={own ? 'own' : 'phone'}
          options={[
            { value: 'phone', label: 'Of your phone' },
            { value: 'own', label: 'Of Atrium' },
          ]}
          onChange={(v) => useStore.getState().setPref('ownKeyboard', v === 'own')}
        />
      </Row>
      {own && (
        <>
          <Row title="Languages">
            <Segmented
              label="Languages"
              value={options.languages}
              options={[
                { value: 'both', label: 'Dutch and English' },
                { value: 'nl', label: 'Dutch' },
                { value: 'en', label: 'English' },
              ]}
              onChange={(languages) => setKeyboardOptions({ languages })}
            />
          </Row>
          {TOGGLES.map(({ option, title }) => (
            <Switch
              key={option}
              title={title}
              checked={options[option]}
              onChange={(on) => setKeyboardOptions({ [option]: on })}
            />
          ))}
          <Switch
            title="Dictate with the speech of your phone"
            hint="Only when there is no speech model on your computer and no AI key in the Cloud. Apple or Google can get the recording then."
            checked={options.phoneSpeech}
            onChange={(phoneSpeech) => setKeyboardOptions({ phoneSpeech })}
          />
          <Replacements list={options.replacements} />
          <Forget />
        </>
      )}
    </Group>
  )
}

function Replacements({ list }: { list: KeyboardOptions['replacements'] }) {
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const save = (replacements: KeyboardOptions['replacements']): void =>
    setKeyboardOptions({ replacements })
  const valid = /^\p{L}+$/u.test(from.trim()) && to.trim() !== ''
  return (
    <FoldRow
      title="Replace text"
      hint="A short word that becomes a longer text, such as omw for on my way."
    >
      {list.map(([short, long]) => (
        <div className="srow account" key={short}>
          <div className="srow-text">
            <b>{short}</b>
            <span className="truncate">{long}</span>
          </div>
          <div className="srow-actions">
            <button
              type="button"
              className="icon-btn"
              aria-label={`Remove ${short}`}
              onClick={() => save(list.filter(([s]) => s !== short))}
            >
              <Trash2 size={16} />
            </button>
          </div>
        </div>
      ))}
      <form
        className="srow stacked snippet-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (!valid) return
          const short = from.trim()
          save([...list.filter(([s]) => s !== short), [short, to.trim()]])
          setFrom('')
          setTo('')
        }}
      >
        <label>
          <span>Short</span>
          <input
            className="input"
            value={from}
            maxLength={30}
            spellCheck={false}
            onChange={(e) => setFrom(e.target.value)}
          />
        </label>
        <label>
          <span>Text</span>
          <input
            className="input"
            value={to}
            maxLength={500}
            spellCheck={false}
            onChange={(e) => setTo(e.target.value)}
          />
        </label>
        <div className="dlg-inline-actions">
          <button type="submit" className="btn" disabled={!valid}>
            <Plus size={15} /> Add
          </button>
        </div>
      </form>
    </FoldRow>
  )
}

function Forget() {
  const [done, setDone] = useState(false)
  return (
    <Row
      title="Words it learned"
      hint="It remembers words you use often, on this phone only and until you sign out."
    >
      <button
        type="button"
        className="btn"
        disabled={done}
        onClick={() => {
          forgetLearned()
          setDone(true)
        }}
      >
        {done ? 'Forgotten' : 'Forget'}
      </button>
    </Row>
  )
}
