import { useEffect, useState } from 'react'
import type { DesktopSettings } from '@shared/ipc'
import { LANGUAGES, languages } from '@shared/languages'
import type { UiLanguage } from '@/lib/i18n'
import { canOpenInSafari } from '@/lib/openLink'
import { startAgain } from '@/lib/page'
import { useStore } from '@/store'
import { updatePrefs } from '../customize/actions'
import { ShareSettings } from './ShareSettings'
import { Group, Problem, Row, Segmented, Switch, TextSetting, hasBridge } from './kit'

const checkProxy = (v: string): string | null => {
  if (!v) return null
  try {
    const u = new URL(v)
    return ['http:', 'https:', 'socks5:'].includes(u.protocol)
      ? null
      : 'Start with http://, https:// or socks5://'
  } catch {
    return 'That is not an address. Example: socks5://127.0.0.1:1080'
  }
}

/** Settings page "General". */
export function SystemSettings() {
  return (
    <>
      <Group title="Language and time">
        <LanguageRow />
        <ClockRow />
      </Group>
      {canOpenInSafari() && <LinksGroup />}
      <Desktop />
      <ShareSettings />
    </>
  )
}

function ClockRow() {
  const clock = useStore((s) => s.prefs.clock)
  return (
    <Row id="clock" title="Clock" hint="System uses the format of your computer.">
      <Segmented
        label="Clock"
        value={clock}
        options={[
          { value: 'system', label: 'System' },
          { value: '12', label: '12-hour' },
          { value: '24', label: '24-hour' },
        ]}
        onChange={(v) => updatePrefs({ clock: v })}
      />
    </Row>
  )
}

function LinksGroup() {
  const on = useStore((s) => s.prefs.openInSafari)
  return (
    <Group title="Links">
      <Switch
        id="open-in-safari"
        title="Open links in Safari"
        hint="A link then opens in Safari itself, and not in a small browser over Atrium. Needs iOS 17 or later."
        checked={on}
        onChange={(v) => useStore.getState().setPref('openInSafari', v)}
      />
    </Group>
  )
}

function Desktop() {
  const supported = hasBridge('getDesktopSettings') && hasBridge('setDesktopSettings')
  const [settings, setSettings] = useState<DesktopSettings | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (supported)
      void window.atrium
        ?.getDesktopSettings()
        .then(setSettings)
        .catch(() => undefined)
  }, [supported])

  if (!supported || !settings) return null
  const change = async (patch: Partial<DesktopSettings>): Promise<void> => {
    setError(null)
    try {
      setSettings(await window.atrium!.setDesktopSettings(patch))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That did not work. Try again.')
    }
  }
  return (
    <Group title="This computer">
      <Switch
        id="tray"
        title="Keep running in the tray"
        hint="Closing the window leaves Atrium running, so messages keep arriving."
        checked={settings.tray}
        onChange={(v) => void change({ tray: v })}
      />
      <Switch
        id="login"
        title="Open at login"
        hint="Start Atrium when you sign in to your computer."
        checked={settings.openAtLogin}
        onChange={(v) => void change({ openAtLogin: v })}
      />
      <TextSetting
        id="proxy"
        title="Proxy"
        hint="Leave empty to follow your computer’s settings. Changing it restarts connections."
        value={settings.proxy}
        placeholder="socks5://127.0.0.1:1080"
        validate={checkProxy}
        onCommit={(v) => void change({ proxy: v })}
      />
      {error && (
        <div className="srow">
          <Problem text={error} />
        </div>
      )}
    </Group>
  )
}

/** Texts are read when the window opens, so a change opens it again. Drafts are kept. */
function LanguageRow() {
  const value = useStore((s) => s.prefs.uiLanguage)
  return (
    <Row
      id="ui-language"
      title="Interface language"
      hint="Atrium opens again in the language you choose."
    >
      <select
        className="input field"
        aria-label="Interface language"
        value={value}
        onChange={(e) => {
          useStore.getState().setPref('uiLanguage', e.target.value as UiLanguage)
          useStore.getState().flushHeld()
          setTimeout(startAgain, 400)
        }}
      >
        {languages.map((l) => (
          <option key={l} value={l} lang={l}>
            {LANGUAGES[l].name}
          </option>
        ))}
        <option value="system">The same as my computer</option>
      </select>
    </Row>
  )
}
