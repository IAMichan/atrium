import { app, Menu, type WebContents } from 'electron'
import { IPC } from '../shared/ipc'
import { shortcutIn, SHORTCUTS, shortcuts, START, type Shortcut } from '../shared/shortcuts'
import { launcher } from './desktop'
import { Handover } from './handover'
import { mt, onLanguage } from './lang'

/**
 * The shortcuts on the icon of Atrium: in the taskbar and the start menu of Windows and the Dock of
 * a Mac. On Linux they are in the menu entry (util/linux.ts and electron-builder.yml).
 */
export class Shortcuts {
  private readonly page = new Handover<Shortcut>(IPC.shortcut)

  constructor(private readonly showWindow: () => void) {}

  /** From the start of the app. */
  start(): void {
    this.openFrom(process.argv)
  }

  /** The arguments of a second start. */
  openFrom(argv: readonly string[]): void {
    const what = shortcutIn(argv)
    if (what) this.open(what)
  }

  private open(what: Shortcut): void {
    if (app.isReady()) this.showWindow()
    this.page.give(what)
  }

  /** Once the app is ready. */
  show(): void {
    this.put()
    onLanguage(() => this.put())
  }

  private put(): void {
    if (process.platform === 'darwin')
      app.dock?.setMenu(
        Menu.buildFromTemplate(
          shortcuts.map((id) => ({ label: mt(SHORTCUTS[id].en), click: () => this.open(id) })),
        ),
      )
    // A development build would leave the path of Electron itself behind.
    if (process.platform !== 'win32' || !app.isPackaged) return
    const program = launcher()
    app.setUserTasks(
      shortcuts.map((id) => {
        const title = mt(SHORTCUTS[id].en)
        return {
          program,
          arguments: START + id,
          title,
          description: title,
          iconPath: program,
          iconIndex: 0,
        }
      }),
    )
  }

  listens(contents: WebContents): void {
    this.page.listens(contents)
  }
}
